import uuid
from pathlib import Path
from fastapi import APIRouter, HTTPException, UploadFile, File, Depends
from fastapi.responses import FileResponse
from typing import Optional
from config import MEDIA_DIR
from auth import get_optional_user

router = APIRouter(prefix="/api/media", tags=["media"])

@router.api_route("/{filename}", methods=["GET", "HEAD"])
def get_media(filename: str):
    # Security: prevent path traversal
    safe_filename = Path(filename).name
    file_path = MEDIA_DIR / safe_filename
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="媒体文件不存在")

    media_type = "application/octet-stream"
    if safe_filename.endswith(".png"):
        media_type = "image/png"
    elif safe_filename.endswith(".jpg") or safe_filename.endswith(".jpeg"):
        media_type = "image/jpeg"
    elif safe_filename.endswith(".webp"):
        media_type = "image/webp"
    elif safe_filename.endswith(".mp4"):
        media_type = "video/mp4"
    elif safe_filename.endswith(".gif"):
        media_type = "image/gif"
    elif safe_filename.endswith(".bmp"):
        media_type = "image/bmp"
    elif safe_filename.endswith(".heic") or safe_filename.endswith(".heif"):
        media_type = "image/heic"

    return FileResponse(
        path=str(file_path),
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=31536000, immutable"}
    )

@router.post("/upload")
async def upload_media(file: UploadFile = File(...), current_user: Optional[dict] = Depends(get_optional_user)):
    ext = file.filename.split(".")[-1].lower() if "." in file.filename else "jpg"
    if ext not in ("jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "heif"):
        raise HTTPException(status_code=400, detail="只支持上传常用图片格式（JPG、PNG、WEBP、HEIC 等）")

    filename = f"upload_{uuid.uuid4().hex[:12]}.{ext}"
    target_path = MEDIA_DIR / filename

    content = await file.read()
    if len(content) > 20 * 1024 * 1024:  # 20MB limit
        raise HTTPException(status_code=400, detail="图片大小不能超过 20MB")

    target_path.write_bytes(content)
    return {
        "url": f"/api/media/{filename}",
        "filename": filename
    }
