import json
import httpx
from datetime import date, datetime, timezone, timedelta
from pathlib import Path
from typing import Optional, List, Literal, Dict, Any
from fastapi import APIRouter, HTTPException, Depends, Query
from pydantic import BaseModel, Field
from database import get_db
from auth import get_current_admin, get_password_hash
from config import MEDIA_DIR
from user_activity import get_online_count, get_user_status_detail
from access_control import private_response
from provider_router import ImageModel, image_model_settings
from quota import parse_iso_datetime, format_remaining_duration, now_beijing

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(get_current_admin), Depends(private_response)])

class ProviderCreate(BaseModel):
    name: str = Field(..., min_length=1)
    base_url: str = Field(..., min_length=1)
    api_key: str = Field(..., min_length=1)
    supported_models: List[str] = Field(default_factory=list)
    priority: int = Field(default=1)
    is_active: bool = Field(default=True)
    is_admin_only: bool = Field(default=False)

class ProviderUpdate(BaseModel):
    name: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None
    supported_models: Optional[List[str]] = None
    priority: Optional[int] = None
    is_active: Optional[bool] = None
    is_admin_only: Optional[bool] = None

class SyncModelsRequest(BaseModel):
    models: List[str] = Field(default_factory=list)

class QuotaUpdate(BaseModel):
    daily_quota: Optional[int] = Field(default=None, ge=0)
    bonus_quota: Optional[int] = Field(default=None, ge=0)
    add_bonus_quota: Optional[int] = None

class AdminUserVipUpdate(BaseModel):
    add_days: Optional[float] = None
    set_days: Optional[float] = None
    add_hours: Optional[float] = None
    set_hours: Optional[float] = None
    vip_expires_at: Optional[str] = None
    is_permanent: Optional[bool] = None
    clear_vip: Optional[bool] = None

class RoleUpdate(BaseModel):
    role: str = Field(..., pattern="^(admin|user)$")

class SettingsUpdate(BaseModel):
    default_daily_quota: Optional[int] = None
    image_quota_cost: Optional[int] = None
    video_quota_cost: Optional[int] = None
    chat_quota_cost: Optional[int] = None
    default_chat_model: Optional[str] = None
    force_image_model: Optional[str] = None
    text_to_image_model: Optional[str] = None
    image_to_image_model: Optional[str] = None
    default_video_model: Optional[str] = None
    allow_registration: Optional[bool] = None
    require_invite_code: Optional[bool] = None
    max_registered_users: Optional[int] = None
    linuxdo_enabled: Optional[bool] = None
    linuxdo_client_id: Optional[str] = None
    linuxdo_client_secret: Optional[str] = None
    linuxdo_redirect_uri: Optional[str] = None
    hidden_chat_models: Optional[Any] = None
    hidden_image_models: Optional[Any] = None
    hidden_video_models: Optional[Any] = None

class PasswordReset(BaseModel):
    new_password: str = Field(..., min_length=6, max_length=100)

