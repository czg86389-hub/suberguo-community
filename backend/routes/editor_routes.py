import os
import re
import sys
import json
import uuid
import asyncio
import subprocess
import shutil
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, HTTPException, UploadFile, File, Depends, BackgroundTasks
from pydantic import BaseModel, Field

from config import MEDIA_DIR
from auth import get_current_user
from database import get_db

router = APIRouter(prefix="/api/editor", tags=["editor"])

# ==================== DATA SCHEMAS ====================

class ProbeRequest(BaseModel):
    video_url: str

class TrimRequest(BaseModel):
    video_url: str
    start_time: float = Field(..., ge=0.0)
    end_time: float = Field(..., gt=0.0)

class ClipItem(BaseModel):
    video_url: str
    start_time: Optional[float] = None
    end_time: Optional[float] = None
    title: Optional[str] = None

class MergeRequest(BaseModel):
    clips: List[ClipItem]
    aspect_ratio: str = Field(default="16:9", description="auto, 16:9, 9:16, 1:1, 4:3")
    title: Optional[str] = "剪辑合成长视频"

# ==================== HELPER UTILITIES ====================

def resolve_video_path(video_url: str) -> Path:
    """Safely map video URL to local filesystem path in MEDIA_DIR."""
    clean_url = video_url.split("?")[0].strip()
    if "/api/media/" in clean_url:
        filename = clean_url.split("/api/media/")[-1]
        safe_filename = Path(filename).name
        target = MEDIA_DIR / safe_filename
        if target.exists() and target.is_file():
            return target

    # Direct filename check
    filename = Path(clean_url).name
    target = MEDIA_DIR / filename
    if target.exists() and target.is_file():
        return target

    raise HTTPException(status_code=404, detail=f"未找到对应的本地视频文件: {filename}")

def probe_video_file(file_path: Path) -> dict:
    """Use ffprobe to inspect video duration, resolution, and audio tracks."""
    try:
        data = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration",
            "-of", "json", str(file_path)], stderr=subprocess.DEVNULL, timeout=10))
        streams = data["streams"]
        video = next(s for s in streams if s["codec_type"] == "video")
        duration = float(data["format"]["duration"])
        if not 0 < duration < float("inf"):
            raise ValueError("invalid duration")
        return {"duration": round(duration, 2), "width": video["width"], "height": video["height"],
                "has_audio": any(s["codec_type"] == "audio" for s in streams)}
    except (OSError, subprocess.SubprocessError, KeyError, ValueError, StopIteration):
        raise HTTPException(422, "无法读取有效视频或时长") from None


def generate_video_poster(video_path: Path, poster_path: Path, timestamp: float = 0.1):
    if poster_path.is_file() and poster_path.stat().st_size:
        return True
    tmp = poster_path.with_name(f".{uuid.uuid4().hex}.jpg")
    try:
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-ss", str(max(0.0, timestamp)),
                        "-i", str(video_path), "-frames:v", "1", "-q:v", "3", str(tmp)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        if tmp.is_file() and tmp.stat().st_size:
            tmp.replace(poster_path)
            return True
    except (OSError, subprocess.SubprocessError):
        pass
    finally:
        tmp.unlink(missing_ok=True)
    return False


def poster_url(video: Path):
    poster = video.with_suffix(".jpg")
    return f"/api/media/{poster.name}" if generate_video_poster(video, poster) else None


# ==================== BACKGROUND MERGE PROCESSOR ====================

