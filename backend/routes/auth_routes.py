from typing import Optional
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
import secrets
from urllib.parse import quote, urlencode
import httpx
import jwt
from fastapi import APIRouter, HTTPException, Depends, status, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from database import get_db
from auth import verify_password, get_password_hash, create_access_token, get_current_user
from quota import get_quota_info, now_beijing
from user_activity import record_user_activity
from access_control import record_login, require_allowed_ip, private_response
from registration_guard import challenge_config, limit_registration, verify_registration
from config import (
    LINUXDO_CLIENT_ID, LINUXDO_CLIENT_SECRET, LINUXDO_REDIRECT_URI,
    LINUXDO_AUTHORIZE_URL, LINUXDO_TOKEN_URL, LINUXDO_USER_INFO_URL,
    JWT_SECRET, JWT_ALGORITHM
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

class AuthRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    password: str = Field(..., min_length=6, max_length=100)
    invite_code: Optional[str] = Field(default=None, max_length=50)

class RegistrationRequest(AuthRequest):
    turnstile_token: Optional[str] = Field(default=None, max_length=2048)


@router.get("/registration-config", dependencies=[Depends(private_response)])
def registration_config():
    cfg = challenge_config()
    with closing(get_db()) as conn:
        values = dict(conn.execute("SELECT key, value FROM system_settings WHERE key IN ('require_invite_code', 'allow_registration')").fetchall())
    return {
        "site_key": cfg["site_key"],
        "human_verification_required": True,
        "require_invite_code": values.get("require_invite_code", "true") == "true",
        "allow_registration": values.get("allow_registration", "false") == "true",
    }


@router.post("/register", dependencies=[Depends(limit_registration)])
def register(req: RegistrationRequest, request: Request):
    verify_registration(request, req.turnstile_token)
    username = req.username.strip()
    if len(username) < 3:
        raise HTTPException(400, "用户名去除首尾空格后至少需要 3 个字符")
    hashed = get_password_hash(req.password)
    # Network verification and password hashing finish BEFORE holding the SQLite write lock.
    with closing(get_db()) as conn, conn:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")
        values = dict(cursor.execute("SELECT key, value FROM system_settings WHERE key IN ('require_invite_code', 'allow_registration', 'max_registered_users', 'default_daily_quota')").fetchall())
        require_invite = values.get("require_invite_code", "true") == "true"
        inv_record = None
        if require_invite:
            clean_code = (req.invite_code or "").strip().upper()
            if not clean_code:
                raise HTTPException(400, "平台当前实行邀请注册制，请输入有效的注册邀请码！")
            row = cursor.execute("SELECT * FROM invitation_codes WHERE code = ?", (clean_code,)).fetchone()
            if not row:
                raise HTTPException(400, "邀请码不存在或输入有误，请核对后重试！")
            inv_record = dict(row)
            if inv_record["status"] != "active" or inv_record["used_count"] >= inv_record["max_uses"]:
                raise HTTPException(400, "该邀请码已被使用完毕或已失效，请获取新邀请码！")
        elif values.get("allow_registration", "false") != "true":
            raise HTTPException(403, "系统当前未开放自由注册，请联系管理员")

        try:
            max_users = int(values.get("max_registered_users") or "0")
        except ValueError:
            max_users = 0
        if max_users > 0 and cursor.execute("SELECT COUNT(*) FROM users").fetchone()[0] >= max_users:
            raise HTTPException(403, "平台注册用户数量已达上限，已暂停开放新注册，请联系管理员！")
        if cursor.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone():
            raise HTTPException(400, "该用户名已被占用，请更换")

        duration_days = (inv_record.get("duration_days") or 1) if inv_record else 0
        if duration_days > 0:
            expires_dt = now_beijing() + timedelta(days=duration_days)
            vip_expires_at = expires_dt.strftime("%Y-%m-%d %H:%M:%S")
            vip_type = f"{duration_days}天会员"
        else:
            vip_expires_at = None
            vip_type = None

        cursor.execute("""INSERT INTO users
            (username, password_hash, role, daily_quota, used_quota_today, bonus_quota, last_reset_date, vip_expires_at, vip_type)
            VALUES (?, ?, 'user', 999999, 0, 0, ?, ?, ?)""",
            (username, hashed, date.today().isoformat(), vip_expires_at, vip_type))
        user_id = cursor.lastrowid
        if inv_record:
            cursor.execute("""UPDATE invitation_codes
                SET used_count = used_count + 1,
                    status = CASE WHEN used_count + 1 >= max_uses THEN 'used' ELSE 'active' END,
                    used_at = CURRENT_TIMESTAMP, used_by_user_id = ?
                WHERE id = ? AND status = 'active' AND used_count < max_uses""", (user_id, inv_record["id"]))
            if cursor.rowcount != 1:
                raise HTTPException(400, "该邀请码已失效，请获取新邀请码！")
            cursor.execute("INSERT INTO invitation_code_uses (code_id, user_id) VALUES (?, ?)", (inv_record["id"], user_id))
        # Context manager commits account, invitation count, and usage history together.

    version = record_login(user_id, request, "register")
    token = create_access_token({"sub": str(user_id), "username": username, "role": "user", "ver": version})
    return {
        "access_token": token, "token_type": "bearer",
        "user": {"id": user_id, "username": username, "role": "user", **get_quota_info(user_id)}
    }


@router.post("/login")
def login(req: AuthRequest, request: Request):
    require_allowed_ip(request)
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE username = ?", (req.username,))
    row = cursor.fetchone()
    conn.close()

    if not row or not verify_password(req.password, row["password_hash"]):
        raise HTTPException(status_code=400, detail="用户名或密码错误")

    user = dict(row)
    version = record_login(user["id"], request, "password")
    token = create_access_token({"sub": str(user["id"]), "username": user["username"], "role": user["role"], "ver": version})
    quota_info = get_quota_info(user["id"])

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user["id"],
            "username": user["username"],
            "role": user["role"],
            **quota_info
        }
    }