# ==================== 1. Real-time Dashboard & Stats ====================
@router.get("/stats")
def get_admin_stats():
    conn = get_db()
    cursor = conn.cursor()

    # Total and today's counts
    cursor.execute("SELECT COUNT(*) as c FROM users")
    total_users = cursor.fetchone()["c"]

    cursor.execute("SELECT COUNT(*) as c FROM tasks WHERE type = 'image'")
    total_images = cursor.fetchone()["c"]

    cursor.execute("SELECT COUNT(*) as c FROM tasks WHERE type = 'video'")
    total_videos = cursor.fetchone()["c"]

    # Today's images and videos
    cursor.execute("SELECT COUNT(*) as c FROM tasks WHERE type = 'image' AND date(created_at, 'localtime') = date('now', 'localtime')")
    today_images = cursor.fetchone()["c"]

    cursor.execute("SELECT COUNT(*) as c FROM tasks WHERE type = 'video' AND date(created_at, 'localtime') = date('now', 'localtime')")
    today_videos = cursor.fetchone()["c"]

    # Active tasks (status in ('pending', 'processing'))
    cursor.execute("SELECT COUNT(*) as c FROM tasks WHERE status IN ('pending', 'processing')")
    active_tasks = cursor.fetchone()["c"]

    # Quota spent
    cursor.execute("SELECT COALESCE(SUM(quota_spent), 0) as s FROM tasks WHERE status = 'completed'")
    total_quota_spent = cursor.fetchone()["s"]

    cursor.execute("SELECT COALESCE(SUM(quota_spent), 0) as s FROM tasks WHERE status = 'completed' AND date(created_at, 'localtime') = date('now', 'localtime')")
    today_quota_spent = cursor.fetchone()["s"]

    # Total bonus quota currently held by users
    cursor.execute("SELECT COALESCE(SUM(bonus_quota), 0) as s FROM users")
    total_bonus_quota = cursor.fetchone()["s"]

    # Model usage breakdown for images
    cursor.execute("""
    SELECT model, 
           COUNT(*) as total_count,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_count,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_count
    FROM tasks 
    WHERE type = 'image'
    GROUP BY model
    ORDER BY total_count DESC
    """)
    image_models_usage = [dict(r) for r in cursor.fetchall()]

    # Model usage breakdown for videos
    cursor.execute("""
    SELECT model, 
           COUNT(*) as total_count,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_count,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_count
    FROM tasks 
    WHERE type = 'video'
    GROUP BY model
    ORDER BY total_count DESC
    """)
    video_models_usage = [dict(r) for r in cursor.fetchall()]

    # Recent 8 tasks preview
    cursor.execute("""
    SELECT t.id, t.type, t.model, t.prompt, t.status, t.result_url, t.created_at, u.username
    FROM tasks t
    JOIN users u ON t.user_id = u.id
    ORDER BY t.created_at DESC
    LIMIT 8
    """)
    recent_tasks = [dict(r) for r in cursor.fetchall()]

    conn.close()

    return {
        "total_users": total_users,
        "online_users": get_online_count(),
        "total_images": total_images,
        "total_videos": total_videos,
        "today_images": today_images,
        "today_videos": today_videos,
        "active_tasks": active_tasks,
        "total_quota_spent": total_quota_spent,
        "today_quota_spent": today_quota_spent,
        "total_bonus_quota": total_bonus_quota,
        "image_models_usage": image_models_usage,
        "video_models_usage": video_models_usage,
        "recent_tasks": recent_tasks
    }

# ==================== 2. Providers Management ====================
@router.get("/providers")
def list_providers():
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers ORDER BY priority ASC, id ASC")
    rows = cursor.fetchall()
    conn.close()

    result = []
    for r in rows:
        d = dict(r)
        try:
            d["supported_models"] = json.loads(d["supported_models"])
        except Exception:
            d["supported_models"] = []
        d["is_active"] = bool(d["is_active"])
        d["is_admin_only"] = bool(d.get("is_admin_only")) or ("gemini2api" in d.get("name", "").lower())
        result.append(d)
    return result