async def async_merge_worker(task_id: str, user_id: int, clips: List[ClipItem], aspect_ratio: str, title: str):
    """Processes multi-clip video concatenation in background."""
    conn = get_db()
    cursor = conn.cursor()
    
    output_filename = f"{task_id}.mp4"
    output_path = MEDIA_DIR / output_filename
    poster_path = MEDIA_DIR / f"{task_id}.jpg"
    temp_dir = MEDIA_DIR / f"temp_{task_id}"
    temp_dir.mkdir(parents=True, exist_ok=True)
    
    try:
        # Determine target resolution
        w, h = 1280, 720
        if aspect_ratio == "9:16":
            w, h = 720, 1280
        elif aspect_ratio == "1:1":
            w, h = 720, 720
        elif aspect_ratio == "4:3":
            w, h = 960, 720
        elif aspect_ratio == "auto" and clips:
            try:
                first_src = resolve_video_path(clips[0].video_url)
                info = probe_video_file(first_src)
                w, h = info["width"], info["height"]
                # Make sure dimensions are even
                w = w - (w % 2)
                h = h - (h % 2)
            except Exception:
                w, h = 1280, 720

        # Update task progress to 20%
        cursor.execute("UPDATE tasks SET progress = 20, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (task_id,))
        conn.commit()

        processed_parts = []
        total_clips = len(clips)

        # 1. Standardize each clip (trim if needed, scale & pad, normalize 30fps & audio)
        for idx, clip in enumerate(clips):
            src_path = resolve_video_path(clip.video_url)
            src_info = probe_video_file(src_path)
            
            start_t = clip.start_time if clip.start_time is not None else 0.0
            end_t = clip.end_time if clip.end_time is not None else src_info["duration"]
            if end_t <= start_t:
                end_t = src_info["duration"]
            clip_dur = max(0.2, end_t - start_t)

            part_file = temp_dir / f"part_{idx:03d}.ts"
            
            # Construct FFmpeg command for this segment
            # Scaler maintains aspect ratio and pads to (w, h)
            filter_str = f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30"

            if src_info["has_audio"]:
                cmd = [
                    "ffmpeg", "-y",
                    "-ss", f"{start_t:.3f}",
                    "-to", f"{end_t:.3f}",
                    "-i", str(src_path),
                    "-vf", filter_str,
                    "-c:v", "libx264", "-preset", "fast", "-crf", "22",
                    "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
                    "-f", "mpegts",
                    str(part_file)
                ]
            else:
                # Add silence audio channel
                cmd = [
                    "ffmpeg", "-y",
                    "-ss", f"{start_t:.3f}",
                    "-to", f"{end_t:.3f}",
                    "-i", str(src_path),
                    "-f", "lavfi", "-t", f"{clip_dur:.3f}", "-i", "anullsrc=r=44100:cl=stereo",
                    "-vf", filter_str,
                    "-c:v", "libx264", "-preset", "fast", "-crf", "22",
                    "-c:a", "aac", "-b:a", "128k", "-shortest",
                    "-f", "mpegts",
                    str(part_file)
                ]

            proc = await asyncio.to_thread(subprocess.run, cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            if proc.returncode != 0 or not part_file.exists():
                raise RuntimeError(f"处理第 {idx+1} 个片段失败: {proc.stderr[-300:] if proc.stderr else '未知错误'}")

            processed_parts.append(part_file)
            
            # Progress calculation (20% -> 80%)
            prog = 20 + int((idx + 1) / total_clips * 60)
            cursor.execute("UPDATE tasks SET progress = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (prog, task_id))
            conn.commit()

        # 2. Concat all standardized TS files into final MP4
        cursor.execute("UPDATE tasks SET progress = 85, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (task_id,))
        conn.commit()

        concat_input = "concat:" + "|".join([str(p) for p in processed_parts])
        final_cmd = [
            "ffmpeg", "-y",
            "-i", concat_input,
            "-c:v", "libx264", "-preset", "fast", "-crf", "20",
            "-c:a", "aac", "-b:a", "160k",
            "-movflags", "+faststart",
            str(output_path)
        ]

        final_proc = await asyncio.to_thread(subprocess.run, final_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        if final_proc.returncode != 0 or not output_path.exists():
            raise RuntimeError(f"合并视频最终输出失败: {final_proc.stderr[-300:] if final_proc.stderr else '未知错误'}")

        # 3. Generate Poster
        generate_video_poster(output_path, poster_path, timestamp=0.5)

        # 4. Mark Task Completed
        result_url = f"/api/media/{output_filename}"
        cursor.execute("""
            UPDATE tasks 
            SET status = 'completed', progress = 100, result_url = ?, local_path = ?, updated_at = CURRENT_TIMESTAMP 
            WHERE id = ?
        """, (result_url, str(output_path), task_id))
        conn.commit()

    except Exception as exc:
        err_msg = str(exc)
        cursor.execute("""
            UPDATE tasks 
            SET status = 'failed', error_message = ?, updated_at = CURRENT_TIMESTAMP 
            WHERE id = ?
        """, (err_msg, task_id))
        conn.commit()
    finally:
        conn.close()
        # Clean up temporary TS parts
        if temp_dir.exists():
            try:
                shutil.rmtree(temp_dir, ignore_errors=True)
            except Exception:
                pass

# ==================== API ROUTE ENDPOINTS ====================

@router.post("/upload")
async def upload_editor_video(
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user)
):
    """Upload user local video for trimming and merging (supports MP4, MOV, WEBM, MKV)."""
    ext = file.filename.split(".")[-1].lower() if "." in file.filename else "mp4"
    if ext not in ("mp4", "mov", "webm", "mkv", "avi"):
        raise HTTPException(status_code=400, detail="只支持常见的视频格式（MP4、MOV、WEBM、MKV）")

    filename = f"user_upload_{uuid.uuid4().hex[:12]}.{ext}"
    target_path = MEDIA_DIR / filename

    content = await file.read()
    if len(content) > 150 * 1024 * 1024:  # 150MB limit
        raise HTTPException(status_code=400, detail="上传视频大小不能超过 150MB")

    target_path.write_bytes(content)
    
    # Generate thumbnail
    poster_filename = f"{target_path.stem}.jpg"
    poster_path = MEDIA_DIR / poster_filename
    generate_video_poster(target_path, poster_path, 0.2)

    info = probe_video_file(target_path)

    return {
        "url": f"/api/media/{filename}",
        "poster_url": f"/api/media/{poster_filename}" if poster_path.exists() else None,
        "filename": filename,
        "duration": info["duration"],
        "width": info["width"],
        "height": info["height"]
    }

@router.post("/probe")
def probe_video(req: ProbeRequest, current_user: dict = Depends(get_current_user)):
    """Inspect duration and resolution of an existing video in gallery or media."""
    path = resolve_video_path(req.video_url)
    info = probe_video_file(path)
    return {
        "video_url": req.video_url,
        "poster_url": poster_url(path),
        "duration": info["duration"],
        "width": info["width"],
        "height": info["height"],
        "has_audio": info["has_audio"]
    }

@router.post("/trim")
def trim_video(req: TrimRequest, current_user: dict = Depends(get_current_user)):
    """Fast clip trimmer for a single video segment."""
    src_path = resolve_video_path(req.video_url)
    
    start_t = max(0.0, req.start_time)
    end_t = req.end_time
    if end_t <= start_t:
        raise HTTPException(status_code=400, detail="截取的结束时间必须大于开始时间")

    clip_id = f"clip_{uuid.uuid4().hex[:12]}"
    clip_filename = f"{clip_id}.mp4"
    clip_path = MEDIA_DIR / clip_filename
    poster_filename = f"{clip_id}.jpg"
    poster_path = MEDIA_DIR / poster_filename

    src_info = probe_video_file(src_path)
    clip_dur = end_t - start_t

    if src_info["has_audio"]:
        cmd = [
            "ffmpeg", "-y",
            "-ss", f"{start_t:.3f}",
            "-to", f"{end_t:.3f}",
            "-i", str(src_path),
            "-c:v", "libx264", "-preset", "fast", "-crf", "22",
            "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart",
            str(clip_path)
        ]
    else:
        cmd = [
            "ffmpeg", "-y",
            "-ss", f"{start_t:.3f}",
            "-to", f"{end_t:.3f}",
            "-i", str(src_path),
            "-c:v", "libx264", "-preset", "fast", "-crf", "22",
            "-an",
            "-movflags", "+faststart",
            str(clip_path)
        ]

    try:
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=30)
        if proc.returncode != 0 or not clip_path.exists():
            raise HTTPException(status_code=500, detail=f"截取片段失败: {proc.stderr[-200:] if proc.stderr else '处理错误'}")

        generate_video_poster(clip_path, poster_path, timestamp=0.1)

        return {
            "clip_id": clip_id,
            "url": f"/api/media/{clip_filename}",
            "poster_url": f"/api/media/{poster_filename}" if poster_path.exists() else None,
            "duration": round(clip_dur, 2),
            "start_time": start_t,
            "end_time": end_t
        }
    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=504, detail="视频截取处理超时")

@router.post("/merge")
async def merge_videos(
    req: MergeRequest,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user)
):
    """Merge multiple video clips into a single continuous video asynchronously."""
    if not req.clips or len(req.clips) < 1:
        raise HTTPException(status_code=400, detail="至少需要提供 1 个视频片段进行合成")

    # Validate that all clip files exist
    for idx, c in enumerate(req.clips):
        try:
            resolve_video_path(c.video_url)
        except HTTPException:
            raise HTTPException(status_code=400, detail=f"第 {idx+1} 个视频源不存在或已被删除")

    task_id = f"merged_{uuid.uuid4().hex[:12]}"
    task_title = req.title or f"多片段剪辑合成 ({len(req.clips)} 段)"
    
    conn = get_db()
    cursor = conn.cursor()
    # Insert task into tasks table so it integrates directly with gallery
    cursor.execute("""
        INSERT INTO tasks (
            id, user_id, type, model, prompt, parameters, status, progress, quota_spent, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    """, (
        task_id,
        current_user["id"],
        "video",
        "剪辑合成工坊",
        task_title,
        json.dumps({
            "aspect_ratio": req.aspect_ratio,
            "clips_count": len(req.clips)
        }, ensure_ascii=False),
        "processing",
        10,
        0  # Free for editing
    ))
    conn.commit()
    conn.close()

    # Trigger background execution
    background_tasks.add_task(
        async_merge_worker,
        task_id=task_id,
        user_id=current_user["id"],
        clips=req.clips,
        aspect_ratio=req.aspect_ratio,
        title=task_title
    )

    return {
        "task_id": task_id,
        "status": "processing",
        "message": "视频合成任务已成功创建，后台正在渲染中"
    }

@router.get("/tasks/{task_id}")
def get_merge_task_status(task_id: str, current_user: dict = Depends(get_current_user)):
    """Poll progress and result of a merge task."""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, type, model, prompt, status, progress, result_url, error_message, created_at, updated_at
        FROM tasks 
        WHERE id = ? AND user_id = ?
    """, (task_id, current_user["id"]))
    row = cursor.fetchone()
    conn.close()

    if not row:
        raise HTTPException(status_code=404, detail="未找到该合成任务")

    return dict(row)

@router.get("/my-videos")
def get_user_available_videos(current_user: dict = Depends(get_current_user)):
    """Quickly fetch user's completed video creations for easy importing into the editor."""
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, prompt, result_url, created_at 
        FROM tasks 
        WHERE user_id = ? AND type = 'video' AND status = 'completed' AND result_url IS NOT NULL
        ORDER BY created_at DESC 
        LIMIT 60
    """, (current_user["id"],))
    rows = cursor.fetchall()
    conn.close()

    items = [dict(r) for r in rows]
    for item in items:
        item["poster_url"] = None
        if item["result_url"].startswith("/api/media/"):
            try:
                item["poster_url"] = poster_url(resolve_video_path(item["result_url"]))
            except HTTPException:
                pass
    return items