@router.get("/me")
def me(current_user: dict = Depends(get_current_user)):
    quota_info = get_quota_info(current_user["id"])
    return {
        "id": current_user["id"],
        "username": current_user["username"],
        "role": current_user["role"],
        **quota_info
    }

@router.post("/heartbeat")
def heartbeat(current_user: dict = Depends(get_current_user)):
    record_user_activity(current_user["id"], force_db=False)
    return {"status": "ok", "user_id": current_user["id"]}

@router.post("/logout")
def logout(current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn, conn:
        new_version = (current_user.get("auth_version") or 0) + 1
        conn.execute("UPDATE users SET auth_version = ? WHERE id = ?", (new_version, current_user["id"]))
    return {"success": True, "message": "已安全退出登录"}

class ChangePasswordRequest(BaseModel):
    old_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=6, max_length=100)

@router.post("/change-password")
def change_password(req: ChangePasswordRequest, current_user: dict = Depends(get_current_user)):
    if not verify_password(req.old_password, current_user["password_hash"]):
        raise HTTPException(status_code=400, detail="原密码错误，请重新输入")
    if req.old_password == req.new_password:
        raise HTTPException(status_code=400, detail="新密码不能与原密码相同")

    hashed = get_password_hash(req.new_password)
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hashed, current_user["id"]))
    conn.commit()
    conn.close()
    return {"message": "密码修改成功，请牢记新密码！"}

# ==================== LINUX DO Connect OAuth 2.0 ====================
def get_linuxdo_config():
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT key, value FROM system_settings WHERE key IN ('linuxdo_enabled', 'linuxdo_client_id', 'linuxdo_client_secret', 'linuxdo_redirect_uri')")
    settings = {row["key"]: row["value"] for row in cursor.fetchall()}
    conn.close()

    enabled = settings.get("linuxdo_enabled", "true") == "true"
    client_id = settings.get("linuxdo_client_id") or LINUXDO_CLIENT_ID
    client_secret = settings.get("linuxdo_client_secret") or LINUXDO_CLIENT_SECRET
    redirect_uri = settings.get("linuxdo_redirect_uri") or LINUXDO_REDIRECT_URI
    return {
        "enabled": enabled and bool(client_id and client_secret and redirect_uri),
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri
    }

@router.get("/linuxdo/config")
def linuxdo_config():
    cfg = get_linuxdo_config()
    return {
        "enabled": cfg["enabled"] and bool(cfg["client_id"]),
        "client_id": cfg["client_id"],
        "redirect_uri": cfg["redirect_uri"]
    }

@router.get("/linuxdo/login")
def linuxdo_login(request: Request):
    require_allowed_ip(request)
    cfg = get_linuxdo_config()
    if not cfg["enabled"]:
        return RedirectResponse("/?oauth_error=" + quote("LINUX DO 登录当前未启用"))
    if not cfg["client_id"]:
        return RedirectResponse("/?oauth_error=" + quote("系统未配置 LINUX DO Client ID，请联系管理员在后台设置"))

    state = secrets.token_urlsafe(16)
    params = {
        "response_type": "code",
        "client_id": cfg["client_id"],
        "redirect_uri": cfg["redirect_uri"],
        "state": state,
        "scope": "openid profile email"
    }
    authorize_url = f"{LINUXDO_AUTHORIZE_URL}?{urlencode(params)}"
    response = RedirectResponse(authorize_url)
    response.set_cookie(key="linuxdo_oauth_state", value=state, max_age=300, httponly=True, secure=True, samesite="lax")
    return response