@router.post("/providers")
def create_provider(p: ProviderCreate):
    conn = get_db()
    cursor = conn.cursor()
    is_admin_only = 1 if (p.is_admin_only or "gemini2api" in p.name.lower()) else 0
    cursor.execute("""
    INSERT INTO providers (name, base_url, api_key, supported_models, priority, is_active, is_admin_only)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (
        p.name,
        p.base_url.rstrip("/"),
        p.api_key,
        json.dumps(p.supported_models),
        p.priority,
        1 if p.is_active else 0,
        is_admin_only
    ))
    conn.commit()
    new_id = cursor.lastrowid
    conn.close()
    return {"id": new_id, "message": "供应商已添加"}

@router.put("/providers/{provider_id}")
def update_provider(provider_id: int, p: ProviderUpdate):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="供应商不存在")

    current = dict(row)
    name = p.name if p.name is not None else current["name"]
    base_url = p.base_url.rstrip("/") if p.base_url is not None else current["base_url"]
    api_key = p.api_key.strip() if (p.api_key is not None and p.api_key.strip()) else current["api_key"]
    supported_models = json.dumps(p.supported_models) if p.supported_models is not None else current["supported_models"]
    priority = p.priority if p.priority is not None else current["priority"]
    is_active = (1 if p.is_active else 0) if p.is_active is not None else current["is_active"]
    is_admin_only = (1 if p.is_admin_only else 0) if p.is_admin_only is not None else current.get("is_admin_only", 0)

    cursor.execute("""
    UPDATE providers 
    SET name = ?, base_url = ?, api_key = ?, supported_models = ?, priority = ?, is_active = ?, is_admin_only = ?
    WHERE id = ?
    """, (name, base_url, api_key, supported_models, priority, is_active, is_admin_only, provider_id))
    conn.commit()
    conn.close()
    return {"message": "供应商已更新"}

@router.delete("/providers/{provider_id}")
def delete_provider(provider_id: int):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM providers WHERE id = ?", (provider_id,))
    conn.commit()
    conn.close()
    return {"message": "供应商已删除"}

IMAGE_MODEL_KEYWORDS = (
    "image", "imagen", "banana", "flux", "dall-e", "dalle", 
    "midjourney", "imagine", "draw", "paint"
)

VIDEO_MODEL_KEYWORDS = (
    "video", "veo", "sora", "kling", "runway", "luma", "animate", 
    "minimax", "wan", "pika", "vid", "cogvideo", "gen-2", "gen-3", "hailuo"
)

def classify_upstream_models(model_ids: List[str]) -> Dict[str, List[str]]:
    image_models = []
    video_models = []
    other_models = []

    for m in model_ids:
        m_str = str(m).strip()
        if not m_str:
            continue
        m_lower = m_str.lower()
        
        # Check if video first
        is_video = any(kw in m_lower for kw in VIDEO_MODEL_KEYWORDS)
        if is_video:
            video_models.append(m_str)
            continue
            
        # Check if image
        is_image = any(kw in m_lower for kw in IMAGE_MODEL_KEYWORDS)
        if is_image:
            image_models.append(m_str)
            continue
            
        other_models.append(m_str)

    return {
        "image_models": sorted(list(set(image_models))),
        "video_models": sorted(list(set(video_models))),
        "other_models": sorted(list(set(other_models)))
    }

@router.post("/providers/{provider_id}/test")
async def test_provider(provider_id: int):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="供应商不存在")

    p = dict(row)
    url = f"{p['base_url'].rstrip('/')}/models"
    headers = {
        "Authorization": f"Bearer {p['api_key']}" if not p["api_key"].startswith("Bearer ") else p["api_key"]
    }

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.get(url, headers=headers)
            if resp.status_code == 200:
                data = resp.json()
                raw_models = []
                if isinstance(data, dict):
                    raw_models = data.get("data", [])
                elif isinstance(data, list):
                    raw_models = data

                model_ids = []
                for item in raw_models:
                    if isinstance(item, dict) and "id" in item:
                        model_ids.append(str(item["id"]).strip())
                    elif isinstance(item, str):
                        model_ids.append(item.strip())

                classified = classify_upstream_models(model_ids)
                return {
                    "status": "success",
                    "message": f"连接成功！可用模型数: {len(model_ids)} (生图: {len(classified['image_models'])}, 视频: {len(classified['video_models'])})",
                    "models": model_ids[:30],
                    "image_models": classified["image_models"],
                    "video_models": classified["video_models"]
                }
            else:
                return {"status": "error", "message": f"连接失败，状态码 HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        return {"status": "error", "message": f"网络连接异常: {str(e)}"}

@router.post("/providers/{provider_id}/fetch-models")
async def fetch_provider_models(provider_id: int):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="供应商不存在")

    p = dict(row)
    url = f"{p['base_url'].rstrip('/')}/models"
    headers = {
        "Authorization": f"Bearer {p['api_key']}" if not p["api_key"].startswith("Bearer ") else p["api_key"]
    }

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.get(url, headers=headers)
            if resp.status_code == 200:
                data = resp.json()
                raw_models = []
                if isinstance(data, dict):
                    raw_models = data.get("data", [])
                elif isinstance(data, list):
                    raw_models = data

                model_ids = []
                for item in raw_models:
                    if isinstance(item, dict) and "id" in item:
                        model_ids.append(str(item["id"]).strip())
                    elif isinstance(item, str):
                        model_ids.append(item.strip())

                seen = set()
                deduped = []
                for m in model_ids:
                    if m and m not in seen:
                        seen.add(m)
                        deduped.append(m)

                classified = classify_upstream_models(deduped)
                total = len(deduped)
                img_count = len(classified["image_models"])
                vid_count = len(classified["video_models"])

                return {
                    "status": "success",
                    "message": f"成功拉取到 {total} 个模型 (检测出生图模型: {img_count} 个, 视频模型: {vid_count} 个, 对话模型: {len(classified['other_models'])} 个)",
                    "total_count": total,
                    "all_models": deduped,
                    "image_models": classified["image_models"],
                    "video_models": classified["video_models"],
                    "other_models": classified["other_models"]
                }
            else:
                return {
                    "status": "error",
                    "message": f"上游接口返回异常 (HTTP {resp.status_code}): {resp.text[:200]}",
                    "total_count": 0,
                    "all_models": [],
                    "image_models": [],
                    "video_models": [],
                    "other_models": []
                }
    except Exception as e:
        return {
            "status": "error",
            "message": f"拉取模型超时或网络异常: {str(e)}",
            "total_count": 0,
            "all_models": [],
            "image_models": [],
            "video_models": [],
            "other_models": []
        }

@router.post("/providers/{provider_id}/sync-models")
def sync_provider_models(provider_id: int, req: SyncModelsRequest):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="供应商不存在")

    cleaned_models = [str(m).strip() for m in req.models if str(m).strip()]
    if not cleaned_models:
        conn.close()
        raise HTTPException(status_code=400, detail="同步模型列表不能为空")

    cursor.execute(
        "UPDATE providers SET supported_models = ? WHERE id = ?",
        (json.dumps(cleaned_models), provider_id)
    )
    conn.commit()
    conn.close()
    return {
        "status": "success",
        "message": f"已成功同步 {len(cleaned_models)} 个模型至该供应商！工坊与 AI 对话已实时生效。",
        "supported_models": cleaned_models
    }

# ==================== 3. Users Management & Monitoring ====================
@router.get("/users")
def list_users():
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT 
        u.id, 
        u.username, 
        u.role, 
        u.daily_quota, 
        u.used_quota_today, 
        u.bonus_quota,
        u.vip_expires_at,
        u.vip_type,
        u.last_reset_date, 
        u.last_active_at,
        u.created_at,
        u.is_banned, u.ban_reason, u.banned_at,
        (SELECT ip FROM login_events WHERE user_id = u.id ORDER BY id DESC LIMIT 1) AS last_login_ip,
        (SELECT created_at FROM login_events WHERE user_id = u.id ORDER BY id DESC LIMIT 1) AS last_login_at,
        COALESCE(SUM(CASE WHEN t.type = 'image' AND t.status = 'completed' THEN 1 ELSE 0 END), 0) as image_count,
        COALESCE(SUM(CASE WHEN t.type = 'video' AND t.status = 'completed' THEN 1 ELSE 0 END), 0) as video_count,
        COALESCE(SUM(CASE WHEN t.status = 'completed' THEN t.quota_spent ELSE 0 END), 0) as total_quota_spent
    FROM users u
    LEFT JOIN tasks t ON u.id = t.user_id
    GROUP BY u.id
    ORDER BY u.id ASC
    """)
    rows = cursor.fetchall()
    conn.close()

    today_str = now_beijing().date().isoformat()
    now_bj = now_beijing()
    result = []
    for r in rows:
        d = dict(r)
        if d.get("last_reset_date") != today_str:
            d["used_quota_today"] = 0
        daily_rem = max(0, d["daily_quota"] - d["used_quota_today"])
        bonus = d.get("bonus_quota", 0) or 0
        d["bonus_quota"] = bonus
        d["daily_remaining"] = daily_rem
        d["total_remaining"] = daily_rem + bonus
        d["remaining_quota"] = daily_rem + bonus

        # VIP status and label (unified Beijing Time UTC+8)
        exp_dt = parse_iso_datetime(d.get("vip_expires_at"))
        if d.get("role") == "admin":
            d["is_vip"] = True
            d["vip_remaining_label"] = "永久有效 (管理员)"
            d["vip_expires_at"] = "永久有效"
            d["vip_type"] = d.get("vip_type") or "超级管理员"
        elif exp_dt and exp_dt > now_bj:
            d["is_vip"] = True
            rem_sec = int((exp_dt - now_bj).total_seconds())
            d["vip_remaining_label"] = format_remaining_duration(rem_sec)
            d["vip_expires_at"] = exp_dt.strftime("%Y-%m-%d %H:%M:%S")
            d["vip_type"] = d.get("vip_type") or "VIP会员"
        else:
            d["is_vip"] = False
            exp_str = exp_dt.strftime("%m-%d %H:%M") if exp_dt else ""
            d["vip_remaining_label"] = f"已到期 ({exp_str})" if exp_dt else "未开通"
            d["vip_expires_at"] = exp_dt.strftime("%Y-%m-%d %H:%M:%S") if exp_dt else None
            d["vip_type"] = "未开通"

        # Real-time online status calculation
        status_detail = get_user_status_detail(d["id"], d.get("last_active_at"))
        d.update(status_detail)

        result.append(d)
    return result

