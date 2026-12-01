import json
import uuid
import asyncio
from typing import Optional
from fastapi import APIRouter, HTTPException, Depends, BackgroundTasks
from pydantic import BaseModel, Field
from database import get_db
from auth import get_current_user, get_optional_user
from quota import check_and_deduct_quota, refund_quota, get_quota_info
from provider_router import (
    generate_image_upstream,
    create_video_upstream,
    image_model_settings,
    ImageModel,
    IMAGE_MODELS,
    is_video_model,
    is_image_model,
    is_veo_chat_video,
    run_veo_video_task,
    get_provider_for_model,
    is_admin_only_provider,
    is_model_admin_only,
    get_active_image_models
)
from access_control import ensure_account_active

router = APIRouter(prefix="/api/generate", tags=["generation"])

class ImageGenRequest(BaseModel):
    prompt: str = Field(..., min_length=1)
    model: Optional[str] = None
    aspect_ratio: str = Field(default="1:1")
    resolution: str = Field(default="1k")
    size: Optional[str] = None
    reference_image: Optional[str] = None

class VideoGenRequest(BaseModel):
    prompt: str = Field(..., min_length=1)
    model: Optional[str] = None
    duration: int = Field(default=6)
    aspect_ratio: str = Field(default="16:9")
    resolution: str = Field(default="720p")
    reference_image: Optional[str] = None

def _parse_hidden_set(val: Optional[str]) -> set:
    if not val:
        return set()
    try:
        arr = json.loads(val)
        if isinstance(arr, list):
            return set(str(x).strip() for x in arr if str(x).strip())
    except Exception:
        pass
    return set(x.strip() for x in str(val).split(",") if x.strip())

@router.get("/models")
def get_available_models(
    include_hidden: bool = False,
    current_user: Optional[dict] = Depends(get_optional_user)
):
    is_admin = bool(current_user and current_user.get("role") == "admin")
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers WHERE is_active = 1")
    rows = cursor.fetchall()

    image_models = set()
    video_models = set()

    for row in rows:
        p = dict(row)
        if not is_admin and is_admin_only_provider(p):
            continue
        try:
            models = json.loads(p["supported_models"])
            for m in models:
                m_str = str(m).strip()
                if not m_str or m_str == "*":
                    continue
                if is_video_model(m_str):
                    video_models.add(m_str)
                elif is_image_model(m_str):
                    image_models.add(m_str)
        except Exception:
            continue

    # Costs and independent image modes; no provider credentials are returned.
    cursor.execute("SELECT key, value FROM system_settings WHERE key IN ('image_quota_cost', 'video_quota_cost', 'force_image_model', 'text_to_image_model', 'image_to_image_model', 'default_video_model', 'hidden_image_models', 'hidden_video_models')")
    setting_rows = {r["key"]: r["value"] for r in cursor.fetchall()}
    conn.close()

    image_quota_cost = int(setting_rows.get("image_quota_cost", "1"))
    video_quota_cost = int(setting_rows.get("video_quota_cost", "5"))

    hidden_image_models = _parse_hidden_set(setting_rows.get("hidden_image_models"))
    hidden_video_models = _parse_hidden_set(setting_rows.get("hidden_video_models"))

    # Default fallbacks if providers have no models
    if not image_models:
        image_models = {"gpt-image-2", "grok-imagine-image-2.0"}
    if not video_models:
        video_models = {"grok-imagine-video"}

    # Hide models in user studios unless explicitly requested with include_hidden=True by admin
    if not (is_admin and include_hidden):
        if hidden_image_models:
            image_models = {m for m in image_models if m not in hidden_image_models}
        if hidden_video_models:
            video_models = {m for m in video_models if m not in hidden_video_models}

    sorted_image_models = sorted(list(image_models))
    sorted_video_models = sorted(list(video_models))

    image_modes = image_model_settings(setting_rows, valid_models=sorted_image_models)

    default_video = setting_rows.get("default_video_model")
    if not default_video or default_video not in sorted_video_models:
        default_video = sorted_video_models[0] if sorted_video_models else "grok-imagine-video"

    return {
        "image_models": sorted_image_models,
        "video_models": sorted_video_models,
        "image_quota_cost": image_quota_cost,
        "video_quota_cost": video_quota_cost,
        "force_image_model": image_modes["text_to_image_model"],  # Compatibility for older frontends.
        "default_video_model": default_video,
        **image_modes
    }

