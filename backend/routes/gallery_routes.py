import os
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Optional, List
from pydantic import BaseModel
from fastapi import APIRouter, HTTPException, Depends, Query
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from database import get_db
from auth import get_current_user
from config import MEDIA_DIR

router = APIRouter(prefix="/api/gallery", tags=["gallery"])

class BatchGalleryRequest(BaseModel):
    task_ids: List[str]

def resolve_media_file(task_id: str, ttype: str, result_url: Optional[str] = None) -> Optional[Path]:
    """Find the actual media file on disk using result_url, standard extension, or prefix glob."""
    if result_url:
        fname = Path(result_url).name
        fpath = MEDIA_DIR / fname
        if fpath.exists() and fpath.is_file():
            return fpath
    for ext in (["mp4", "webm", "mov"] if ttype == "video" else ["jpg", "png", "jpeg", "webp"]):
        fpath = MEDIA_DIR / f"{task_id}.{ext}"
        if fpath.exists() and fpath.is_file():
            return fpath
    for m in MEDIA_DIR.glob(f"{task_id}*"):
        if m.is_file():
            suffix = m.suffix.lower()
            if ttype == "video" and suffix in (".mp4", ".webm", ".mov"):
                return m
            elif ttype == "image" and suffix in (".jpg", ".jpeg", ".png", ".webp"):
                return m
    return None

@router.get("")
def get_gallery(
    type: Optional[str] = Query(None, description="image or video or None for all"),
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=100),
    current_user: dict = Depends(get_current_user)
):
    offset = (page - 1) * page_size
    conn = get_db()
    cursor = conn.cursor()

    if type in ("image", "video"):
        cursor.execute("""
        SELECT COUNT(*) as total FROM tasks 
        WHERE user_id = ? AND status = 'completed' AND type = ?
        """, (current_user["id"], type))
        total = cursor.fetchone()["total"]

        cursor.execute("""
        SELECT id, type, model, prompt, parameters, status, result_url, created_at FROM tasks 
        WHERE user_id = ? AND status = 'completed' AND type = ?
        ORDER BY created_at DESC 
        LIMIT ? OFFSET ?
        """, (current_user["id"], type, page_size, offset))
    else:
        cursor.execute("""
        SELECT COUNT(*) as total FROM tasks 
        WHERE user_id = ? AND status = 'completed'
        """, (current_user["id"],))
        total = cursor.fetchone()["total"]

        cursor.execute("""
        SELECT id, type, model, prompt, parameters, status, result_url, created_at FROM tasks 
        WHERE user_id = ? AND status = 'completed'
        ORDER BY created_at DESC 
        LIMIT ? OFFSET ?
        """, (current_user["id"], page_size, offset))

    rows = cursor.fetchall()
    conn.close()

    items = [dict(row) for row in rows]

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size
    }

@router.delete("/{task_id}")
def delete_gallery_item(task_id: str, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (task_id, current_user["id"]))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="作品不存在")

    task = dict(row)
    cursor.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    conn.commit()
    conn.close()

    # Try removing local media file
    file_path = resolve_media_file(task_id, task.get("type", "image"), task.get("result_url"))
    if file_path and file_path.exists():
        try:
            file_path.unlink()
        except Exception:
            pass

    # Remove poster/thumbnails if video
    if task.get("type") == "video":
        for p in [MEDIA_DIR / f"{task_id}.jpg", MEDIA_DIR / f"{task_id}_thumb.jpg"]:
            if p.exists():
                try:
                    p.unlink()
                except Exception:
                    pass

    return {"message": "已成功删除"}