@router.put("/users/{user_id}/quota")
def update_user_quota(user_id: int, q: QuotaUpdate):
    conn = get_db()
    cursor = conn.cursor()
    updates = []
    params = []
    if q.daily_quota is not None:
        updates.append("daily_quota = ?")
        params.append(q.daily_quota)
    if q.bonus_quota is not None:
        updates.append("bonus_quota = ?")
        params.append(q.bonus_quota)
    elif q.add_bonus_quota is not None:
        updates.append("bonus_quota = COALESCE(bonus_quota, 0) + ?")
        params.append(q.add_bonus_quota)

    if updates:
        params.append(user_id)
        cursor.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", tuple(params))
        conn.commit()
    conn.close()
    return {"message": "用户配额已成功更新"}

@router.put("/users/{user_id}/vip")
def admin_update_user_vip(user_id: int, req: AdminUserVipUpdate, admin: dict = Depends(get_current_admin)):
    """Admin updates, grants, or revokes VIP membership for any user (Beijing Time UTC+8)."""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id, username, role, vip_expires_at FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(404, "用户不存在")

    u = dict(row)
    now_bj = now_beijing()
    curr_exp = parse_iso_datetime(u.get("vip_expires_at"))

    if req.clear_vip:
        new_exp_str = None
        vip_type = "未开通"
    elif req.is_permanent:
        new_exp_str = "2099-12-31 23:59:59"
        vip_type = "永久会员"
    elif req.set_days is not None:
        new_exp = now_bj + timedelta(days=req.set_days)
        new_exp_str = new_exp.strftime("%Y-%m-%d %H:%M:%S")
        days_disp = int(req.set_days) if req.set_days.is_integer() else req.set_days
        vip_type = f"{days_disp}天会员"
    elif req.set_hours is not None:
        new_exp = now_bj + timedelta(hours=req.set_hours)
        new_exp_str = new_exp.strftime("%Y-%m-%d %H:%M:%S")
        hours_disp = int(req.set_hours) if req.set_hours.is_integer() else req.set_hours
        vip_type = f"{hours_disp}小时会员"
    elif req.add_hours is not None:
        if curr_exp and curr_exp > now_bj:
            new_exp = curr_exp + timedelta(hours=req.add_hours)
        else:
            new_exp = now_bj + timedelta(hours=req.add_hours)
        new_exp_str = new_exp.strftime("%Y-%m-%d %H:%M:%S")
        hours_disp = int(req.add_hours) if req.add_hours.is_integer() else req.add_hours
        vip_type = f"+{hours_disp}小时会员"
    elif req.add_days is not None:
        if curr_exp and curr_exp > now_bj:
            new_exp = curr_exp + timedelta(days=req.add_days)
        else:
            new_exp = now_bj + timedelta(days=req.add_days)
        new_exp_str = new_exp.strftime("%Y-%m-%d %H:%M:%S")
        days_disp = int(req.add_days) if req.add_days.is_integer() else req.add_days
        vip_type = f"{days_disp}天会员"
    elif req.vip_expires_at:
        parsed_custom = parse_iso_datetime(req.vip_expires_at)
        new_exp_str = parsed_custom.strftime("%Y-%m-%d %H:%M:%S") if parsed_custom else req.vip_expires_at
        vip_type = "自定义会员"
    else:
        new_exp_str = None
        vip_type = "未激活"

    cursor.execute("UPDATE users SET vip_expires_at = ?, vip_type = ? WHERE id = ?", (new_exp_str, vip_type, user_id))
    conn.commit()
    conn.close()

    return {
        "success": True,
        "message": f"会员状态与有效期（北京时间）已更新为: {new_exp_str or '已到期/清除'}",
        "vip_expires_at": new_exp_str,
        "vip_type": vip_type
    }