@router.post("/image")
async def generate_image(req: ImageGenRequest, background_tasks: BackgroundTasks, current_user: dict = Depends(get_current_user)):
    user_id = current_user["id"]
    ensure_account_active(user_id)

    req.reference_image = (req.reference_image or "").strip() or None
    mode = "image_to_image" if req.reference_image else "text_to_image"
    # Explicit, validated user choice wins; per-mode global settings are defaults only.
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT key, value FROM system_settings WHERE key IN ('image_quota_cost', 'force_image_model', 'text_to_image_model', 'image_to_image_model', 'hidden_image_models')")
    setting_rows = {r["key"]: r["value"] for r in cursor.fetchall()}
    conn.close()

    cost = int(setting_rows.get("image_quota_cost", "1"))
    valid_image_models = get_active_image_models(is_admin=current_user.get("role") == "admin")
    if req.model is not None and req.model not in valid_image_models:
        raise HTTPException(422, "请选择可用的图片模型")
    actual_model = req.model or image_model_settings(setting_rows, valid_models=valid_image_models)[mode + "_model"]
    if mode == "image_to_image" and actual_model == "grok-imagine-image-2.0":
        actual_model = "grok-imagine-image-edit" 

    if current_user.get("role") != "admin":
        if is_model_admin_only(actual_model):
            raise HTTPException(
                status_code=403,
                detail=f"模型 '{actual_model}' 仅管理员可见并可用，普通用户暂无使用权限。"
            )
        hidden_image_set = _parse_hidden_set(setting_rows.get("hidden_image_models"))
        if actual_model in hidden_image_set:
            raise HTTPException(
                status_code=403,
                detail=f"图片模型 '{actual_model}' 已被管理员隐藏，暂不开放使用。"
            )

    # Check and deduct quota
    quota_res = check_and_deduct_quota(user_id, cost)
    task_id = f"img_{uuid.uuid4().hex[:12]}"

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO tasks (id, user_id, type, model, prompt, parameters, status, progress, quota_spent)
    VALUES (?, ?, 'image', ?, ?, ?, 'processing', 20, ?)
    """, (
        task_id,
        user_id,
        actual_model,
        req.prompt,
        json.dumps({
            "aspect_ratio": req.aspect_ratio,
            "resolution": req.resolution,
            "size": req.size,
            "generation_mode": mode,
            "reference_image": req.reference_image
        }),
        cost
    ))
    conn.commit()
    conn.close()

    async def run_image():
        try:
            res = await asyncio.wait_for(generate_image_upstream(
                task_id=task_id,
                model=actual_model,
                prompt=req.prompt,
                aspect_ratio=req.aspect_ratio,
                resolution=req.resolution,
                size=req.size,
                reference_image=req.reference_image
            ), timeout=840)

            result_url = res["result_url"]
            provider_id = res["provider_id"]
            used_model = res.get("actual_model") or actual_model

            conn = get_db()
            cursor = conn.cursor()
            cursor.execute("SELECT status FROM tasks WHERE id = ?", (task_id,))
            check_row = cursor.fetchone()
            if check_row and check_row["status"] == "cancelled":
                conn.close()
                return {"task_id": task_id, "status": "cancelled", "message": "任务已由用户取消"}

            cursor.execute("""
            UPDATE tasks 
            SET status = 'completed', progress = 100, result_url = ?, upstream_provider_id = ?, model = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'processing'
            """, (result_url, provider_id, used_model, task_id))
            conn.commit()
            conn.close()

            return {
                "task_id": task_id,
                "status": "completed",
                "progress": 100,
                "result_url": result_url,
                "quota": get_quota_info(user_id)
            }

        except (Exception, asyncio.CancelledError) as e:

            err_msg = e.detail if isinstance(e, HTTPException) else (str(e) or "生成服务重启或任务已中断")

            conn = get_db()
            cursor = conn.cursor()
            cursor.execute("""
            UPDATE tasks 
            SET status = 'failed', error_message = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status = 'processing'
            """, (err_msg, task_id))
            failed_now = cursor.rowcount > 0
            conn.commit()
            conn.close()
            if failed_now:
                refund_quota(user_id, cost)
            if "muse" in actual_model.lower():
                return None

            status_code = e.status_code if isinstance(e, HTTPException) else 500
            raise HTTPException(status_code=status_code, detail=f"图片生成失败: {err_msg}（额度已自动返还）")
    if "muse" in actual_model.lower():
        # ponytail: native response background task; one process, no new queue dependency.
        # Persisted task status is polled by the UI; never hold the CDN request open.
        background_tasks.add_task(run_image)
        return {"task_id": task_id, "status": "processing", "progress": 20,
                "quota": get_quota_info(user_id)}
    return await run_image()


@router.post("/video")
async def generate_video(req: VideoGenRequest, current_user: dict = Depends(get_current_user)):
    user_id = current_user["id"]
    ensure_account_active(user_id)

    # Dynamic cost from system_settings
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT value FROM system_settings WHERE key = 'video_quota_cost'")
    cost_row = cursor.fetchone()
    conn.close()
    cost = int(cost_row["value"]) if cost_row and cost_row["value"] else 5

    # Determine video model
    actual_model = (req.model or "").strip()
    if not actual_model:
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT value FROM system_settings WHERE key = 'default_video_model'")
        row = cursor.fetchone()
        conn.close()
        actual_model = row["value"] if row and row["value"] else "grok-imagine-video"

    if current_user.get("role") != "admin":
        if is_model_admin_only(actual_model):
            raise HTTPException(
                status_code=403,
                detail=f"模型 '{actual_model}' 仅管理员可见并可用，普通用户暂无使用权限。"
            )
        conn_check = get_db()
        c_check = conn_check.cursor()
        c_check.execute("SELECT value FROM system_settings WHERE key = 'hidden_video_models'")
        h_row = c_check.fetchone()
        conn_check.close()
        if h_row:
            hidden_vid_set = _parse_hidden_set(h_row["value"])
            if actual_model in hidden_vid_set:
                raise HTTPException(
                    status_code=403,
                    detail=f"视频模型 '{actual_model}' 已被管理员隐藏，暂不开放使用。"
                )

    is_veo = is_veo_chat_video(actual_model)
    is_muse = "muse" in actual_model.lower()

    # Validate supported parameters strictly
    req_res = req.resolution.lower()
    if is_veo:
        allowed_durations = [5, 6, 8, 10]
        allowed_resolutions = ["720p", "1080p"]
        if req.duration not in allowed_durations or req_res not in allowed_resolutions:
            raise HTTPException(
                status_code=400,
                detail="VEO 模型支持 5秒、6秒、8秒、10秒 时长与 720P、1080P 视频选择，其它不支持的参数已拦截。"
            )
    elif is_muse:
        allowed_durations = [5, 6, 8, 10]
        allowed_resolutions = ["720p", "1080p"]
        if req.duration not in allowed_durations or req_res not in allowed_resolutions:
            raise HTTPException(
                status_code=400,
                detail="MUSE 模型支持 5秒、6秒、8秒、10秒 时长与 720P、1080P 视频选择，其它不支持的参数已拦截。"
            )
    else:
        if req.duration != 6 or req_res != "720p":
            raise HTTPException(
                status_code=400,
                detail="当前模型目前只支持生成 6 秒时长与 720P 视频选择，本次额度不扣除，请使用支持的参数。"
            )

    # Check concurrent tasks for the same user
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT id FROM tasks 
    WHERE user_id = ? AND type = 'video' AND status = 'processing'
    """, (user_id,))
    if cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=429, detail="您当前已有一个视频任务正在渲染中，请等待其完成后再发起新任务。")

    conn.close()

    # Deduct quota
    quota_res = check_and_deduct_quota(user_id, cost)
    task_id = f"vid_{uuid.uuid4().hex[:12]}"

    if is_veo:
        try:
            provider = await get_provider_for_model(actual_model)
            provider_id = provider["id"]
            upstream_task_id = f"veo_{task_id}"

            conn = get_db()
            cursor = conn.cursor()
            cursor.execute("""
            INSERT INTO tasks (id, user_id, type, model, prompt, parameters, status, progress, upstream_task_id, upstream_provider_id, quota_spent)
            VALUES (?, ?, 'video', ?, ?, ?, 'processing', 15, ?, ?, ?)
            """, (
                task_id,
                user_id,
                actual_model,
                req.prompt,
                json.dumps({
                    "duration": req.duration,
                    "aspect_ratio": req.aspect_ratio,
                    "resolution": req.resolution,
                    "reference_image": req.reference_image
                }),
                upstream_task_id,
                provider_id,
                cost
            ))
            conn.commit()
            conn.close()

            asyncio.create_task(run_veo_video_task(
                task_id=task_id,
                user_id=user_id,
                model=actual_model,
                prompt=req.prompt,
                reference_image=req.reference_image,
                duration=req.duration,
                aspect_ratio=req.aspect_ratio,
                resolution=req.resolution,
                cost=cost,
                provider=provider
            ))

            return {
                "task_id": task_id,
                "status": "processing",
                "progress": 15,
                "quota": get_quota_info(user_id)
            }
        except Exception as e:
            refund_quota(user_id, cost)
            err_msg = e.detail if isinstance(e, HTTPException) else str(e)
            status_code = e.status_code if isinstance(e, HTTPException) else 500
            raise HTTPException(status_code=status_code, detail=f"提交视频生成任务失败: {err_msg}（额度已自动返还）")

    try:
        res = await create_video_upstream(
            task_id=task_id,
            model=actual_model,
            prompt=req.prompt,
            reference_image=req.reference_image,
            duration=req.duration,
            aspect_ratio=req.aspect_ratio,
            resolution=req.resolution
        )

        upstream_task_id = res["upstream_task_id"]
        provider_id = res["provider_id"]

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("""
        INSERT INTO tasks (id, user_id, type, model, prompt, parameters, status, progress, upstream_task_id, upstream_provider_id, quota_spent)
        VALUES (?, ?, 'video', ?, ?, ?, 'processing', 10, ?, ?, ?)
        """, (
            task_id,
            user_id,
            actual_model,
            req.prompt,
            json.dumps({
                "duration": req.duration,
                "aspect_ratio": req.aspect_ratio,
                "resolution": req.resolution,
                "reference_image": req.reference_image
            }),
            upstream_task_id,
            provider_id,
            cost
        ))
        conn.commit()
        conn.close()

        return {
            "task_id": task_id,
            "status": "processing",
            "progress": 10,
            "quota": get_quota_info(user_id)
        }

    except Exception as e:
        refund_quota(user_id, cost)
        err_msg = e.detail if isinstance(e, HTTPException) else str(e)
        status_code = e.status_code if isinstance(e, HTTPException) else 500
        raise HTTPException(status_code=status_code, detail=f"提交视频生成任务失败: {err_msg}（额度已自动返还）")

