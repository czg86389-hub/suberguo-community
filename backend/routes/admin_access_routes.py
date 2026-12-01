import base64
import binascii
import ipaddress
import json
import re
from contextlib import closing
from config import PUBLIC_BASE_URL
from urllib.parse import unquote, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

from auth import get_current_admin
from config import MEDIA_DIR
from database import get_db
from access_control import audit_event, client_address, normalize_ip, private_response

router = APIRouter(prefix="/api/admin", tags=["admin-access"],
                   dependencies=[Depends(get_current_admin), Depends(private_response)])


class AccountBan(BaseModel):
    banned: bool
    reason: str = Field(default="", max_length=500)


class IPBan(BaseModel):
    ip: str = Field(min_length=2, max_length=64)
    reason: str = Field(min_length=1, max_length=500)


def require_user(conn, user_id):
    row = conn.execute("SELECT id, username, role, is_banned, ban_reason, banned_at FROM users WHERE id = ?", (user_id,)).fetchone()
    if not row:
        raise HTTPException(404, "用户不存在")
    return dict(row)


def paged(items, total, page, page_size):
    return {"items": [dict(row) for row in items], "total": total, "page": page, "page_size": page_size}


@router.get("/access/context")
def access_context(request: Request, admin=Depends(get_current_admin)):
    ip, source = client_address(request)
    return {"admin_id": admin["id"], "ip": ip, "ip_source": source}


@router.put("/users/{user_id}/ban")
def set_account_ban(user_id: int, body: AccountBan, request: Request, admin=Depends(get_current_admin)):
    reason = body.reason.strip()
    if body.banned and not reason:
        raise HTTPException(422, "请填写封禁原因")
    with closing(get_db()) as conn, conn:
        # Serialize role checks and updates against concurrent administrator operations.
        conn.execute("BEGIN IMMEDIATE")
        user = require_user(conn, user_id)
        if user["role"] == "admin" or user_id == admin["id"]:
            raise HTTPException(400, "管理员账号不可在此封禁或解封")
        if body.banned:
            conn.execute("""UPDATE users SET is_banned = 1, ban_reason = ?, banned_at = CURRENT_TIMESTAMP,
                banned_by = ?, auth_version = auth_version + 1 WHERE id = ?""", (reason, admin["id"], user_id))
        else:
            conn.execute("UPDATE users SET is_banned = 0, ban_reason = '', banned_at = NULL, banned_by = NULL WHERE id = ?", (user_id,))
        audit_event(conn, admin, request, "account.ban" if body.banned else "account.unban", user_id=user_id, detail=reason)
    return {"message": "账号已封禁；旧登录已失效，后续生成请求将被拒绝" if body.banned else "账号已解封，用户需重新登录"}


@router.get("/users/{user_id}/logins")
def user_logins(user_id: int, request: Request, page: int = Query(1, ge=1),
                page_size: int = Query(30, ge=1, le=100), admin=Depends(get_current_admin)):
    with closing(get_db()) as conn, conn:
        user = require_user(conn, user_id)
        total = conn.execute("SELECT COUNT(*) FROM login_events WHERE user_id = ?", (user_id,)).fetchone()[0]
        rows = conn.execute("""SELECT l.*, b.reason AS ban_reason, b.banned_at, (b.ip IS NOT NULL) AS ip_banned
            FROM login_events l LEFT JOIN blocked_ips b ON b.ip = l.ip WHERE l.user_id = ?
            ORDER BY l.id DESC LIMIT ? OFFSET ?""", (user_id, page_size, (page - 1) * page_size)).fetchall()
        audit_event(conn, admin, request, "logins.view", user_id=user_id, detail=f"page={page}")
    return {**paged(rows, total, page, page_size), "user": user}


@router.get("/users/{user_id}/conversations")
def user_conversations(user_id: int, request: Request, search: str = Query("", max_length=200),
                       page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                       admin=Depends(get_current_admin)):
    with closing(get_db()) as conn, conn:
        user = require_user(conn, user_id)
        params = (user_id, "%" + search.strip() + "%")
        where = "WHERE c.user_id = ? AND c.title LIKE ?"
        total = conn.execute(f"SELECT COUNT(*) FROM chat_conversations c {where}", params).fetchone()[0]
        rows = conn.execute(f"""SELECT c.*,
            (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id) AS message_count
            FROM chat_conversations c {where} ORDER BY c.updated_at DESC, c.id DESC LIMIT ? OFFSET ?""",
            (*params, page_size, (page - 1) * page_size)).fetchall()
        audit_event(conn, admin, request, "conversations.view", user_id=user_id, detail=f"page={page}")
    return {**paged(rows, total, page, page_size), "user": user}