@router.put("/users/{user_id}/role")
def update_user_role(user_id: int, r: RoleUpdate):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("BEGIN IMMEDIATE")
    if r.role == "admin":
        row = cursor.execute("SELECT is_banned FROM users WHERE id = ?", (user_id,)).fetchone()
        if row and row["is_banned"]:
            conn.close()
            raise HTTPException(400, "请先解封账号，再更改为管理员")
    cursor.execute("UPDATE users SET role = ? WHERE id = ?", (r.role, user_id))
    conn.commit()
    conn.close()
    return {"message": f"用户角色已更新为 {r.role}"}

@router.delete("/users/{user_id}")
def delete_user(user_id: int, current_admin: dict = Depends(get_current_admin)):
    if user_id == current_admin["id"]:
        raise HTTPException(status_code=400, detail="不能删除自身管理员账号")

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
    cursor.execute("DELETE FROM tasks WHERE user_id = ?", (user_id,))
    conn.commit()
    conn.close()
    return {"message": "用户已删除"}

@router.put("/users/{user_id}/password")
def reset_user_password(user_id: int, p: PasswordReset):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id, username FROM users WHERE id = ?", (user_id,))
    user = cursor.fetchone()
    if not user:
        conn.close()
        raise HTTPException(status_code=404, detail="用户不存在")

    hashed = get_password_hash(p.new_password)
    cursor.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hashed, user_id))
    conn.commit()
    conn.close()
    return {"message": f"用户 {user['username']} 的密码已成功重置！"}

