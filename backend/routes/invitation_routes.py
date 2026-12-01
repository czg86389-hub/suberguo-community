import secrets
import string
from datetime import datetime, timezone, timedelta
from typing import Optional, List
from fastapi import APIRouter, HTTPException, Depends, Query
from pydantic import BaseModel, Field

from database import get_db
from auth import get_current_admin, get_current_user
from quota import parse_iso_datetime, get_quota_info, now_beijing

router = APIRouter(tags=["invitations"])

# Unambiguous characters for readable invitation codes (excludes 0, O, 1, I, L)
CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

def generate_single_invite_code(prefix: str = "VIP") -> str:
    part1 = "".join(secrets.choice(CODE_ALPHABET) for _ in range(4))
    part2 = "".join(secrets.choice(CODE_ALPHABET) for _ in range(4))
    clean_prefix = prefix.strip().upper() if prefix else "VIP"
    return f"{clean_prefix}-{part1}-{part2}"


# ----------------- Admin Routes -----------------

class InvitationGenerateRequest(BaseModel):
    duration_days: int = Field(default=1, ge=1, le=3650, description="会员有效天数，可选1, 3, 7, 15, 30天等")
    count: int = Field(default=10, ge=1, le=1000, description="生成数量，单次最多1000个")
    batch_name: Optional[str] = Field(default=None, max_length=100, description="批次备注，如 1天会员体验 / 30天月卡分发")
    max_uses: int = Field(default=1, ge=1, le=10000, description="单码可用次数，默认1次")
    reward_quota: int = Field(default=0, ge=0, le=100000, description="兼容保留额外算力点数")
    prefix: Optional[str] = Field(default="VIP", max_length=10, description="邀请码前缀")


@router.post("/api/admin/invitations/generate")
def admin_generate_invitations(req: InvitationGenerateRequest, admin: dict = Depends(get_current_admin)):
    """Admin bulk generates unique VIP membership invitation codes."""
    conn = get_db()
    cursor = conn.cursor()

    default_batch = f"{req.duration_days}天会员-{now_beijing().strftime('%m%d-%H%M')}"
    batch_name = req.batch_name.strip() if req.batch_name else default_batch
    generated_codes = []

    # Query existing codes to avoid collision
    cursor.execute("SELECT code FROM invitation_codes")
    existing_set = {r["code"] for r in cursor.fetchall()}

    to_insert = []
    attempts = 0
    max_attempts = req.count * 10

    while len(to_insert) < req.count and attempts < max_attempts:
        attempts += 1
        candidate = generate_single_invite_code(req.prefix)
        if candidate not in existing_set:
            existing_set.add(candidate)
            to_insert.append((candidate, batch_name, req.duration_days, req.max_uses, 0, req.reward_quota, "active"))
            generated_codes.append(candidate)

    cursor.executemany("""
        INSERT INTO invitation_codes (code, batch_name, duration_days, max_uses, used_count, reward_quota, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """, to_insert)

    conn.commit()
    conn.close()

    return {
        "success": True,
        "count": len(generated_codes),
        "duration_days": req.duration_days,
        "batch_name": batch_name,
        "max_uses": req.max_uses,
        "reward_quota": req.reward_quota,
        "codes": generated_codes,
        "raw_text": "\n".join(generated_codes)
    }


@router.get("/api/admin/invitations/list")
def admin_list_invitations(
    batch_name: Optional[str] = None,
    status: Optional[str] = None,
    duration_days: Optional[int] = None,
    search: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
    admin: dict = Depends(get_current_admin)
):
    """Admin query paginated invitation codes with filter and stats."""
    conn = get_db()
    cursor = conn.cursor()

    conditions = []
    params = []

    if batch_name:
        conditions.append("i.batch_name = ?")
        params.append(batch_name)
    if status and status in ("active", "used"):
        conditions.append("i.status = ?")
        params.append(status)
    if duration_days:
        conditions.append("i.duration_days = ?")
        params.append(duration_days)
    if search:
        conditions.append("(i.code LIKE ? OR i.batch_name LIKE ?)")
        search_kw = f"%{search.strip().upper()}%"
        params.extend([search_kw, search_kw])

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    # Count total
    count_sql = f"SELECT COUNT(*) as total FROM invitation_codes i {where_clause}"
    cursor.execute(count_sql, params)
    total = cursor.fetchone()["total"]

    # Fetch page with user information if single-used
    offset = (page - 1) * page_size
    fetch_sql = f"""
        SELECT 
            i.id, i.code, i.batch_name, COALESCE(i.duration_days, 1) as duration_days,
            i.max_uses, i.used_count, i.reward_quota, 
            i.status, i.created_at, i.used_at, i.used_by_user_id,
            u.username as used_by_username
        FROM invitation_codes i
        LEFT JOIN users u ON i.used_by_user_id = u.id
        {where_clause}
        ORDER BY i.id DESC
        LIMIT ? OFFSET ?
    """
    cursor.execute(fetch_sql, params + [page_size, offset])
    items = [dict(r) for r in cursor.fetchall()]

    # Overview statistics
    cursor.execute("""
        SELECT 
            COUNT(*) as total_all,
            SUM(CASE WHEN status = 'active' AND used_count < max_uses THEN 1 ELSE 0 END) as total_active,
            SUM(CASE WHEN status = 'used' OR used_count >= max_uses THEN 1 ELSE 0 END) as total_used,
            COALESCE(SUM(used_count), 0) as total_used_count
        FROM invitation_codes
    """)
    stats_row = dict(cursor.fetchone() or {})

    # Distinct batches
    cursor.execute("SELECT DISTINCT batch_name FROM invitation_codes WHERE batch_name IS NOT NULL ORDER BY id DESC")
    batches = [r["batch_name"] for r in cursor.fetchall()]

    conn.close()

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "stats": {
            "total_all": stats_row.get("total_all") or 0,
            "total_active": stats_row.get("total_active") or 0,
            "total_used": stats_row.get("total_used") or 0,
            "total_used_count": stats_row.get("total_used_count") or 0
        },
        "batches": batches
    }