@router.get("/conversations/{conversation_id}/messages")
def conversation_messages(conversation_id: str, request: Request, page: int = Query(1, ge=1),
                          page_size: int = Query(40, ge=1, le=100), admin=Depends(get_current_admin)):
    with closing(get_db()) as conn, conn:
        row = conn.execute("""SELECT c.*, u.username FROM chat_conversations c
            JOIN users u ON u.id = c.user_id WHERE c.id = ?""", (conversation_id,)).fetchone()
        if not row:
            raise HTTPException(404, "会话不存在或已删除")
        conversation = dict(row)
        total = conn.execute("SELECT COUNT(*) FROM chat_messages WHERE conversation_id = ?", (conversation_id,)).fetchone()[0]
        messages = conn.execute("""SELECT id, conversation_id, role, content, attachments, created_at
            FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ? OFFSET ?""",
            (conversation_id, page_size, (page - 1) * page_size)).fetchall()
        audit_event(conn, admin, request, "messages.view", user_id=row["user_id"], target=conversation_id, detail=f"page={page}")
    result = paged(messages, total, page, page_size)
    for message in result["items"]:
        try:
            attachments = json.loads(message["attachments"] or "[]")
        except (ValueError, TypeError):
            attachments = []
        # Metadata only: no arbitrary attachment URLs or local paths are exposed.
        message["attachments"] = [
            {k: a.get(k) for k in ("original_name", "file_size", "file_type")} for a in attachments if isinstance(a, dict)
        ] if isinstance(attachments, list) else []
    return {**result, "conversation": conversation}


@router.get("/ip-bans")
def list_ip_bans(request: Request, page: int = Query(1, ge=1), page_size: int = Query(30, ge=1, le=100),
                 admin=Depends(get_current_admin)):
    with closing(get_db()) as conn, conn:
        total = conn.execute("SELECT COUNT(*) FROM blocked_ips").fetchone()[0]
        rows = conn.execute("""SELECT b.*, u.username AS admin_username FROM blocked_ips b
            LEFT JOIN users u ON u.id = b.banned_by ORDER BY b.banned_at DESC, b.ip LIMIT ? OFFSET ?""",
            (page_size, (page - 1) * page_size)).fetchall()
        audit_event(conn, admin, request, "ip_bans.view", detail=f"page={page}")
    return paged(rows, total, page, page_size)


