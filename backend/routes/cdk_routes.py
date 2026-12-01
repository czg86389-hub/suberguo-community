import secrets
from datetime import datetime, date
from typing import Optional, List
from fastapi import APIRouter, HTTPException, Depends, Query
from pydantic import BaseModel, Field

from database import get_db
from auth import get_current_user, get_current_admin

router = APIRouter(tags=["cdk"])

# Unambiguous characters (avoiding 0/O, 1/I, L)
CDK_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

def generate_single_code(prefix: str = "SBG") -> str:
    """Generate a high-entropy format code like SBG-7X9K-2M4P-8QW1"""
    p1 = "".join(secrets.choice(CDK_ALPHABET) for _ in range(4))
    p2 = "".join(secrets.choice(CDK_ALPHABET) for _ in range(4))
    p3 = "".join(secrets.choice(CDK_ALPHABET) for _ in range(4))
    prefix = prefix.strip().upper() or "SBG"
    return f"{prefix}-{p1}-{p2}-{p3}"

# ----------------- User Routes -----------------

class CDKRedeemRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=64, description="CDK兑换码")

@router.post("/api/cdk/redeem")
def redeem_cdk(req: CDKRedeemRequest, current_user: dict = Depends(get_current_user)):
    """User redeems a CDK code for permanent bonus quota points."""
    raw_code = req.code.strip().upper()
    if not raw_code:
        raise HTTPException(status_code=400, detail="请输入有效的兑换码")

    conn = get_db()
    cursor = conn.cursor()

    cursor.execute("SELECT * FROM cdk_codes WHERE code = ?", (raw_code,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="兑换码不存在，请核对后重新输入")

    cdk = dict(row)
    if cdk["status"] == "used":
        used_time = cdk.get("used_at") or "已被使用"
        conn.close()
        raise HTTPException(status_code=400, detail=f"该兑换码已被使用（核销时间：{used_time}），无法重复兑换")

    user_id = current_user["id"]
    quota_pts = cdk["quota_points"]
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # Mark CDK as used
    cursor.execute("""
        UPDATE cdk_codes
        SET status = 'used', used_at = ?, used_by_user_id = ?
        WHERE id = ?
    """, (now_str, user_id, cdk["id"]))

    # Add points directly to user's permanent bonus_quota
    cursor.execute("""
        UPDATE users
        SET bonus_quota = COALESCE(bonus_quota, 0) + ?
        WHERE id = ?
    """, (quota_pts, user_id))

    # Fetch updated user quota details
    cursor.execute("SELECT daily_quota, used_quota_today, bonus_quota, last_reset_date FROM users WHERE id = ?", (user_id,))
    u_row = dict(cursor.fetchone())
    conn.commit()
    conn.close()

    today_str = date.today().isoformat()
    used_today = u_row["used_quota_today"] if u_row["last_reset_date"] == today_str else 0
    remaining_daily = max(0, u_row["daily_quota"] - used_today)
    total_remaining = remaining_daily + (u_row["bonus_quota"] or 0)

    return {
        "success": True,
        "message": f"🎉 兑换成功！已为您增加 {quota_pts} 点永久创作算力",
        "quota_points": quota_pts,
        "bonus_quota": u_row["bonus_quota"],
        "remaining_quota": total_remaining
    }


# ----------------- Admin Routes -----------------

class CDKGenerateRequest(BaseModel):
    count: int = Field(default=10, ge=1, le=1000, description="生成数量，单次最多1000个")
    quota_points: int = Field(default=30, ge=1, le=100000, description="单码包含算力点数")
    batch_name: Optional[str] = Field(default=None, max_length=100, description="批次名称备注")
    prefix: Optional[str] = Field(default="SBG", max_length=10, description="卡密前缀")

@router.post("/api/admin/cdk/generate")
def admin_generate_cdk(req: CDKGenerateRequest, admin: dict = Depends(get_current_admin)):
    """Admin bulk generates unique CDK codes."""
    conn = get_db()
    cursor = conn.cursor()

    batch_name = req.batch_name.strip() if req.batch_name else f"Batch-{datetime.now().strftime('%m%d-%H%M')}"
    generated_codes = []

    # Query existing codes to avoid collision
    cursor.execute("SELECT code FROM cdk_codes")
    existing_set = {r["code"] for r in cursor.fetchall()}

    to_insert = []
    attempts = 0
    max_attempts = req.count * 10

    while len(to_insert) < req.count and attempts < max_attempts:
        attempts += 1
        candidate = generate_single_code(req.prefix)
        if candidate not in existing_set:
            existing_set.add(candidate)
            to_insert.append((candidate, req.quota_points, batch_name, "unused"))
            generated_codes.append(candidate)

    cursor.executemany("""
        INSERT INTO cdk_codes (code, quota_points, batch_name, status)
        VALUES (?, ?, ?, ?)
    """, to_insert)

    conn.commit()
    conn.close()

    return {
        "success": True,
        "count": len(generated_codes),
        "quota_points": req.quota_points,
        "batch_name": batch_name,
        "codes": generated_codes,
        "raw_text": "\n".join(generated_codes)
    }

@router.get("/api/admin/cdk/list")
def admin_list_cdk(
    batch_name: Optional[str] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
    admin: dict = Depends(get_current_admin)
):
    """Admin query paginated CDK records with filter and stats."""
    conn = get_db()
    cursor = conn.cursor()

    conditions = []
    params = []

    if batch_name:
        conditions.append("c.batch_name = ?")
        params.append(batch_name)
    if status and status in ("unused", "used"):
        conditions.append("c.status = ?")
        params.append(status)
    if search:
        conditions.append("c.code LIKE ?")
        params.append(f"%{search.strip().upper()}%")

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    # Count total
    count_sql = f"SELECT COUNT(*) as total FROM cdk_codes c {where_clause}"
    cursor.execute(count_sql, params)
    total = cursor.fetchone()["total"]

    # Fetch page
    offset = (page - 1) * page_size
    fetch_sql = f"""
        SELECT 
            c.id, c.code, c.quota_points, c.batch_name, c.status, 
            c.created_at, c.used_at, c.used_by_user_id,
            u.username as used_by_username,
            u.linuxdo_username as used_by_linuxdo_username
        FROM cdk_codes c
        LEFT JOIN users u ON c.used_by_user_id = u.id
        {where_clause}
        ORDER BY c.id DESC
        LIMIT ? OFFSET ?
    """
    cursor.execute(fetch_sql, params + [page_size, offset])
    items = [dict(r) for r in cursor.fetchall()]

    # Overview statistics
    cursor.execute("""
        SELECT 
            COUNT(*) as total_all,
            SUM(CASE WHEN status = 'unused' THEN 1 ELSE 0 END) as total_unused,
            SUM(CASE WHEN status = 'used' THEN 1 ELSE 0 END) as total_used,
            SUM(quota_points) as total_quota_all,
            SUM(CASE WHEN status = 'used' THEN quota_points ELSE 0 END) as total_quota_redeemed
        FROM cdk_codes
    """)
    stats_row = dict(cursor.fetchone() or {})

    # Distinct batches
    cursor.execute("SELECT DISTINCT batch_name FROM cdk_codes WHERE batch_name IS NOT NULL ORDER BY id DESC")
    batches = [r["batch_name"] for r in cursor.fetchall()]

    conn.close()

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "stats": {
            "total_all": stats_row.get("total_all") or 0,
            "total_unused": stats_row.get("total_unused") or 0,
            "total_used": stats_row.get("total_used") or 0,
            "total_quota_all": stats_row.get("total_quota_all") or 0,
            "total_quota_redeemed": stats_row.get("total_quota_redeemed") or 0
        },
        "batches": batches
    }

