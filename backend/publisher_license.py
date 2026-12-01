# -*- coding: utf-8 -*-
"""TikTok 自动发布客户端授权：按用户发放许可（账号数、电脑数、到期时间），客户端每次运行前签到。

管理员可随时停用/恢复许可、解绑或封锁电脑、释放账号名额；客户端拿不到有效签到就拒绝排期。
管理页面：/publisher-admin（管理员账号登录）。
"""
import hashlib
import json
import re
import secrets
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

from access_control import client_address, private_response
from auth import get_current_admin, get_current_user, create_access_token
from database import get_db
from quota import check_and_deduct_quota, refund_quota
from routes.chat_routes import get_chat_provider

router = APIRouter(tags=["publisher-license"])
DEVICE_ID = re.compile(r"[0-9a-f]{16,64}")
HANDLE = re.compile(r"[a-z0-9_][a-z0-9_.]{0,23}")
ADMIN_PAGE = Path(__file__).with_name("publisher_admin.html")
HASHTAG_MODEL = "grok-chat-fast"
TAG_RE = re.compile(r"[A-Za-z0-9_]{2,40}")
HASHTAG_SYSTEM = (
    "You are a TikTok Shop growth marketer for the {market} market. Given a product name and its specification document, "
    "choose the {count} best hashtags for a short product video that links this product with the TikTok Shop shopping bag. "
    "Order them from broad, high-traffic shopping tags to specific product tags. Rules: only letters, digits and underscores, "
    "no spaces, no '#', no supplier or manufacturer brand names, no misleading claims. Include the shopping tags TikTok Shop sellers "
    "use most (for example tiktokshop, tiktokmademebuyit, tiktokshopfinds), the product category, the product type, one or two "
    "use-scenario or lifestyle tags, and one or two currently popular style or seasonal tags that genuinely fit the product. "
    "Also give a short English category label. Return JSON only: {{\"category\": \"...\", \"hashtags\": [\"tag1\", \"tag2\"]}}"
)


def utcnow():
    return datetime.now(timezone.utc)


def iso(value):
    return value.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_expiry(value):
    """接受 2026-12-31、2026-12-31 23:59、ISO 8601；空值表示永不过期。"""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M"):
        try:
            parsed = datetime.strptime(text, fmt)
            if fmt == "%Y-%m-%d":
                parsed = parsed.replace(hour=23, minute=59, second=59)
            return parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(422, f"到期时间格式错误：{text}（示例 2026-12-31 或 2026-12-31 23:59）") from exc
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def init_publisher_tables():
    with closing(get_db()) as c:
        c.execute("""CREATE TABLE IF NOT EXISTS publisher_licenses (
            user_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1,
            plan TEXT NOT NULL DEFAULT 'standard', max_accounts INTEGER NOT NULL DEFAULT 1,
            max_devices INTEGER NOT NULL DEFAULT 1, expires_at TEXT, offline_grace_hours INTEGER NOT NULL DEFAULT 24,
            notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""")
        c.execute("""CREATE TABLE IF NOT EXISTS publisher_devices (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, device_id TEXT NOT NULL,
            device_name TEXT NOT NULL DEFAULT '', client_version TEXT NOT NULL DEFAULT '',
            first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, last_ip TEXT,
            blocked INTEGER NOT NULL DEFAULT 0, UNIQUE(user_id, device_id))""")
        c.execute("""CREATE TABLE IF NOT EXISTS publisher_accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, handle TEXT NOT NULL,
            first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, last_device_id TEXT, UNIQUE(user_id, handle))""")
        c.execute("""CREATE TABLE IF NOT EXISTS publisher_checkins (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, device_id TEXT NOT NULL,
            accounts INTEGER NOT NULL, result TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', ip TEXT,
            created_at TEXT NOT NULL)""")
        c.execute("CREATE INDEX IF NOT EXISTS idx_publisher_checkins_user ON publisher_checkins(user_id, id)")
        c.execute("""CREATE TABLE IF NOT EXISTS publisher_hashtags (
            key TEXT PRIMARY KEY, user_id INTEGER NOT NULL, model TEXT NOT NULL, product_name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT '', hashtags TEXT NOT NULL, created_at TEXT NOT NULL)""")
        c.commit()


