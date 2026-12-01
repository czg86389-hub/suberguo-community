"""Server-verified registration challenge; no credentials are exposed to the browser."""
import ipaddress
import json
import time
from contextlib import closing
from datetime import datetime, timezone

import httpx
from fastapi import HTTPException, Request

from access_control import client_address, require_allowed_ip
from config import DATA_DIR
from database import get_db

ATTEMPT_LIMIT = 5
ATTEMPT_WINDOW = 600


def challenge_config():
    try:
        values = json.loads((DATA_DIR / "turnstile.json").read_text(encoding="utf-8-sig"))
        if not (isinstance(values, dict) and values.get("site_key") and values.get("secret_key")
                and isinstance(values.get("hostnames"), list) and values["hostnames"]):
            raise ValueError("Incomplete verification configuration")
        return values
    except (OSError, ValueError):
        raise HTTPException(503, "注册验证服务暂不可用，请稍后再试") from None


def limit_registration(request: Request):
    require_allowed_ip(request)
    ip, _ = client_address(request)
    if not ip:
        raise HTTPException(403, "暂时无法验证注册来源，请重新连接后再试")
    address = ipaddress.ip_address(ip)
    # One IPv6 /64 uses one bucket, so rotating interface addresses cannot reset the limit.
    bucket = str(ipaddress.ip_network(f"{ip}/64", strict=False)) if address.version == 6 else ip
    now = int(time.time())
    retry_after = 0
    with closing(get_db()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM registration_attempts WHERE attempted_at <= ?", (now - ATTEMPT_WINDOW,))
        row = conn.execute("SELECT COUNT(*) AS total, MIN(attempted_at) AS first FROM registration_attempts WHERE ip = ?",
                           (bucket,)).fetchone()
        if row["total"] >= ATTEMPT_LIMIT:
            retry_after = max(1, row["first"] + ATTEMPT_WINDOW - now)
        else:
            conn.execute("INSERT INTO registration_attempts (ip, attempted_at) VALUES (?, ?)", (bucket, now))
    if retry_after:
        raise HTTPException(429, f"注册尝试过于频繁，请 {retry_after} 秒后再试", headers={"Retry-After": str(retry_after)})


def verify_registration(request: Request, token: str | None):
    if not token or not token.strip():
        raise HTTPException(400, "请先完成人机验证")
    cfg = challenge_config()
    payload = {"secret": cfg["secret_key"], "response": token.strip()}
    ip, _ = client_address(request)
    if ip:
        payload["remoteip"] = ip
    try:
        with httpx.Client(timeout=10.0) as client:
            response = client.post("https://challenges.cloudflare.com/turnstile/v0/siteverify", data=payload)
            response.raise_for_status()
            result = response.json()
        if not isinstance(result, dict):
            raise ValueError("Invalid challenge response")
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "真人验证服务连接失败，请稍后重新验证") from None
    if (result.get("success") is not True or result.get("hostname") not in cfg["hostnames"]
            or result.get("action") != "register"):
        raise HTTPException(400, "人机验证未通过或已过期，请重新验证")
    try:
        issued_at = datetime.fromisoformat(result["challenge_ts"].replace("Z", "+00:00"))
        age = (datetime.now(timezone.utc) - issued_at).total_seconds()
        if not -30 <= age <= 300:
            raise ValueError("Expired challenge")
    except (KeyError, TypeError, ValueError, AttributeError):
        raise HTTPException(400, "人机验证已过期，请重新验证") from None