# ==================== 4. Content Audit & Moderation ====================
@router.get("/tasks")
def list_admin_tasks(
    user_id: Optional[int] = Query(None),
    type: Optional[str] = Query(None),
    model: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(24, ge=1, le=100)
):
    offset = (page - 1) * page_size
    conn = get_db()
    cursor = conn.cursor()

    conditions = []
    params = []

    if user_id is not None:
        conditions.append("t.user_id = ?")
        params.append(user_id)
    if type:
        conditions.append("t.type = ?")
        params.append(type)
    if model:
        conditions.append("t.model = ?")
        params.append(model)
    if status:
        conditions.append("t.status = ?")
        params.append(status)
    if search:
        conditions.append("(t.prompt LIKE ? OR t.id LIKE ? OR u.username LIKE ?)")
        search_pattern = f"%{search.strip()}%"
        params.extend([search_pattern, search_pattern, search_pattern])

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    # Count total
    count_sql = f"""
    SELECT COUNT(*) as total
    FROM tasks t
    JOIN users u ON t.user_id = u.id
    {where_clause}
    """
    cursor.execute(count_sql, params)
    total = cursor.fetchone()["total"]

    # Query tasks
    query_sql = f"""
    SELECT 
        t.id,
        t.user_id,
        u.username,
        t.type,
        t.model,
        t.prompt,
        t.parameters,
        t.status,
        t.progress,
        t.result_url,
        t.error_message,
        t.quota_spent,
        t.created_at
    FROM tasks t
    JOIN users u ON t.user_id = u.id
    {where_clause}
    ORDER BY t.created_at DESC
    LIMIT ? OFFSET ?
    """
    cursor.execute(query_sql, params + [page_size, offset])
    rows = cursor.fetchall()
    conn.close()

    items = []
    for r in rows:
        d = dict(r)
        try:
            parameters = json.loads(d["parameters"] or "{}")
        except (TypeError, ValueError):
            parameters = {}
        if not isinstance(parameters, dict):
            parameters = {}
        d["has_reference_image"] = bool(parameters.pop("reference_image", None))
        d["parameters"] = parameters
        items.append(d)

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size
    }