class HashtagRequest(BaseModel):
    product_name: str = Field(..., min_length=2, max_length=400)
    document_text: str = Field(default="", max_length=12000)
    color: str = Field(default="", max_length=60)
    count: int = Field(default=8, ge=3, le=15)
    market: str = Field(default="US", pattern=r"^[A-Za-z]{2,10}$")
    model: Optional[str] = Field(default=None, max_length=60)
    refresh: bool = False


def hashtag_models():
    """可供商家选择的标签模型：站点聊天模型列表；默认 grok-4.20 推理模型排第一。"""
    from routes.chat_routes import get_chat_models
    models = [m for m in get_chat_models()["models"] if isinstance(m, dict) and m.get("id")]
    models.sort(key=lambda m: 0 if m["id"] == HASHTAG_MODEL else 1)
    return models


@router.get("/api/publisher/models", dependencies=[Depends(private_response)])
def list_hashtag_models(user=Depends(get_current_user)):
    return {"default": HASHTAG_MODEL, "models": [{"id": m["id"], "name": m.get("name", m["id"]), "description": m.get("description", "")} for m in hashtag_models()]}


def require_active_license(c, user):
    """标签生成等增值接口只对有效授权开放；不登记电脑、不占名额。"""
    lic = license_row(c, user["id"])
    if lic is None:
        if user.get("role") == "admin":
            return
        raise HTTPException(403, "此云端账号尚未开通 TikTok 自动发布服务，请联系服务商开通。")
    if not lic["enabled"]:
        raise HTTPException(403, "TikTok 自动发布服务已被停用（欠费或违规），请联系服务商恢复。")
    if lic["expires_at"] and utcnow() > datetime.fromisoformat(lic["expires_at"].replace("Z", "+00:00")):
        raise HTTPException(403, f"TikTok 自动发布服务已于 {lic['expires_at'][:10]} 到期，请续费。")


def clean_tags(values, count):
    out = []
    for value in values if isinstance(values, list) else []:
        if not isinstance(value, str):
            continue
        value = value.strip().lstrip("#").replace(" ", "").replace("-", "")
        if TAG_RE.fullmatch(value) and value.lower() not in {x.lower() for x in out}:
            out.append(value)
    if out and "tiktokshop" not in {x.lower() for x in out}:
        out.insert(0, "tiktokshop")
    return out[:count]


async def call_hashtag_model(provider, model, system, user_text):
    key = provider["api_key"]
    headers = {"Authorization": key if key.startswith("Bearer ") else "Bearer " + key}
    body = {"model": model, "stream": False, "temperature": 0.3, "max_tokens": 4000,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user_text}]}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(170, connect=20)) as client:
            response = await client.post(provider["base_url"].rstrip("/") + "/chat/completions", headers=headers, json=body)
    except (httpx.TimeoutException, httpx.NetworkError, httpx.RemoteProtocolError) as exc:
        raise HTTPException(504, "标签模型响应超时，请稍后重试。") from exc
    if response.status_code != 200:
        raise HTTPException(502, f"标签模型服务返回 {response.status_code}。")
    try:
        content = response.json()["choices"][0]["message"]["content"]
        content = re.sub(r"^```(?:json)?\s*|\s*```$", "", str(content).strip())
        start = content.find("{")
        result = json.loads(content) if start == 0 else json.JSONDecoder().raw_decode(content[start:])[0]
        if not isinstance(result, dict):
            raise ValueError("not an object")
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise HTTPException(502, "标签模型返回内容无法解析。") from exc
    return result


MODEL_CALL = call_hashtag_model