@router.get("/callback/linuxdo")
async def linuxdo_callback(request: Request, code: str = None, state: str = None, error: str = None, error_description: str = None):
    require_allowed_ip(request)
    if error:
        err_msg = error_description or error or "LINUX DO 授权被拒绝"
        return RedirectResponse("/?oauth_error=" + quote(err_msg))

    if not code:
        return RedirectResponse("/?oauth_error=" + quote("未接收到授权 Code，请重新尝试登录"))

    saved_state = request.cookies.get("linuxdo_oauth_state")
    if not state or not saved_state or not secrets.compare_digest(state, saved_state):
        return RedirectResponse("/?oauth_error=" + quote("登录校验已失效，请重新发起 LINUX DO 登录"))
    cfg = get_linuxdo_config()
    if not cfg["enabled"]:
        return RedirectResponse("/?oauth_error=" + quote("LINUX DO 登录当前未启用"))
    if not cfg["client_id"] or not cfg["client_secret"]:
        return RedirectResponse("/?oauth_error=" + quote("服务器尚未配置 LINUX DO Client ID 或 Client Secret"))

    token_payload = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": cfg["redirect_uri"],
        "client_id": cfg["client_id"],
        "client_secret": cfg["client_secret"],
    }

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_res = await client.post(
                LINUXDO_TOKEN_URL,
                data=token_payload,
                headers={
                    "Accept": "application/json",
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Suberguo/1.0"
                }
            )
            if token_res.status_code != 200:
                err_text = token_res.text
                try:
                    err_json = token_res.json()
                    err_text = err_json.get("error_description") or err_json.get("error") or err_text
                except Exception:
                    pass
                return RedirectResponse("/?oauth_error=" + quote(f"向 LINUX DO 换取 Token 失败: {err_text}"))

            token_data = token_res.json()
            access_token = token_data.get("access_token")
            if not access_token:
                return RedirectResponse("/?oauth_error=" + quote("LINUX DO 响应中未包含 access_token"))

            # Query User Info
            user_res = await client.get(
                LINUXDO_USER_INFO_URL,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Accept": "application/json",
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Suberguo/1.0"
                }
            )
            if user_res.status_code != 200:
                return RedirectResponse("/?oauth_error=" + quote("获取 LINUX DO 用户信息失败"))

            uinfo = user_res.json()
    except Exception as exc:
        return RedirectResponse("/?oauth_error=" + quote(f"与 LINUX DO 通信超时或异常: {str(exc)}"))

    linuxdo_id = str(uinfo.get("id") or uinfo.get("sub") or "")
    linuxdo_username = uinfo.get("username") or uinfo.get("login") or uinfo.get("name") or f"ld_{linuxdo_id}"
    avatar_url = uinfo.get("avatar_url") or uinfo.get("picture") or ""
    trust_level = int(uinfo.get("trust_level", 0))

    conn = get_db()
    cursor = conn.cursor()

    # 1. Check if user already exists with this linuxdo_id
    cursor.execute("SELECT * FROM users WHERE linuxdo_id = ?", (linuxdo_id,))
    existing_user = cursor.fetchone()

    if existing_user:
        if existing_user["is_banned"]:
            conn.close()
            return RedirectResponse("/?oauth_error=" + quote("账号已被封禁，请联系管理员"))
        user_id = existing_user["id"]
        username = existing_user["username"]
        role = existing_user["role"]
        cursor.execute("""
        UPDATE users SET linuxdo_username = ?, avatar_url = ?, trust_level = ? WHERE id = ?
        """, (linuxdo_username, avatar_url, trust_level, user_id))
        conn.commit()
        conn.close()

        # Generate JWT token
        try:
            version = record_login(user_id, request, "linuxdo")
        except HTTPException as exc:
            return RedirectResponse("/?oauth_error=" + quote(str(exc.detail)))
        jwt_token = create_access_token({"sub": str(user_id), "username": username, "role": role, "ver": version})

        response = RedirectResponse(f"/?token={jwt_token}")
        response.delete_cookie("linuxdo_oauth_state")
        return response
    else:
        conn.close()
        # Create a signed temporary token for the new Linux.do member to bind their invite code
        temp_payload = {
            "purpose": "linuxdo_registration",
            "linuxdo_id": linuxdo_id,
            "linuxdo_username": linuxdo_username,
            "avatar_url": avatar_url,
            "trust_level": trust_level,
            "exp": datetime.now(timezone.utc) + timedelta(minutes=15)
        }
        temp_token = jwt.encode(temp_payload, JWT_SECRET, algorithm=JWT_ALGORITHM)
        response = RedirectResponse(f"/?linuxdo_register=1&temp_token={temp_token}&username={quote(linuxdo_username)}")
        response.delete_cookie("linuxdo_oauth_state")
        return response