@router.get("/api/admin/invitations/export-raw")
def admin_export_raw_invitations(
    batch_name: Optional[str] = None,
    status: str = "active",
    admin: dict = Depends(get_current_admin)
):
    """Export raw invitation codes one per line for one-click copy to post on forums."""
    conn = get_db()
    cursor = conn.cursor()

    conditions = []
    params = []

    if status == "active":
        conditions.append("status = 'active' AND used_count < max_uses")
    elif status:
        conditions.append("status = ?")
        params.append(status)

    if batch_name:
        conditions.append("batch_name = ?")
        params.append(batch_name)

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    cursor.execute(f"SELECT code FROM invitation_codes {where_clause} ORDER BY id ASC", params)
    codes = [r["code"] for r in cursor.fetchall()]
    conn.close()

    return {
        "count": len(codes),
        "codes": codes,
        "raw_text": "\n".join(codes)
    }


@router.delete("/api/admin/invitations/{inv_id}")
def admin_delete_invitation(inv_id: int, admin: dict = Depends(get_current_admin)):
    """Admin deletes or invalidates an invitation code."""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM invitation_codes WHERE id = ?", (inv_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="邀请码不存在")

    cursor.execute("DELETE FROM invitation_code_uses WHERE code_id = ?", (inv_id,))
    cursor.execute("DELETE FROM invitation_codes WHERE id = ?", (inv_id,))
    conn.commit()
    conn.close()

    return {"success": True, "message": "邀请码已删除"}


# ----------------- User Routes (Redeem / Renew) -----------------

class InvitationRedeemRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=50, description="会员邀请码/兑换码")


@router.post("/api/invitations/redeem")
def redeem_invitation_code(req: InvitationRedeemRequest, current_user: dict = Depends(get_current_user)):
    """
    Logged-in user redeems an invitation code to activate or extend their VIP membership.
    Stacks with existing membership if active, or starts from now if expired.
    """
    clean_code = req.code.strip().upper()
    if not clean_code:
        raise HTTPException(status_code=400, detail="请输入有效的会员邀请码！")

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("BEGIN IMMEDIATE")

    cursor.execute("SELECT * FROM invitation_codes WHERE code = ?", (clean_code,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="邀请码不存在或输入有误，请核对！")

    inv = dict(row)
    if inv["status"] != "active" or inv["used_count"] >= inv["max_uses"]:
        conn.close()
        raise HTTPException(status_code=400, detail="该邀请码已被使用完毕或已失效！")

    # Check if this user already used this specific multi-use code
    cursor.execute("SELECT id FROM invitation_code_uses WHERE code_id = ? AND user_id = ?", (inv["id"], current_user["id"]))
    if cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=400, detail="您已经使用过该邀请码，无法重复兑换同一邀请码！")

    duration_days = inv.get("duration_days") or 1

    # Calculate new vip_expires_at
    cursor.execute("SELECT vip_expires_at, role FROM users WHERE id = ?", (current_user["id"],))
    u = dict(cursor.fetchone())
    curr_exp = parse_iso_datetime(u.get("vip_expires_at"))
    now_bj = now_beijing()

    if curr_exp and curr_exp > now_bj:
        new_exp = curr_exp + timedelta(days=duration_days)
    else:
        new_exp = now_bj + timedelta(days=duration_days)

    new_exp_str = new_exp.strftime("%Y-%m-%d %H:%M:%S")
    vip_type = f"{duration_days}天会员"

    cursor.execute("""
        UPDATE users SET vip_expires_at = ?, vip_type = ? WHERE id = ?
    """, (new_exp_str, vip_type, current_user["id"]))

    # Update invitation code
    new_used_count = inv["used_count"] + 1
    new_status = 'used' if new_used_count >= inv["max_uses"] else 'active'
    cursor.execute("""
        UPDATE invitation_codes
        SET used_count = ?, status = ?, used_at = CURRENT_TIMESTAMP, used_by_user_id = ?
        WHERE id = ?
    """, (new_used_count, new_status, current_user["id"], inv["id"]))

    cursor.execute("""
        INSERT INTO invitation_code_uses (code_id, user_id) VALUES (?, ?)
    """, (inv["id"], current_user["id"]))

    conn.commit()
    conn.close()

    updated_quota = get_quota_info(current_user["id"])

    return {
        "success": True,
        "message": f"🎉 成功激活 {duration_days} 天会员！会员有效期已延长至 {new_exp_str}",
        "duration_days": duration_days,
        "vip_expires_at": new_exp_str,
        "user": {
            "id": current_user["id"],
            "username": current_user["username"],
            "role": current_user["role"],
            **updated_quota
        }
    }