@router.post("/api/publisher/hashtags", dependencies=[Depends(private_response)])
async def generate_hashtags(body: HashtagRequest, user=Depends(get_current_user)):
    """按产品资料由推理模型生成 TikTok 热门话题标签；同一资料结果缓存，不重复扣费。"""
    init_publisher_tables()
    with closing(get_db()) as c:
        require_active_license(c, user)
        model = (body.model or HASHTAG_MODEL).strip()
        if model not in {m["id"] for m in hashtag_models()}:
            raise HTTPException(422, f"不支持的标签模型：{model}")
        digest = hashlib.sha256("|".join([model, body.market.upper(), str(body.count), body.product_name.strip(),
                                          body.color.strip(), body.document_text.strip()]).encode("utf-8")).hexdigest()
        row = c.execute("SELECT * FROM publisher_hashtags WHERE key=?", (digest,)).fetchone()
        if row and not body.refresh:
            return {"hashtags": json.loads(row["hashtags"]), "category": row["category"], "model": row["model"], "cached": True}
        cost_row = c.execute("SELECT value FROM system_settings WHERE key='chat_quota_cost'").fetchone()
    cost = int(cost_row["value"]) if cost_row and str(cost_row["value"]).isdigit() else 0
    provider = get_chat_provider(model)
    if not provider:
        raise HTTPException(503, "云端尚未配置标签模型服务。")
    document = body.document_text.strip() or "(no document provided)"
    user_text = (f"Product name: {body.product_name.strip()}\n" + (f"Main color: {body.color.strip()}\n" if body.color.strip() else "")
                 + f"Market: {body.market.upper()}\nNumber of hashtags: {body.count}\n\nSpecification document:\n{document[:12000]}")
    if cost:
        check_and_deduct_quota(user["id"], cost)
    try:
        result = await MODEL_CALL(provider, model, HASHTAG_SYSTEM.format(market=body.market.upper(), count=body.count), user_text)
        tags = clean_tags(result.get("hashtags"), body.count)
        if len(tags) < 3:
            raise HTTPException(502, "标签模型未返回足够的有效标签，请重试。")
    except HTTPException:
        if cost:
            refund_quota(user["id"], cost)
        raise
    category = str(result.get("category") or "")[:80]
    with closing(get_db()) as c:
        c.execute("""INSERT INTO publisher_hashtags(key,user_id,model,product_name,category,hashtags,created_at) VALUES(?,?,?,?,?,?,?)
                     ON CONFLICT(key) DO UPDATE SET hashtags=excluded.hashtags, category=excluded.category, created_at=excluded.created_at""",
                  (digest, user["id"], model, body.product_name.strip()[:400], category, json.dumps(tags), iso(utcnow())))
        c.commit()
    return {"hashtags": tags, "category": category, "model": model, "cached": False}


class CheckinRequest(BaseModel):
    device_id: str = Field(..., min_length=16, max_length=64)
    device_name: str = Field(default="", max_length=120)
    client_version: str = Field(default="", max_length=40)
    accounts: list[str] = Field(default_factory=list, max_length=200)


class LicenseUpdate(BaseModel):
    enabled: Optional[bool] = None
    plan: Optional[str] = Field(default=None, max_length=40)
    max_accounts: Optional[int] = Field(default=None, ge=0, le=10000)
    max_devices: Optional[int] = Field(default=None, ge=0, le=1000)
    expires_at: Optional[str] = Field(default=None, max_length=40)
    clear_expiry: bool = False
    extend_days: Optional[int] = Field(default=None, ge=1, le=3650)
    offline_grace_hours: Optional[int] = Field(default=None, ge=0, le=720)
    notes: Optional[str] = Field(default=None, max_length=2000)


def license_row(c, user_id):
    row = c.execute("SELECT * FROM publisher_licenses WHERE user_id=?", (user_id,)).fetchone()
    return dict(row) if row else None


def summary(c, user_id, lic):
    devices = c.execute("SELECT COUNT(*) FROM publisher_devices WHERE user_id=? AND blocked=0", (user_id,)).fetchone()[0]
    accounts = c.execute("SELECT COUNT(*) FROM publisher_accounts WHERE user_id=?", (user_id,)).fetchone()[0]
    return {"enabled": bool(lic["enabled"]), "plan": lic["plan"], "max_accounts": lic["max_accounts"],
            "max_devices": lic["max_devices"], "expires_at": lic["expires_at"],
            "offline_grace_hours": lic["offline_grace_hours"], "devices_used": devices, "accounts_used": accounts,
            "notes": lic["notes"], "updated_at": lic["updated_at"]}


