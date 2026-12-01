"""Account/IP enforcement and minimal administrator access records."""
import ipaddress
from contextlib import closing

from fastapi import HTTPException, Request, Response
from database import get_db


def private_response(response: Response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"


def normalize_ip(value):
    if not isinstance(value, str) or not value.strip() or "%" in value:
        return None
    try:
        address = ipaddress.ip_address(value.strip())
    except ValueError:
        return None
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        address = address.ipv4_mapped
    return str(address)


def client_address(request: Request):
    peer = normalize_ip(request.client.host if request.client else None)
    # Only this host's loopback tunnel is trusted. Uvicorn proxy_headers MUST stay False.
    # ponytail: single-host tunnel deployment; configure explicit peers before adding another proxy.
    if peer in {"127.0.0.1", "::1"}:
        forwarded = normalize_ip(request.headers.get("cf-connecting-ip"))
        return (forwarded, "cloudflare") if forwarded else (None, "unavailable")
    return (peer, "socket") if peer else (None, "unavailable")


def require_allowed_ip(request: Request):
    ip, _ = client_address(request)
    if ip:
        with closing(get_db()) as conn:
            blocked = conn.execute("SELECT 1 FROM blocked_ips WHERE ip = ?", (ip,)).fetchone()
        if blocked:
            raise HTTPException(403, "此 IP 地址已被封禁，请联系管理员")


def ensure_account_active(user_id):
    # Read the live row, even for internal product-worker calls without an HTTP dependency.
    with closing(get_db()) as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if not row:
        raise HTTPException(401, "账号不存在，请重新登录")
    user = dict(row)
    if user.get("is_banned"):
        raise HTTPException(403, "账号已被封禁，请联系管理员")
    return user


def record_login(user_id, request: Request, method):
    require_allowed_ip(request)
    ip, source = client_address(request)
    with closing(get_db()) as conn, conn:
        row = conn.execute("SELECT is_banned, auth_version FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(401, "账号不存在，请重新登录")
        if row["is_banned"]:
            raise HTTPException(403, "账号已被封禁，请联系管理员")
        current_ver = row["auth_version"] or 0
        new_version = current_ver + 1
        conn.execute("UPDATE users SET auth_version = ? WHERE id = ?", (new_version, user_id))
        conn.execute("INSERT INTO login_events (user_id, ip, ip_source, method) VALUES (?, ?, ?, ?)",
                     (user_id, ip, source, method))
        return new_version


def audit_event(conn, admin, request, action, *, user_id=None, target="", detail=""):
    ip, _ = client_address(request)
    # No chat body, image payload, password or token is copied into the access log.
    conn.execute("""INSERT INTO admin_access_events
        (admin_id, action, target_user_id, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?)""",
        (admin["id"], action, user_id, str(target)[:200], detail[:1000], ip))