class LinuxDoRegisterRequest(BaseModel):
    temp_token: str
    invite_code: str
    turnstile_token: Optional[str] = Field(default=None, max_length=2048)


@router.post("/linuxdo/register", dependencies=[Depends(limit_registration)])
def linuxdo_register(req: LinuxDoRegisterRequest, request: Request):
    verify_registration(request, req.turnstile_token)
    try:
        payload = jwt.decode(req.temp_token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        if payload.get("purpose") != "linuxdo_registration":
            raise HTTPException(400, "授权临时凭证无效")
        linuxdo_id = str(payload["linuxdo_id"])
        linuxdo_username = str(payload["linuxdo_username"])
        avatar_url = str(payload.get("avatar_url", ""))
        trust_level = int(payload.get("trust_level", 0))
    except Exception:
        raise HTTPException(400, "LINUX DO 授权凭证已过期或无效，请重新点击 LINUX DO 登录授权！")

    clean_code = (req.invite_code or "").strip().upper()
    if not clean_code:
        raise HTTPException(400, "平台当前实行邀请注册制，请输入有效的注册邀请码！")

    with closing(get_db()) as conn, conn:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")

        # Check if already registered
        existing = cursor.execute("SELECT id FROM users WHERE linuxdo_id = ?", (linuxdo_id,)).fetchone()
        if existing:
            raise HTTPException(400, "该 LINUX DO 账号已完成绑定注册，请直接点击 LINUX DO 登录！")

        row = cursor.execute("SELECT * FROM invitation_codes WHERE code = ?", (clean_code,)).fetchone()
        if not row:
            raise HTTPException(400, "邀请码不存在或输入有误，请核对后重试！")
        inv_record = dict(row)
        if inv_record["status"] != "active" or inv_record["used_count"] >= inv_record["max_uses"]:
            raise HTTPException(400, "该邀请码已被使用完毕或已失效，请获取新邀请码！")

        values = dict(cursor.execute("SELECT key, value FROM system_settings WHERE key IN ('max_registered_users', 'default_daily_quota')").fetchall())
        try:
            max_users = int(values.get("max_registered_users") or "0")
        except ValueError:
            max_users = 0
        if max_users > 0 and cursor.execute("SELECT COUNT(*) FROM users").fetchone()[0] >= max_users:
            raise HTTPException(403, "平台注册用户数量已达上限，已暂停开放新注册，请联系管理员！")

        desired_username = linuxdo_username.strip() or f"ld_{linuxdo_id}"
        final_username = desired_username
        if cursor.execute("SELECT id FROM users WHERE username = ?", (final_username,)).fetchone():
            final_username = f"{desired_username}_{secrets.token_hex(2)}"

        duration_days = (inv_record.get("duration_days") or 1) if inv_record else 1
        expires_dt = now_beijing() + timedelta(days=duration_days)
        vip_expires_at = expires_dt.strftime("%Y-%m-%d %H:%M:%S")
        vip_type = f"{duration_days}天会员"
        random_pwd_hash = get_password_hash(secrets.token_urlsafe(24))

        cursor.execute("""INSERT INTO users
            (username, password_hash, role, daily_quota, used_quota_today, bonus_quota, last_reset_date, linuxdo_id, linuxdo_username, avatar_url, trust_level, vip_expires_at, vip_type)
            VALUES (?, ?, 'user', 999999, 0, 0, ?, ?, ?, ?, ?, ?, ?)""",
            (final_username, random_pwd_hash, date.today().isoformat(), linuxdo_id, linuxdo_username, avatar_url, trust_level, vip_expires_at, vip_type))
        user_id = cursor.lastrowid

        cursor.execute("""UPDATE invitation_codes
            SET used_count = used_count + 1,
                status = CASE WHEN used_count + 1 >= max_uses THEN 'used' ELSE 'active' END,
                used_at = CURRENT_TIMESTAMP, used_by_user_id = ?
            WHERE id = ? AND status = 'active' AND used_count < max_uses""", (user_id, inv_record["id"]))
        if cursor.rowcount != 1:
            raise HTTPException(400, "该邀请码已失效，请获取新邀请码！")
        cursor.execute("INSERT INTO invitation_code_uses (code_id, user_id) VALUES (?, ?)", (inv_record["id"], user_id))

    version = record_login(user_id, request, "linuxdo")
    token = create_access_token({"sub": str(user_id), "username": final_username, "role": "user", "ver": version})
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user_id, "username": final_username, "role": "user", **get_quota_info(user_id)}
    }