def record(c, user_id, device_id, accounts, result, detail, ip):
    c.execute("INSERT INTO publisher_checkins(user_id,device_id,accounts,result,detail,ip,created_at) VALUES(?,?,?,?,?,?,?)",
              (user_id, device_id, accounts, result, detail[:500], ip, iso(utcnow())))
    c.execute("DELETE FROM publisher_checkins WHERE user_id=? AND id < (SELECT COALESCE(MAX(id),0) FROM publisher_checkins WHERE user_id=?) - 500",
              (user_id, user_id))


def deny(c, user_id, device_id, accounts, detail, ip, status=403):
    record(c, user_id, device_id, accounts, "denied", detail, ip)
    c.commit()
    raise HTTPException(status, detail)


@router.post("/api/publisher/checkin", dependencies=[Depends(private_response)])
def checkin(body: CheckinRequest, request: Request, user=Depends(get_current_user)):
    """客户端签到：校验许可、登记电脑与账号名额。任何一项不满足都返回 403 并附带原因。"""
    init_publisher_tables()
    device_id = body.device_id.strip().lower()
    if not DEVICE_ID.fullmatch(device_id):
        raise HTTPException(422, "设备标识格式错误")
    handles = []
    for handle in body.accounts:
        handle = str(handle).strip().lstrip("@").lower()
        if not HANDLE.fullmatch(handle) or handle.endswith("."):
            raise HTTPException(422, f"TikTok 用户名格式错误：{handle!r}")
        if handle not in handles:
            handles.append(handle)
    ip, _ = client_address(request)
    now = utcnow()
    with closing(get_db()) as c:
        lic = license_row(c, user["id"])
        if lic is None and user.get("role") == "admin":
            c.execute("""INSERT INTO publisher_licenses(user_id,enabled,plan,max_accounts,max_devices,expires_at,offline_grace_hours,notes,created_at,updated_at)
                         VALUES(?,1,'admin',10000,1000,NULL,24,'管理员自动许可',?,?)""", (user["id"], iso(now), iso(now)))
            lic = license_row(c, user["id"])
        if lic is None:
            deny(c, user["id"], device_id, len(handles), "此云端账号尚未开通 TikTok 自动发布服务，请联系服务商开通。", ip)
        if not lic["enabled"]:
            deny(c, user["id"], device_id, len(handles), "TikTok 自动发布服务已被停用（欠费或违规），请联系服务商恢复。", ip)
        if lic["expires_at"]:
            expires = datetime.fromisoformat(lic["expires_at"].replace("Z", "+00:00"))
            if now > expires:
                deny(c, user["id"], device_id, len(handles), f"TikTok 自动发布服务已于 {lic['expires_at'][:10]} 到期，请续费。", ip)
        device = c.execute("SELECT * FROM publisher_devices WHERE user_id=? AND device_id=?", (user["id"], device_id)).fetchone()
        if device and device["blocked"]:
            deny(c, user["id"], device_id, len(handles), "这台电脑的授权已被撤销，请联系服务商。", ip)
        if device is None:
            used = c.execute("SELECT COUNT(*) FROM publisher_devices WHERE user_id=? AND blocked=0", (user["id"],)).fetchone()[0]
            if used >= lic["max_devices"]:
                deny(c, user["id"], device_id, len(handles),
                     f"可登录的电脑数量已达上限（{lic['max_devices']} 台）。换电脑请先联系服务商解绑旧电脑。", ip)
            c.execute("INSERT INTO publisher_devices(user_id,device_id,device_name,client_version,first_seen,last_seen,last_ip) VALUES(?,?,?,?,?,?,?)",
                      (user["id"], device_id, body.device_name[:120], body.client_version[:40], iso(now), iso(now), ip))
        else:
            c.execute("UPDATE publisher_devices SET device_name=?, client_version=?, last_seen=?, last_ip=? WHERE id=?",
                      (body.device_name[:120] or device["device_name"], body.client_version[:40], iso(now), ip, device["id"]))
        existing = [r["handle"] for r in c.execute("SELECT handle FROM publisher_accounts WHERE user_id=? ORDER BY id", (user["id"],))]
        merged = existing + [h for h in handles if h not in existing]
        if len(merged) > lic["max_accounts"]:
            deny(c, user["id"], device_id, len(handles),
                 f"TikTok 账号数量超过授权上限（已占用 {len(existing)}，上限 {lic['max_accounts']}）。"
                 f"新增：{', '.join('@' + h for h in handles if h not in existing)}。请联系服务商扩容或释放旧账号名额。", ip)
        for handle in handles:
            c.execute("""INSERT INTO publisher_accounts(user_id,handle,first_seen,last_seen,last_device_id) VALUES(?,?,?,?,?)
                         ON CONFLICT(user_id,handle) DO UPDATE SET last_seen=excluded.last_seen, last_device_id=excluded.last_device_id""",
                      (user["id"], handle, iso(now), iso(now), device_id))
        record(c, user["id"], device_id, len(handles), "ok", "", ip)
        c.commit()
        refreshed = create_access_token({"sub": str(user["id"]), "username": user["username"], "role": user["role"], "ver": user.get("auth_version", 0)}, expires_delta=timedelta(days=365))
        return {"ok": True, "server_time": iso(now), "username": user["username"], "license": summary(c, user["id"], lic), "refreshed_token": refreshed}