@router.get("/api/admin/cdk/export-raw")
def admin_export_raw_cdk(
    batch_name: Optional[str] = None,
    status: str = "unused",
    admin: dict = Depends(get_current_admin)
):
    """
    Export raw codes one per line, directly compatible with cdk.linux.do import pool.
    Default exports all unused codes in the batch (or across all batches).
    """
    conn = get_db()
    cursor = conn.cursor()

    conditions = []
    params = []

    if status:
        conditions.append("status = ?")
        params.append(status)
    if batch_name:
        conditions.append("batch_name = ?")
        params.append(batch_name)

    where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    cursor.execute(f"SELECT code FROM cdk_codes {where_clause} ORDER BY id ASC", params)
    codes = [r["code"] for r in cursor.fetchall()]
    conn.close()

    return {
        "count": len(codes),
        "codes": codes,
        "raw_text": "\n".join(codes)
    }

@router.delete("/api/admin/cdk/{cdk_id}")
def admin_delete_cdk(cdk_id: int, admin: dict = Depends(get_current_admin)):
    """Admin deletes an unused CDK. Used CDKs cannot be deleted to preserve audit logs."""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM cdk_codes WHERE id = ?", (cdk_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="卡密不存在")

    cdk = dict(row)
    if cdk["status"] == "used":
        conn.close()
        raise HTTPException(status_code=400, detail="已使用的卡密已被用户核销，不可删除")

    cursor.execute("DELETE FROM cdk_codes WHERE id = ?", (cdk_id,))
    conn.commit()
    conn.close()

    return {"success": True, "message": "卡密已删除"}
