from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, Any
from fastapi import HTTPException, status
from database import get_db

BEIJING_TZ = timezone(timedelta(hours=8))

def now_beijing() -> datetime:
    return datetime.now(BEIJING_TZ)

def parse_iso_datetime(dt_str: Optional[str]) -> Optional[datetime]:
    if not dt_str:
        return None
    try:
        cleaned = str(dt_str).strip().replace("Z", "+00:00")
        if "T" not in cleaned and " " in cleaned:
            cleaned = cleaned.replace(" ", "T")
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=BEIJING_TZ)
        else:
            dt = dt.astimezone(BEIJING_TZ)
        return dt
    except Exception:
        return None

def format_remaining_duration(remaining_seconds: int) -> str:
    if remaining_seconds <= 0:
        return "已到期"
    days = remaining_seconds // 86400
    hours = (remaining_seconds % 86400) // 3600
    minutes = (remaining_seconds % 3600) // 60
    if days > 0:
        return f"剩余 {days}天{hours}小时"
    elif hours > 0:
        return f"剩余 {hours}小时{minutes}分"
    else:
        return f"剩余 {max(1, minutes)}分钟"

def check_and_deduct_quota(user_id: int, cost: int = 1) -> dict:
    """
    VIP 会员制权限校验（统一使用北京时间 UTC+8 计时）：
    1. 管理员拥有永久无限制使用权限
    2. 有效期内的 VIP 会员拥有包括生图、生视频等功能的无限制使用权限，不再扣除信用点数
    3. 未开通或已过期的用户直接拦截，提示激活/续期
    """
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id, username, role, vip_expires_at, vip_type FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        raise HTTPException(status_code=404, detail="用户不存在")

    user = dict(row)
    if user.get("role") == "admin":
        return {
            "is_vip": True,
            "is_admin": True,
            "unlimited": True,
            "vip_remaining_label": "永久有效 (管理员)",
            "remaining_quota": 999999,
            "daily_quota": 999999,
            "used_quota_today": 0,
            "bonus_quota": 0
        }

    vip_expires_at_str = user.get("vip_expires_at")
    exp_dt = parse_iso_datetime(vip_expires_at_str)
    now_bj = now_beijing()

    if not exp_dt or exp_dt <= now_bj:
        exp_time_str = exp_dt.strftime("%Y-%m-%d %H:%M") if exp_dt else ""
        expired_hint = f"已于 {exp_time_str} 到期" if exp_dt else "尚未开通"
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=f"您的会员{expired_hint}。生图与生视频等创作功能需要有效会员资格，请使用会员邀请码激活或联系管理员续期！"
        )

    remaining_seconds = int((exp_dt - now_bj).total_seconds())
    label = format_remaining_duration(remaining_seconds)

    return {
        "is_vip": True,
        "is_admin": False,
        "unlimited": True,
        "vip_expires_at": exp_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "vip_remaining_seconds": remaining_seconds,
        "vip_remaining_label": label,
        "remaining_quota": 999999,
        "daily_quota": 999999,
        "used_quota_today": 0,
        "bonus_quota": 0
    }

def refund_quota(user_id: int, cost: int):
    # 会员制无限制模式下不扣除点数，无须退款点数
    pass

def get_quota_info(user_id: int) -> dict:
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id, username, role, vip_expires_at, vip_type FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        return {
            "is_vip": False,
            "is_admin": False,
            "unlimited": False,
            "vip_expires_at": None,
            "vip_remaining_seconds": 0,
            "vip_remaining_label": "未激活",
            "vip_type": None,
            "daily_quota": 0,
            "used_quota_today": 0,
            "bonus_quota": 0,
            "daily_remaining": 0,
            "total_remaining": 0,
            "remaining_quota": 0
        }

    user = dict(row)
    is_admin = user.get("role") == "admin"
    exp_dt = parse_iso_datetime(user.get("vip_expires_at"))
    now_bj = now_beijing()

    if is_admin:
        is_vip = True
        remaining_seconds = -1
        label = "永久有效 (管理员)"
        expires_str = "永久有效"
        vip_type = user.get("vip_type") or "超级管理员"
    elif exp_dt and exp_dt > now_bj:
        is_vip = True
        remaining_seconds = int((exp_dt - now_bj).total_seconds())
        label = format_remaining_duration(remaining_seconds)
        expires_str = exp_dt.strftime("%Y-%m-%d %H:%M:%S")
        vip_type = user.get("vip_type") or "VIP会员"
    else:
        is_vip = False
        remaining_seconds = 0
        exp_time_str = exp_dt.strftime("%m-%d %H:%M") if exp_dt else ""
        label = f"已到期 ({exp_time_str})" if exp_dt else "未开通会员"
        expires_str = exp_dt.strftime("%Y-%m-%d %H:%M:%S") if exp_dt else None
        vip_type = "普通用户 (未激活)"

    unlimited = is_vip

    return {
        "is_vip": is_vip,
        "is_admin": is_admin,
        "unlimited": unlimited,
        "vip_expires_at": expires_str,
        "vip_remaining_seconds": remaining_seconds,
        "vip_remaining_label": label,
        "vip_type": vip_type,
        "daily_quota": 999999 if unlimited else 0,
        "used_quota_today": 0,
        "bonus_quota": 0,
        "daily_remaining": 999999 if unlimited else 0,
        "total_remaining": 999999 if unlimited else 0,
        "remaining_quota": 999999 if unlimited else 0
    }