@router.get("/api/publisher/status", dependencies=[Depends(private_response)])
def status(user=Depends(get_current_user)):
    init_publisher_tables()
    with closing(get_db()) as c:
        lic = license_row(c, user["id"])
        if lic is None:
            return {"licensed": False, "license": None}
        return {"licensed": True, "license": summary(c, user["id"], lic)}


admin = APIRouter(prefix="/api/admin/publisher", tags=["publisher-admin"],
                  dependencies=[Depends(get_current_admin), Depends(private_response)])


@admin.get("/users")
def search_users(q: str = ""):
    with closing(get_db()) as c:
        rows = c.execute("SELECT id, username, role, created_at FROM users WHERE username LIKE ? ORDER BY id DESC LIMIT 50",
                         (f"%{q.strip()}%",)).fetchall()
    return [dict(r) for r in rows]


@admin.get("/licenses")
def list_licenses():
    init_publisher_tables()
    with closing(get_db()) as c:
        rows = c.execute("""SELECT l.*, u.username, u.role,
                            (SELECT COUNT(*) FROM publisher_devices d WHERE d.user_id=l.user_id AND d.blocked=0) AS devices_used,
                            (SELECT COUNT(*) FROM publisher_accounts a WHERE a.user_id=l.user_id) AS accounts_used,
                            (SELECT MAX(created_at) FROM publisher_checkins k WHERE k.user_id=l.user_id) AS last_checkin,
                            (SELECT result FROM publisher_checkins k WHERE k.user_id=l.user_id ORDER BY id DESC LIMIT 1) AS last_result
                            FROM publisher_licenses l JOIN users u ON u.id=l.user_id ORDER BY l.updated_at DESC""").fetchall()
    return [dict(r) for r in rows]