@router.post("/batch-delete")
def batch_delete_gallery_items(req: BatchGalleryRequest, current_user: dict = Depends(get_current_user)):
    if not req.task_ids:
        return {"message": "未选择任何作品", "deleted_ids": []}

    task_ids = req.task_ids[:500]
    placeholders = ",".join(["?"] * len(task_ids))

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute(
        f"SELECT id, type, result_url FROM tasks WHERE user_id = ? AND id IN ({placeholders})",
        [current_user["id"]] + task_ids
    )
    rows = cursor.fetchall()
    deleted_ids = []
    for row in rows:
        tid = row["id"]
        ttype = row["type"]
        rurl = row["result_url"]
        deleted_ids.append(tid)

        file_path = resolve_media_file(tid, ttype, rurl)
        if file_path and file_path.exists():
            try:
                file_path.unlink()
            except Exception:
                pass

        if ttype == "video":
            for p in [MEDIA_DIR / f"{tid}.jpg", MEDIA_DIR / f"{tid}_thumb.jpg"]:
                if p.exists():
                    try:
                        p.unlink()
                    except Exception:
                        pass

    if deleted_ids:
        del_placeholders = ",".join(["?"] * len(deleted_ids))
        cursor.execute(
            f"DELETE FROM tasks WHERE id IN ({del_placeholders})",
            deleted_ids
        )
        conn.commit()
    conn.close()

    return {"message": f"已成功删除 {len(deleted_ids)} 件作品", "deleted_ids": deleted_ids}

@router.post("/batch-download")
def batch_download_gallery_items(req: BatchGalleryRequest, current_user: dict = Depends(get_current_user)):
    if not req.task_ids:
        raise HTTPException(status_code=400, detail="未选择任何作品")

    task_ids = req.task_ids[:200]
    placeholders = ",".join(["?"] * len(task_ids))

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute(
        f"SELECT id, type, model, prompt, result_url, created_at FROM tasks WHERE user_id = ? AND id IN ({placeholders}) ORDER BY created_at DESC",
        [current_user["id"]] + task_ids
    )
    rows = cursor.fetchall()
    conn.close()

    if not rows:
        raise HTTPException(status_code=404, detail="未找到所选作品")

    temp_zip = tempfile.NamedTemporaryFile(delete=False, suffix=".zip")
    temp_zip_path = temp_zip.name
    temp_zip.close()

    prompts_info = []
    files_added = 0
    with zipfile.ZipFile(temp_zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for idx, row in enumerate(rows, start=1):
            tid = row["id"]
            ttype = row["type"]
            prompt = row["prompt"] or ""
            model = row["model"] or ""
            created_at = row["created_at"] or ""
            rurl = row["result_url"]

            file_path = resolve_media_file(tid, ttype, rurl)

            if file_path and file_path.exists():
                ext = file_path.suffix.lstrip(".") or ("mp4" if ttype == "video" else "jpg")
                clean_prompt = "".join(c for c in prompt[:25] if c.isalnum() or c in (" ", "_", "-")).strip()
                arc_name = f"{idx:02d}_{clean_prompt}_{tid[:8]}.{ext}" if clean_prompt else f"{idx:02d}_{tid}.{ext}"
                zf.write(file_path, arcname=arc_name)
                files_added += 1
                prompts_info.append(f"[{idx:02d}] 文件: {arc_name}\n类型: {'视频' if ttype == 'video' else '图片'} | 模型: {model} | 时间: {created_at}\n提示词: {prompt}\n")

        if prompts_info:
            zf.writestr("作品清单与提示词说明.txt", "\n".join(prompts_info).encode("utf-8"))

    if files_added == 0:
        if os.path.exists(temp_zip_path):
            try:
                os.unlink(temp_zip_path)
            except Exception:
                pass
        raise HTTPException(status_code=404, detail="所选作品的媒体文件不存在或已被清理")

    now_str = datetime.now().strftime("%Y%m%d_%H%M%S")
    zip_filename = f"suberguo_gallery_{now_str}.zip"

    def cleanup():
        try:
            if os.path.exists(temp_zip_path):
                os.unlink(temp_zip_path)
        except Exception:
            pass

    return FileResponse(
        temp_zip_path,
        media_type="application/zip",
        filename=zip_filename,
        background=BackgroundTask(cleanup)
    )