@router.post("/ip-bans")
def ban_ip(body: IPBan, request: Request, admin=Depends(get_current_admin)):
    ip = normalize_ip(body.ip)
    if not ip:
        raise HTTPException(422, "请输入完整的 IPv4 或 IPv6 地址，不支持网段")
    address = ipaddress.ip_address(ip)
    if address.is_loopback or address.is_unspecified or address.is_multicast or ip == client_address(request)[0]:
        raise HTTPException(400, "不可封禁本机、特殊地址或当前管理员正在使用的 IP")
    if not body.reason.strip():
        raise HTTPException(422, "请填写封禁原因")
    with closing(get_db()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        # Preserve another administrator's latest login route as well as the caller's.
        protected = conn.execute("""SELECT 1 FROM login_events l JOIN users u ON u.id=l.user_id
            WHERE u.role='admin' AND l.ip=? AND l.id=(
                SELECT MAX(x.id) FROM login_events x WHERE x.user_id=l.user_id)""", (ip,)).fetchone()
        if protected:
            raise HTTPException(400, "这是管理员最近使用的登录 IP，请改为封禁具体普通用户账号")
        conn.execute("""INSERT INTO blocked_ips (ip, reason, banned_by) VALUES (?, ?, ?)
            ON CONFLICT(ip) DO UPDATE SET reason=excluded.reason, banned_by=excluded.banned_by, banned_at=CURRENT_TIMESTAMP""",
            (ip, body.reason.strip(), admin["id"]))
        audit_event(conn, admin, request, "ip.ban", target=ip, detail=body.reason.strip())
    return {"message": f"已封禁 IP {ip}；该地址下的所有账号请求均受限制"}


@router.delete("/ip-bans/{ip}")
def unban_ip(ip: str, request: Request, admin=Depends(get_current_admin)):
    ip = normalize_ip(ip)
    if not ip:
        raise HTTPException(422, "IP 地址格式不正确")
    with closing(get_db()) as conn, conn:
        conn.execute("DELETE FROM blocked_ips WHERE ip = ?", (ip,))
        audit_event(conn, admin, request, "ip.unban", target=ip)
    return {"message": f"已解封 IP {ip}；账号封禁状态保持不变"}


@router.get("/access/events")
def access_events(page: int = Query(1, ge=1), page_size: int = Query(30, ge=1, le=100)):
    with closing(get_db()) as conn:
        total = conn.execute("SELECT COUNT(*) FROM admin_access_events").fetchone()[0]
        rows = conn.execute("""SELECT e.*, a.username AS admin_username, u.username AS target_username
            FROM admin_access_events e LEFT JOIN users a ON a.id=e.admin_id
            LEFT JOIN users u ON u.id=e.target_user_id ORDER BY e.id DESC LIMIT ? OFFSET ?""",
            (page_size, (page - 1) * page_size)).fetchall()
    return paged(rows, total, page, page_size)


def raster_type(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    raise HTTPException(422, "参考图不是可预览的 PNG、JPEG、WEBP 或 GIF 图片")


def read_reference(reference):
    limit = 20 * 1024 * 1024
    if not isinstance(reference, str) or not reference:
        raise HTTPException(404, "此任务未保存参考图")
    if reference.startswith("data:"):
        if len(reference) > (limit + 2) // 3 * 4 + 64:
            raise HTTPException(413, "参考图超过 20MB 预览上限")
        match = re.fullmatch(r"data:(image/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)", reference)
        if not match:
            raise HTTPException(422, "参考图数据格式不受支持")
        try:
            data = base64.b64decode(match[2].replace("\r", "").replace("\n", ""), validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, "参考图数据已损坏") from None
        media_type = raster_type(data)
        if media_type != match[1].replace("image/jpg", "image/jpeg"):
            raise HTTPException(422, "参考图声明格式与实际内容不符")
    else:
        try:
            parts = urlsplit(reference)
        except ValueError:
            raise HTTPException(422, "参考图地址格式不正确") from None
        if parts.netloc and (parts.scheme not in {"http", "https"} or (parts.scheme, parts.netloc) != (urlsplit(PUBLIC_BASE_URL).scheme, urlsplit(PUBLIC_BASE_URL).netloc) or parts.username or parts.password):
            raise HTTPException(422, "旧参考图是外部链接；不自动访问外部地址")
        if parts.scheme and not parts.netloc or parts.query or parts.fragment or not parts.path.startswith("/api/media/"):
            raise HTTPException(422, "仅支持本站已保存的参考图")
        name = unquote(parts.path[len("/api/media/"):])
        if not re.fullmatch(r"[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|gif)", name, re.IGNORECASE):
            raise HTTPException(422, "参考图文件名无效")
        root = MEDIA_DIR.resolve()
        path = (root / name).resolve()
        if path.parent != root:
            raise HTTPException(422, "参考图路径无效")
        if not path.is_file():
            raise HTTPException(410, "原参考图已删除或不在服务器中")
        if path.stat().st_size > limit:
            raise HTTPException(413, "参考图超过 20MB 预览上限")
        data = path.read_bytes()
        media_type = raster_type(data)
    if len(data) > limit:
        raise HTTPException(413, "参考图超过 20MB 预览上限")
    return data, media_type


@router.get("/tasks/{task_id}/reference")
def task_reference(task_id: str, request: Request, admin=Depends(get_current_admin)):
    with closing(get_db()) as conn, conn:
        row = conn.execute("SELECT user_id, parameters FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(404, "任务不存在或已删除")
        try:
            params = json.loads(row["parameters"] or "{}")
        except (TypeError, ValueError):
            params = {}
        reference = params.get("reference_image") if isinstance(params, dict) else None
        audit_event(conn, admin, request, "reference.view", user_id=row["user_id"], target=task_id)
    data, media_type = read_reference(reference)
    return Response(data, media_type=media_type,
                    headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                             "Content-Security-Policy": "default-src 'none'; sandbox"})