@admin.put("/licenses/{user_id}")
def upsert_license(user_id: int, body: LicenseUpdate, request: Request, me=Depends(get_current_admin)):
    init_publisher_tables()
    now = utcnow()
    with closing(get_db()) as c:
        if not c.execute("SELECT 1 FROM users WHERE id=?", (user_id,)).fetchone():
            raise HTTPException(404, "用户不存在")
        lic = license_row(c, user_id) or {"enabled": 1, "plan": "standard", "max_accounts": 1, "max_devices": 1,
                                          "expires_at": None, "offline_grace_hours": 24, "notes": ""}
        if body.enabled is not None:
            lic["enabled"] = int(body.enabled)
        for key in ("plan", "max_accounts", "max_devices", "offline_grace_hours", "notes"):
            if getattr(body, key) is not None:
                lic[key] = getattr(body, key)
        if body.clear_expiry:
            lic["expires_at"] = None
        elif body.expires_at is not None:
            parsed = parse_expiry(body.expires_at)
            lic["expires_at"] = iso(parsed) if parsed else None
        if body.extend_days:
            base = datetime.fromisoformat(lic["expires_at"].replace("Z", "+00:00")) if lic["expires_at"] else now
            lic["expires_at"] = iso(max(base, now) + timedelta(days=body.extend_days))
        c.execute("""INSERT INTO publisher_licenses(user_id,enabled,plan,max_accounts,max_devices,expires_at,offline_grace_hours,notes,created_at,updated_at)
                     VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled, plan=excluded.plan,
                     max_accounts=excluded.max_accounts, max_devices=excluded.max_devices, expires_at=excluded.expires_at,
                     offline_grace_hours=excluded.offline_grace_hours, notes=excluded.notes, updated_at=excluded.updated_at""",
                  (user_id, lic["enabled"], lic["plan"], lic["max_accounts"], lic["max_devices"], lic["expires_at"],
                   lic["offline_grace_hours"], lic["notes"], iso(now), iso(now)))
        ip, _ = client_address(request)
        c.execute("INSERT INTO publisher_checkins(user_id,device_id,accounts,result,detail,ip,created_at) VALUES(?,?,?,?,?,?,?)",
                  (user_id, "admin", 0, "admin_update", f"by {me['username']}: {body.model_dump(exclude_none=True)}"[:500], ip, iso(now)))
        c.commit()
        return summary(c, user_id, license_row(c, user_id))


@admin.get("/licenses/{user_id}")
def license_detail(user_id: int):
    init_publisher_tables()
    with closing(get_db()) as c:
        lic = license_row(c, user_id)
        if lic is None:
            raise HTTPException(404, "该用户尚未开通")
        user = c.execute("SELECT id, username, role FROM users WHERE id=?", (user_id,)).fetchone()
        devices = [dict(r) for r in c.execute("SELECT * FROM publisher_devices WHERE user_id=? ORDER BY id", (user_id,))]
        accounts = [dict(r) for r in c.execute("SELECT * FROM publisher_accounts WHERE user_id=? ORDER BY id", (user_id,))]
        checkins = [dict(r) for r in c.execute("SELECT * FROM publisher_checkins WHERE user_id=? ORDER BY id DESC LIMIT 50", (user_id,))]
        return {"user": dict(user) if user else None, "license": summary(c, user_id, lic), "devices": devices,
                "accounts": accounts, "checkins": checkins}


@admin.delete("/licenses/{user_id}/devices/{device_id}")
def unbind_device(user_id: int, device_id: str, block: bool = False):
    """解绑（释放名额，允许该电脑重新登记）或封锁（该电脑永久拒绝，不占名额）。"""
    with closing(get_db()) as c:
        if block:
            changed = c.execute("UPDATE publisher_devices SET blocked=1 WHERE user_id=? AND device_id=?", (user_id, device_id)).rowcount
        else:
            changed = c.execute("DELETE FROM publisher_devices WHERE user_id=? AND device_id=?", (user_id, device_id)).rowcount
        c.commit()
    if not changed:
        raise HTTPException(404, "设备不存在")
    return {"ok": True, "blocked": block}


@admin.delete("/licenses/{user_id}/accounts/{handle}")
def release_account(user_id: int, handle: str):
    with closing(get_db()) as c:
        changed = c.execute("DELETE FROM publisher_accounts WHERE user_id=? AND handle=?", (user_id, handle.strip().lstrip("@").lower())).rowcount
        c.commit()
    if not changed:
        raise HTTPException(404, "账号不存在")
    return {"ok": True}


@router.get("/publisher-admin", include_in_schema=False)
def admin_page():
    return HTMLResponse(ADMIN_PAGE.read_text(encoding="utf-8"), headers={"Cache-Control": "no-store"})


router.include_router(admin)