@router.get("/tasks/active")
def get_active_tasks(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT * FROM tasks 
    WHERE user_id = ? AND status = 'processing' 
    ORDER BY created_at DESC
    """, (current_user["id"],))
    rows = cursor.fetchall()
    conn.close()

    return [dict(row) for row in rows]

@router.get("/tasks/{task_id}")
def get_task_status(task_id: str, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (task_id, current_user["id"]))
    row = cursor.fetchone()
    conn.close()

    if not row:
        raise HTTPException(status_code=404, detail="任务不存在")

    task = dict(row)
    return {
        "id": task["id"],
        "type": task["type"],
        "model": task["model"],
        "prompt": task["prompt"],
        "status": task["status"],
        "progress": task["progress"],
        "result_url": task["result_url"],
        "error_message": task["error_message"],
        "created_at": task["created_at"]
    }

@router.post("/tasks/{task_id}/cancel")
def cancel_task(task_id: str, current_user: dict = Depends(get_current_user)):
    user_id = current_user["id"]
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="任务不存在")

    task = dict(row)
    if task["status"] in ("completed", "failed", "cancelled"):
        conn.close()
        return {"status": task["status"], "message": "任务已结束"}

    # Atomic update to cancelled to prevent race conditions
    cursor.execute("""
    UPDATE tasks 
    SET status = 'cancelled', error_message = '用户主动中止任务', updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'processing'
    """, (task_id,))
    conn.commit()

    # If row was updated from processing to cancelled, refund quota
    if cursor.rowcount > 0:
        refund_quota(user_id, task["quota_spent"])

    conn.close()
    return {
        "status": "cancelled",
        "message": f"任务已中止，已返还 {task['quota_spent']} 点额度",
        "quota": get_quota_info(user_id)
    }
