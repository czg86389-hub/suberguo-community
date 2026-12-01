import asyncio
import logging
from contextlib import closing
from datetime import datetime, timezone
from database import get_db
from quota import refund_quota
from provider_router import poll_video_upstream, download_and_save_media

logger = logging.getLogger("suberguo.worker")
VIDEO_TIMEOUT_SECONDS = 15 * 60


async def _poll_video_task(task):
    task_id = task["id"]
    provider_id = task["upstream_provider_id"]
    upstream_task_id = task["upstream_task_id"]
    if str(upstream_task_id).startswith("veo_"):
        return

    # ponytail: the persisted creation time keeps retries/restarts from resetting the deadline.
    created = datetime.fromisoformat(task["created_at"])
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    remaining = VIDEO_TIMEOUT_SECONDS - (datetime.now(timezone.utc) - created).total_seconds()
    if remaining <= 0:
        res = {"status": "failed", "error": "视频生成超过 15 分钟，任务已结束，请稍后重试"}
    elif not upstream_task_id or not provider_id:
        res = {"status": "failed", "error": "视频任务缺少上游标识，无法查询生成结果"}
    else:
        res = await asyncio.wait_for(poll_video_upstream(provider_id, upstream_task_id), remaining)

    status = res.get("status", "processing")
    local_url = None
    if status == "completed":
        video_url = res.get("url")
        if not isinstance(video_url, str) or not video_url.strip():
            status = "failed"
            res["error"] = "上游报告视频完成，但未返回可用的视频地址"
        else:
            auth_key = res.get("provider_api_key")
            auth_header = f"Bearer {auth_key}" if auth_key and not auth_key.startswith("Bearer ") else auth_key
            remaining = VIDEO_TIMEOUT_SECONDS - (datetime.now(timezone.utc) - created).total_seconds()
            local_url = await asyncio.wait_for(
                download_and_save_media(video_url, f"{task_id}.mp4", auth_header=auth_header),
                max(0, remaining),
            )
            if not local_url:
                raise ValueError("Video download returned no saved media")
    if status not in ("completed", "failed"):
        status = "processing"
    try:
        progress = max(0, min(99, int(res.get("progress", task.get("progress", 0)) or 0)))
    except (TypeError, ValueError, OverflowError):
        progress = 0
    if status == "completed":
        progress = 100

    with closing(get_db()) as conn:
        cursor = conn.execute("""
            UPDATE tasks
            SET status = ?, progress = ?, result_url = COALESCE(?, result_url),
                error_message = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'processing'
        """, (status, progress, local_url, str(res.get("error") or "生成失败")[:500] if status == "failed" else None, task_id))
        conn.commit()
        changed = cursor.rowcount > 0
    if not changed:
        return
    if status == "failed":
        refund_quota(task["user_id"], task["quota_spent"])
        logger.info("Task %s failed; quota refund handled once.", task_id)
    elif status == "completed":
        logger.info("Task %s completed successfully.", task_id)
        # Poster generation is optional and must not stall other video tasks.
        try:
            from config import MEDIA_DIR
            mp4_path = MEDIA_DIR / f"{task_id}.mp4"
            if mp4_path.exists():
                proc = await asyncio.create_subprocess_exec(
                    "ffmpeg", "-y", "-ss", "00:00:00.500", "-i", str(mp4_path),
                    "-vframes", "1", "-q:v", "2", str(MEDIA_DIR / f"{task_id}.jpg"),
                    stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                )
                try:
                    await asyncio.wait_for(proc.wait(), 20)
                except asyncio.TimeoutError:
                    proc.kill()
                    await proc.wait()
                    raise
        except Exception as exc:
            logger.warning("Could not generate poster for %s (%s).", task_id, type(exc).__name__)

async def video_poller_loop():
    logger.info("Starting background video poller loop...")
    while True:
        try:
            with closing(get_db()) as conn:
                active_tasks = [dict(row) for row in conn.execute(
                    "SELECT * FROM tasks WHERE type = 'video' AND status = 'processing'"
                )]

            for task in active_tasks:
                try:
                    await _poll_video_task(task)
                except Exception as exc:
                    # Transient polling/download failures retry within the original deadline.
                    logger.warning("Task %s poll/download failed (%s); retrying.", task["id"], type(exc).__name__)

        except Exception as exc:
            logger.error("Error in video poller loop (%s).", type(exc).__name__)

        await asyncio.sleep(3)