class BatchDeleteTasksRequest(BaseModel):
    task_ids: List[str] = Field(default_factory=list)

@router.post("/tasks/batch-delete")
def batch_delete_tasks_by_admin(req: BatchDeleteTasksRequest):
    clean_ids = [str(tid).strip() for tid in req.task_ids if str(tid).strip()]
    if not clean_ids:
        return {"deleted_count": 0, "message": "未选择任何作品"}

    conn = get_db()
    cursor = conn.cursor()
    placeholders = ",".join("?" for _ in clean_ids)
    cursor.execute(f"DELETE FROM tasks WHERE id IN ({placeholders})", tuple(clean_ids))
    deleted_count = cursor.rowcount
    conn.commit()
    conn.close()

    # Physically remove files from disk
    for tid in clean_ids:
        for ext in ["png", "jpg", "jpeg", "webp", "mp4"]:
            f_path = MEDIA_DIR / f"{tid}.{ext}"
            if f_path.exists():
                try:
                    f_path.unlink()
                except Exception:
                    pass

    return {
        "deleted_count": deleted_count,
        "message": f"已成功批量删除 {deleted_count} 件作品及本地媒体文件"
    }

@router.delete("/tasks/{task_id}")
def delete_task_by_admin(task_id: str):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM tasks WHERE id = ?", (task_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="作品记录不存在")

    task = dict(row)
    cursor.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    conn.commit()
    conn.close()

    # Physically remove file from disk
    for ext in ["png", "jpg", "jpeg", "webp", "mp4"]:
        f_path = MEDIA_DIR / f"{task_id}.{ext}"
        if f_path.exists():
            try:
                f_path.unlink()
            except Exception:
                pass

    return {"message": "违规作品已彻底清理并删除"}

# ==================== 5. System Settings ====================
@router.get("/settings")
def get_settings():
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT key, value FROM system_settings")
    rows = cursor.fetchall()
    conn.close()
    values = {r["key"]: r["value"] for r in rows}
    return {**values, **image_model_settings(values)}

@router.put("/settings")
def update_settings(s: SettingsUpdate):
    from provider_router import get_active_image_models
    choices = [x for x in (s.text_to_image_model, s.image_to_image_model) if x is not None]
    if choices and not set(choices).issubset(get_active_image_models(is_admin=True)):
        raise HTTPException(422, "请选择可用的图片模型")
    conn = get_db()
    cursor = conn.cursor()
    if s.default_daily_quota is not None:
        cursor.execute("UPDATE system_settings SET value = ? WHERE key = 'default_daily_quota'", (str(s.default_daily_quota),))
    if s.image_quota_cost is not None:
        cursor.execute("UPDATE system_settings SET value = ? WHERE key = 'image_quota_cost'", (str(s.image_quota_cost),))
    if s.video_quota_cost is not None:
        cursor.execute("UPDATE system_settings SET value = ? WHERE key = 'video_quota_cost'", (str(s.video_quota_cost),))
    if s.chat_quota_cost is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('chat_quota_cost', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (str(s.chat_quota_cost),))
    if s.default_chat_model is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('default_chat_model', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (str(s.default_chat_model),))
    if s.force_image_model is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('force_image_model', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (str(s.force_image_model),))
    # An old client can still set both modes together. Explicit mode fields take priority.
    model_updates = image_model_settings({"force_image_model": s.force_image_model}) if s.force_image_model is not None else {}
    for key in ("text_to_image_model", "image_to_image_model"):
        if getattr(s, key) is not None:
            model_updates[key] = getattr(s, key)
    for key, value in model_updates.items():
        cursor.execute("""INSERT INTO system_settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value""", (key, value))
    if s.default_video_model is not None:
        cursor.execute("""INSERT INTO system_settings (key, value) VALUES ('default_video_model', ?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value""", (str(s.default_video_model),))
    if s.allow_registration is not None:
        cursor.execute("UPDATE system_settings SET value = ? WHERE key = 'allow_registration'", ("true" if s.allow_registration else "false",))
    if s.require_invite_code is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('require_invite_code', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, ("true" if s.require_invite_code else "false",))
    if s.max_registered_users is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('max_registered_users', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (str(s.max_registered_users),))
    if s.linuxdo_enabled is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('linuxdo_enabled', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, ("true" if s.linuxdo_enabled else "false",))
    if s.linuxdo_client_id is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('linuxdo_client_id', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (s.linuxdo_client_id.strip(),))
    if s.linuxdo_client_secret is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('linuxdo_client_secret', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (s.linuxdo_client_secret.strip(),))
    if s.linuxdo_redirect_uri is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('linuxdo_redirect_uri', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (s.linuxdo_redirect_uri.strip(),))
    def _normalize_hidden(val: Any) -> Optional[str]:
        if val is None:
            return None
        if isinstance(val, (list, set, tuple)):
            clean = [str(x).strip() for x in val if str(x).strip()]
            return json.dumps(clean)
        if isinstance(val, str):
            val_s = val.strip()
            if not val_s:
                return json.dumps([])
            try:
                parsed = json.loads(val_s)
                if isinstance(parsed, list):
                    clean = [str(x).strip() for x in parsed if str(x).strip()]
                    return json.dumps(clean)
            except Exception:
                pass
            clean = [x.strip() for x in val_s.split(",") if x.strip()]
            return json.dumps(clean)
        return json.dumps([])

    if s.hidden_chat_models is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('hidden_chat_models', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (_normalize_hidden(s.hidden_chat_models),))

    if s.hidden_image_models is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('hidden_image_models', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (_normalize_hidden(s.hidden_image_models),))

    if s.hidden_video_models is not None:
        cursor.execute("""
        INSERT INTO system_settings (key, value) VALUES ('hidden_video_models', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (_normalize_hidden(s.hidden_video_models),))

    conn.commit()
    conn.close()
    return {"message": "系统设置已更新"}
