import json
import httpx
import uuid
import base64
import re
import asyncio
import logging
from pathlib import Path
from typing import Optional, Dict, Any, List, Literal, get_args
from fastapi import HTTPException
from config import MEDIA_DIR
from database import get_db
from quota import refund_quota

logger = logging.getLogger("suberguo.veo")

ImageModel = str
IMAGE_MODELS = ("gpt-image-2", "grok-imagine-image-2.0", "grok-imagine-image-edit")

VIDEO_KEYWORDS = ("video", "veo", "sora", "kling", "runway", "gen-2", "gen-3", "cogvideo", "animate", "luma", "haiper", "minimax", "pika", "vid")

IMAGE_KEYWORDS = (
    "image", "imagen", "banana", "flux", "dall-e", "dalle", 
    "midjourney", "imagine", "draw", "paint"
)

def is_veo_chat_video(model_name: Optional[str]) -> bool:
    if not model_name:
        return False
    lower = str(model_name).lower()
    return "veo" in lower

def is_video_model(model_name: str) -> bool:
    lower = str(model_name).lower()
    return any(kw in lower for kw in VIDEO_KEYWORDS)

def is_image_model(model_name: str) -> bool:
    if not model_name:
        return False
    lower = str(model_name).lower()
    if is_video_model(lower):
        return False
    return any(kw in lower for kw in IMAGE_KEYWORDS)

def is_admin_only_provider(provider: dict) -> bool:
    if not provider:
        return False
    if provider.get("is_admin_only"):
        return True
    name = str(provider.get("name") or "").lower()
    base_url = str(provider.get("base_url") or "").lower()
    return "gemini2api" in name or "gemini2api" in base_url

def is_model_admin_only(model: str) -> bool:
    """Returns True if the model is exclusively provided by admin-only providers."""
    if not model:
        return False
    m_lower = str(model).strip().lower()
    try:
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM providers WHERE is_active = 1")
        rows = cursor.fetchall()
        conn.close()

        has_admin_provider = False
        has_public_provider = False

        for row in rows:
            p = dict(row)
            try:
                models = json.loads(p.get("supported_models") or "[]")
                models_lower = [str(x).strip().lower() for x in models]
            except Exception:
                continue
            matched = False
            if m_lower in models_lower or "*" in models:
                matched = True
            elif m_lower.startswith("grok") and any(isinstance(s, str) and s.startswith("grok") for s in models_lower):
                matched = True

            if matched:
                if is_admin_only_provider(p):
                    has_admin_provider = True
                else:
                    has_public_provider = True

        if has_admin_provider and not has_public_provider:
            return True
        return False
    except Exception:
        return False

def get_active_image_models(is_admin: bool = False) -> List[str]:
    base_models = ["gpt-image-2", "grok-imagine-image-2.0", "grok-imagine-image-edit"]
    try:
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM providers WHERE is_active = 1")
        rows = cursor.fetchall()
        conn.close()
        models_set = set(base_models)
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
                    if is_image_model(m_str) and not is_video_model(m_str):
                        models_set.add(m_str)
            except Exception:
                continue
        return sorted(list(models_set))
    except Exception:
        return base_models


def image_model_settings(values, valid_models: Optional[List[str]] = None):
    # Existing installations inherit their current global choice until explicitly changed.
    if valid_models is None:
        valid_models = get_active_image_models(is_admin=True)
    legacy = values.get("force_image_model")
    if legacy not in valid_models:
        legacy = "gpt-image-2"
    return {
        key: values[key] if values.get(key) in valid_models else legacy
        for key in ("text_to_image_model", "image_to_image_model")
    }

# Standard dimension presets matching gpt_image_playground
SIZE_PRESETS = {
    "1k": {
        "1:1": "1024x1024",
        "3:2": "1536x1024",
        "2:3": "1024x1536",
        "16:9": "1280x720",
        "9:16": "720x1280",
        "4:3": "1024x768",
        "3:4": "768x1024",
        "21:9": "1280x544",
    },
    "2k": {
        "1:1": "2048x2048",
        "3:2": "2160x1440",
        "2:3": "1440x2160",
        "16:9": "2560x1440",
        "9:16": "1440x2560",
        "4:3": "2048x1536",
        "3:4": "1536x2048",
        "21:9": "2560x1088",
    },
    "4k": {
        "1:1": "2880x2880",
        "3:2": "3456x2304",
        "2:3": "2304x3456",
        "16:9": "3840x2160",
        "9:16": "2160x3840",
        "4:3": "3200x2400",
        "3:4": "2400x3200",
        "21:9": "3840x1600",
    }
}

def sanitize_upstream_error(raw_text: str, status_code: Optional[int] = None) -> str:
    if not raw_text:
        return f"上游接口无响应或返回空内容 (HTTP {status_code or 'Unknown'})"

    # Try parsing as JSON first
    try:
        data = json.loads(raw_text)
        if isinstance(data, dict):
            if "error" in data:
                err = data["error"]
                if isinstance(err, dict) and "message" in err:
                    return str(err["message"])
                return str(err)
            if "detail" in data:
                detail_val = str(data["detail"])
                if "no available accounts" in detail_val.lower():
                    return "上游视频通道暂无可用空闲账号或上游配额耗尽，请稍后重试 (No available accounts)"
                return detail_val
            if "message" in data:
                return str(data["message"])
    except Exception:
        pass

    # Check if raw_text is HTML (e.g. Cloudflare 522/520/502/504 page)
    if "<html" in raw_text.lower() or "<!doctype" in raw_text.lower():
        title_match = re.search(r"<title>(.*?)</title>", raw_text, re.IGNORECASE | re.DOTALL)
        if title_match:
            title = " ".join(title_match.group(1).strip().split())
            return f"上游网络网关异常 ({title})"

        code_match = re.search(r"Error code (\d+)", raw_text, re.IGNORECASE)
        if code_match:
            return f"上游网络网关连接异常 (Cloudflare Error {code_match.group(1)})"

        return f"上游服务暂时连接超时或原站繁忙 (HTTP {status_code or 502})"

    clean_text = raw_text.strip()
    clean_text = re.sub(r'<[^<]+?>', '', clean_text)
    if len(clean_text) > 200:
        clean_text = clean_text[:200] + "..."
    return clean_text

def calculate_openai_size(aspect_ratio: str, resolution: str, size: Optional[str] = None) -> str:
    if size and re.match(r"^\d+x\d+$", size.strip()):
        return size.strip()
    res_key = (resolution or "1k").lower()
    ratio_key = aspect_ratio or "1:1"
    tier_dict = SIZE_PRESETS.get(res_key, SIZE_PRESETS["1k"])
    return tier_dict.get(ratio_key, "1024x1024")

async def get_provider_for_model(model: str) -> Dict[str, Any]:
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT * FROM providers 
    WHERE is_active = 1 
    ORDER BY priority ASC, id ASC
    """)
    rows = cursor.fetchall()
    conn.close()

    m_lower = str(model).strip().lower()
    for row in rows:
        provider = dict(row)
        try:
            supported = json.loads(provider["supported_models"])
            supported_lower = [str(x).strip().lower() for x in supported]
            if model in supported or m_lower in supported_lower or "*" in supported:
                return provider
            # Check prefix match, e.g. grok-imagine-image matches grok-imagine-image-edit
            for s in supported_lower:
                if m_lower not in [m.lower() for m in IMAGE_MODELS] and s.startswith("grok") and m_lower.startswith("grok"):
                    return provider
        except Exception:
            continue

    raise HTTPException(
        status_code=400,
        detail=f"没有配置支持模型 '{model}' 的可用上游供应商，请联系管理员在后台添加。"
    )

def detect_image_mime(data: bytes) -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    elif data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    elif data.startswith(b"RIFF") and len(data) > 12 and data[8:12] == b"WEBP":
        return "image/webp"
    elif data.startswith(b"GIF87a") or data.startswith(b"GIF89a"):
        return "image/gif"
    return "image/jpeg"

def _normalize_image_bytes(data: bytes) -> tuple[bytes, str]:
    mime = detect_image_mime(data)
    try:
        from PIL import Image
        import io
        img = Image.open(io.BytesIO(data))
        w, h = img.size
        # Normalize non-JPEG or oversized (>1536px or >400KB) images to compact RGB JPEG
        # so upstream /images/edits uploads fast and never triggers gateway body timeouts.
        if mime != "image/jpeg" or max(w, h) > 1536 or len(data) > 400 * 1024:
            if max(w, h) > 1536:
                scale = 1536.0 / max(w, h)
                new_w, new_h = max(1, int(w * scale)), max(1, int(h * scale))
                img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)
            if img.mode in ("RGBA", "P", "LA"):
                bg = Image.new("RGB", img.size, (255, 255, 255))
                rgba = img if img.mode == "RGBA" else img.convert("RGBA")
                bg.paste(rgba, mask=rgba.split()[3])
                img = bg
            elif img.mode != "RGB":
                img = img.convert("RGB")
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=90, optimize=True)
            data = buf.getvalue()
            mime = "image/jpeg"
            return data, mime
    except Exception:
        pass
    # Fallback via ffmpeg if Pillow is unavailable and payload is non-JPEG or >400KB
    if mime != "image/jpeg" or len(data) > 400 * 1024:
        try:
            import subprocess
            import tempfile
            with tempfile.TemporaryDirectory() as tmpdir:
                in_path = Path(tmpdir) / "in_img"
                out_path = Path(tmpdir) / "out.jpg"
                in_path.write_bytes(data)
                proc = subprocess.run(
                    [
                        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                        "-i", str(in_path),
                        "-vf", "scale='min(1536,iw)':'min(1536,ih)':force_original_aspect_ratio=decrease",
                        "-frames:v", "1", "-q:v", "3",
                        str(out_path),
                    ],
                    capture_output=True,
                    timeout=15,
                )
                if proc.returncode == 0 and out_path.exists() and out_path.stat().st_size > 0:
                    return out_path.read_bytes(), "image/jpeg"
        except Exception:
            pass
    return data, mime

def prepare_image_data_uri(reference_image: Optional[str]) -> Optional[str]:
    """Convert local media path or URL to data URI or valid URL with verified MIME type."""
    if not reference_image:
        return None
    ref = reference_image.strip()
    if ref.startswith("data:"):
        if "," in ref and (len(ref) > 550 * 1024 or not ref.startswith("data:image/jpeg")):
            try:
                raw_b64 = ref.split(",", 1)[1]
                raw_bytes = base64.b64decode(raw_b64)
                norm_data, mime = _normalize_image_bytes(raw_bytes)
                return f"data:{mime};base64,{base64.b64encode(norm_data).decode('utf-8')}"
            except Exception:
                pass
        return ref

    # Direct local file check
    try:
        p_ref = Path(ref)
        if p_ref.is_file():
            data = p_ref.read_bytes()
            norm_data, mime = _normalize_image_bytes(data)
            b64 = base64.b64encode(norm_data).decode("utf-8")
            return f"data:{mime};base64,{b64}"
    except Exception:
        pass

    # Handle /api/media/... or full URL https://.../api/media/... or /media/...
    filename = None
    if "/api/media/" in ref:
        filename = ref.split("/api/media/")[-1].split("?")[0].split("#")[0]
    elif "/media/" in ref:
        filename = ref.split("/media/")[-1].split("?")[0].split("#")[0]
    elif not ref.startswith("http://") and not ref.startswith("https://"):
        filename = Path(ref).name

    if filename:
        local_file = MEDIA_DIR / Path(filename).name
        if local_file.exists() and local_file.is_file():
            data = local_file.read_bytes()
            norm_data, mime = _normalize_image_bytes(data)
            b64 = base64.b64encode(norm_data).decode("utf-8")
            return f"data:{mime};base64,{b64}"

    # If it is an external URL, fetch and convert to base64 so upstream never fails to access
    if ref.startswith("http://") or ref.startswith("https://"):
        try:
            with httpx.Client(timeout=15.0) as client:
                resp = client.get(ref)
                if resp.status_code == 200:
                    data = resp.content
                    norm_data, mime = _normalize_image_bytes(data)
                    b64 = base64.b64encode(norm_data).decode("utf-8")
                    return f"data:{mime};base64,{b64}"
        except Exception:
            pass

    return ref

async def download_and_save_media(url: str, filename: str, auth_header: Optional[str] = None) -> str:
    """Download external media and save locally with correct extension to prevent hotlinking/expiration issues."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "*/*"
    }
    if auth_header:
        headers["Authorization"] = auth_header

    async with httpx.AsyncClient(timeout=120.0, follow_redirects=True) as client:
        resp = await client.get(url, headers=headers)
        if resp.status_code in (200, 206):
            data = resp.content
            base_stem = Path(filename).stem
            original_ext = Path(filename).suffix.lstrip(".")
            if original_ext == "mp4" or "video/mp4" in resp.headers.get("content-type", "") or (len(data) > 8 and data[4:8] == b"ftyp"):
                real_ext = "mp4"
            else:
                mime = detect_image_mime(data)
                real_ext = "jpg" if mime == "image/jpeg" else ("webp" if mime == "image/webp" else "png")

            actual_filename = f"{base_stem}.{real_ext}"
            target_path = MEDIA_DIR / actual_filename
            target_path.write_bytes(data)
            return f"/api/media/{actual_filename}"
        else:
            raise Exception(f"Failed to download media: HTTP {resp.status_code}")

def save_base64_media(b64_str: str, filename: str) -> str:
    if "," in b64_str:
        b64_str = b64_str.split(",", 1)[1]
    data = base64.b64decode(b64_str)
    base_stem = Path(filename).stem
    mime = detect_image_mime(data)
    real_ext = "jpg" if mime == "image/jpeg" else ("webp" if mime == "image/webp" else "png")
    actual_filename = f"{base_stem}.{real_ext}"
    target_path = MEDIA_DIR / actual_filename
    target_path.write_bytes(data)
    return f"/api/media/{actual_filename}"

async def _execute_muse_image_task(provider, model, prompt, aspect_ratio, resolution,
                                   size, image_data_uri, task_id):
    """Short idempotent submit + short polls; no long request through the CDN."""
    base_url = provider["base_url"].rstrip("/")
    key = provider["api_key"]
    auth_val = key if key.startswith("Bearer ") else f"Bearer {key}"
    headers = {"Authorization": auth_val, "Idempotency-Key": task_id or uuid.uuid4().hex}
    payload = {"model": model, "prompt": prompt, "reference_image": image_data_uri,
               "aspect_ratio": aspect_ratio,
               "size": calculate_openai_size(aspect_ratio, resolution, size),
               "response_format": "url", "timeout": 600}
    endpoint = f"{base_url}/images/tasks"
    deadline = asyncio.get_running_loop().time() + 840
    async with httpx.AsyncClient(timeout=30.0) as client:
        # Transport retries reuse the idempotency key; never recreate on poll error.
        for attempt in range(2):
            try:
                resp = await client.post(endpoint, json=payload, headers=headers)
                break
            except httpx.TransportError:
                if attempt: raise HTTPException(504, "MUSE 任务提交未确认，请在任务列表检查，勿重复提交")
                await asyncio.sleep(1)
        if resp.status_code not in (200, 201, 202):
            raise HTTPException(502, f"MUSE 任务提交失败 HTTP {resp.status_code}: " + sanitize_upstream_error(resp.text, resp.status_code))
        submitted = resp.json()
        upstream_id = submitted.get("id") or submitted.get("task_id")
        if not upstream_id or not re.fullmatch(r"[A-Za-z0-9_-]+", str(upstream_id)):
            raise HTTPException(502, "MUSE 未返回有效任务 ID")
        db = get_db()
        db.execute("UPDATE tasks SET upstream_task_id=?, upstream_provider_id=? WHERE id=? AND status='processing'",
                   (upstream_id, provider["id"], task_id))
        db.commit(); db.close()
        failures = 0
        while asyncio.get_running_loop().time() < deadline:
            db = get_db(); row = db.execute("SELECT status FROM tasks WHERE id=?", (task_id,)).fetchone(); db.close()
            if row and row["status"] != "processing":
                raise HTTPException(409, "本地任务已结束，停止等待上游")
            await asyncio.sleep(3)
            try:
                resp = await client.get(f"{endpoint}/{upstream_id}", headers={"Authorization": auth_val})
                if resp.status_code in (401, 403, 404, 410):
                    raise HTTPException(502, f"MUSE 任务查询失败 HTTP {resp.status_code}")
                resp.raise_for_status()
                state = resp.json()
            except (httpx.HTTPError, ValueError):
                failures += 1
                if failures >= 10: raise HTTPException(504, "MUSE 任务查询连续失败，任务 ID 已保留，未重复生成")
                continue
            failures = 0
            status = state.get("status")
            if status in ("failed", "cancelled", "expired"):
                raise HTTPException(502, "MUSE 生成失败: " + str(state.get("error") or status))
            if status in ("completed", "succeeded"):
                url = state.get("url") or (state.get("result") or {}).get("url")
                if not url: raise HTTPException(502, "MUSE 已结束但没有图片地址")
                if url.startswith("/"): url = base_url.removesuffix("/v1") + url
                local = await download_and_save_media(url, f"{task_id}.png", auth_header=auth_val)
                if not local: raise HTTPException(502, "MUSE 图片保存失败")
                return {"result_url": local, "provider_id": provider["id"], "actual_model": model}
            progress = min(95, max(20, int(state.get("progress") or 20)))
            db=get_db(); db.execute("UPDATE tasks SET progress=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='processing'", (progress, task_id)); db.commit(); db.close()
    raise HTTPException(504, "MUSE 任务超过 14 分钟，已停止等待；未重复提交")


async def _execute_provider_image_call(
    provider: Dict[str, Any],
    model: str,
    prompt: str,
    aspect_ratio: str = "1:1",
    resolution: str = "1k",
    size: Optional[str] = None,
    image_data_uri: Optional[str] = None,
    task_id: str = ""
) -> Dict[str, Any]:
    if "muse" in model.lower():
        return await _execute_muse_image_task(provider, model, prompt, aspect_ratio,
                                              resolution, size, image_data_uri, task_id)
    base_url = provider["base_url"].rstrip("/")
    api_key = provider["api_key"]
    is_grok = "grok" in model.lower()

    auth_val = f"Bearer {api_key}" if not api_key.startswith("Bearer ") else api_key
    headers = {
        "Authorization": auth_val,
        "Content-Type": "application/json"
    }

    has_ref = bool(image_data_uri)
    is_multipart = False
    form_data = None
    form_files = None
    computed_size = calculate_openai_size(aspect_ratio, resolution, size)

    if has_ref:
        endpoint = f"{base_url}/images/edits"
        if is_grok:
            grok_prompt = (prompt or "").strip()
            if grok_prompt.startswith("Create a premium ") and " photograph by editing the supplied photograph." in grok_prompt:
                grok_prompt = grok_prompt.replace("Create a premium ", "Edit this uploaded product image into a premium ", 1).replace(
                    " photograph by editing the supplied photograph.", " ecommerce scene.", 1
                )
            elif grok_prompt.lower().startswith(("create a ", "create an ", "create ", "generate a ", "generate an ", "generate ")):
                grok_prompt = f"Edit this uploaded reference image: {grok_prompt}"
            # Grok image-to-image expects grok-imagine-image-edit model
            payload = {
                "model": "grok-imagine-image-edit",
                "prompt": grok_prompt,
                "aspect_ratio": aspect_ratio,
                "image": {"url": image_data_uri},
                "n": 1,
                "response_format": "url"
            }
        else:
            # Standard OpenAI /images/edits uses multipart/form-data
            is_multipart = True
            raw_b64 = image_data_uri.split(",", 1)[1] if "," in image_data_uri else image_data_uri
            mime = "image/jpeg"
            if image_data_uri.startswith("data:") and ";" in image_data_uri:
                mime = image_data_uri.split(";")[0].replace("data:", "").strip()
            img_bytes = base64.b64decode(raw_b64)
            ext = "jpg" if "jpeg" in mime.lower() else ("png" if "png" in mime.lower() else "webp")

            form_files = {
                "image": (f"reference.{ext}", img_bytes, mime)
            }
            form_data = {
                "model": model,
                "prompt": prompt,
                "size": computed_size,
                "n": "1",
                "response_format": "b64_json"
            }
            # Fallback JSON payload if gateway only accepts JSON
            payload = {
                "model": model,
                "prompt": prompt,
                "size": computed_size,
                "n": 1,
                "image": {"url": image_data_uri},
                "images": [{"image_url": image_data_uri}],
                "response_format": "b64_json"
            }
    else:
        endpoint = f"{base_url}/images/generations"
        if is_grok:
            payload = {
                "model": model,
                "prompt": prompt,
                "aspect_ratio": aspect_ratio,
                "n": 1,
                "response_format": "url"
            }
        else:
            payload = {
                "model": model,
                "prompt": prompt,
                "size": computed_size,
                "aspect_ratio": aspect_ratio,
                "n": 1,
                "response_format": "b64_json"
            }

    # Editing also uploads a reference and initializes the page-matched signer.
    # Keep the existing fast text-to-image budget and a bounded edit budget.
    timeout_secs = (120.0 if has_ref else 45.0) if is_grok else 120.0
    max_attempts = 3 if has_ref else 2

    async with httpx.AsyncClient(timeout=timeout_secs) as client:
        resp = None
        last_exc: Optional[Exception] = None
        for attempt in range(1, max_attempts + 1):
            try:
                if is_multipart:
                    auth_headers = {"Authorization": auth_val}
                    resp = await client.post(endpoint, data=form_data, files=form_files, headers=auth_headers)
                    # Fallback to JSON if upstream returned 415 or 422
                    if resp.status_code in (415, 422):
                        fallback_resp = await client.post(endpoint, json=payload, headers=headers)
                        if fallback_resp.status_code == 200:
                            resp = fallback_resp
                else:
                    resp = await client.post(endpoint, json=payload, headers=headers)
                last_exc = None
            except httpx.TimeoutException as e:
                last_exc = e
                if attempt < max_attempts:
                    await asyncio.sleep(1.5 * attempt)
                    continue
                raise HTTPException(
                    status_code=504,
                    detail=f"上游供应商[{provider.get('name')}]响应超时(已超过 {int(timeout_secs)} 秒)"
                )
            except Exception as e:
                last_exc = e
                if attempt < max_attempts:
                    await asyncio.sleep(1.5 * attempt)
                    continue
                err_msg = str(e) or type(e).__name__
                raise HTTPException(status_code=502, detail=f"连接上游供应商[{provider.get('name')}]失败: {err_msg}")

            if resp is not None and resp.status_code in (429, 500, 502, 503, 504) and attempt < max_attempts:
                await asyncio.sleep(1.5 * attempt)
                continue
            break

        if resp is None or resp.status_code != 200:
            status_code = resp.status_code if resp is not None else 502
            raw_text = resp.text if resp is not None else str(last_exc or "")
            err_text = sanitize_upstream_error(raw_text, status_code)
            raise HTTPException(status_code=502, detail=f"上游生成图片失败: {err_text}")

        try:
            res_data = resp.json()
        except Exception:
            err_text = sanitize_upstream_error(resp.text, resp.status_code)
            raise HTTPException(status_code=502, detail=f"上游返回非JSON格式数据: {err_text}")

        # Parse response
        img_url = None
        img_b64 = None

        if "data" in res_data and len(res_data["data"]) > 0:
            first = res_data["data"][0]
            img_url = first.get("url")
            img_b64 = first.get("b64_json")
        elif "images" in res_data and len(res_data["images"]) > 0:
            first = res_data["images"][0]
            img_url = first.get("url")
            img_b64 = first.get("b64_json")
        elif "url" in res_data:
            img_url = res_data["url"]

        if not img_url and not img_b64:
            raise HTTPException(status_code=502, detail=f"上游未返回有效图片: {res_data}")

        local_filename = f"{task_id}.png" if task_id else f"{uuid.uuid4().hex[:12]}.png"
        try:
            if img_b64:
                local_url = save_base64_media(img_b64, local_filename)
            else:
                # If relative URL returned by grok2api (e.g. /images/xxx.jpg), prefix with base_url
                if img_url.startswith("/"):
                    origin = base_url.replace("/v1", "")
                    img_url = f"{origin}{img_url}"
                local_url = await download_and_save_media(img_url, local_filename, auth_header=auth_val)
        except Exception as e:
            # Fallback to direct URL if download fails
            local_url = img_url or ""

        return {
            "result_url": local_url,
            "provider_id": provider["id"],
            "actual_model": model
        }

async def generate_image_upstream(
    task_id: str,
    model: str,
    prompt: str,
    aspect_ratio: str = "1:1",
    resolution: str = "1k",
    size: Optional[str] = None,
    reference_image: Optional[str] = None
) -> Dict[str, Any]:
    image_data_uri = prepare_image_data_uri(reference_image) if reference_image else None
    if image_data_uri and model == "grok-imagine-image-2.0":
        model = "grok-imagine-image-edit"
    provider = await get_provider_for_model(model)
    # Respect the resolved user choice/default; never silently switch models on error.
    # The caller retains the existing failure/refund handling.
    return await _execute_provider_image_call(
        provider=provider, model=model, prompt=prompt, aspect_ratio=aspect_ratio,
        resolution=resolution, size=size, image_data_uri=image_data_uri, task_id=task_id,
    )


async def create_video_upstream(
    task_id: str,
    model: str,
    prompt: str,
    reference_image: Optional[str] = None,
    duration: int = 6,
    aspect_ratio: str = "16:9",
    resolution: str = "720p"
) -> Dict[str, Any]:
    provider = await get_provider_for_model(model)
    base_url = provider["base_url"].rstrip("/")
    api_key = provider["api_key"]

    auth_val = f"Bearer {api_key}" if not api_key.startswith("Bearer ") else api_key
    headers = {
        "Authorization": auth_val,
        "Content-Type": "application/json"
    }

    payload: Dict[str, Any] = {
        "model": model,
        "prompt": prompt,
        "duration": duration,
        "aspect_ratio": aspect_ratio,
        "resolution": resolution
    }

    image_data_uri = prepare_image_data_uri(reference_image) if reference_image else None
    final_prompt = prompt.strip()
    if image_data_uri:
        payload["image"] = {"url": image_data_uri}
        payload["image_url"] = image_data_uri
        if final_prompt.startswith("Make one premium six-second product-commercial shot from the exact input frame."):
            final_prompt = final_prompt.replace(
                "Make one premium six-second product-commercial shot from the exact input frame.",
                "Animate the exact uploaded input reference frame into one premium six-second product-commercial shot.",
                1,
            )
        elif final_prompt.startswith(("Make one ", "Create a ", "Generate a ")) or not any(
            k in final_prompt[:140].lower()
            for k in ("animate", "input frame", "reference frame", "reference image", "参考图", "输入图像", "exact input")
        ):
            final_prompt = f"Animate the exact uploaded input reference frame. {final_prompt}"
    payload["prompt"] = final_prompt

    endpoint = f"{base_url}/videos/generations"
    max_attempts = 3
    last_status = 502
    last_detail = "连接视频上游供应商失败"

    for attempt in range(1, max_attempts + 1):
        try:
            async with httpx.AsyncClient(timeout=75.0) as client:
                resp = await client.post(endpoint, json=payload, headers=headers)
        except httpx.TimeoutException:
            last_status = 504
            last_detail = "连接视频上游供应商响应超时(已超过 75 秒)"
            logger.warning(f"[Video Gen] Task {task_id} attempt {attempt}/{max_attempts} timed out")
            if attempt < max_attempts:
                await asyncio.sleep(2.0 * attempt)
                continue
            raise HTTPException(status_code=last_status, detail=last_detail)
        except Exception as e:
            last_status = 502
            last_detail = f"连接视频上游供应商失败: {str(e)}"
            logger.warning(f"[Video Gen] Task {task_id} attempt {attempt}/{max_attempts} error: {e}")
            if attempt < max_attempts:
                await asyncio.sleep(2.0 * attempt)
                continue
            raise HTTPException(status_code=last_status, detail=last_detail)

        if resp.status_code != 200:
            err_text = sanitize_upstream_error(resp.text, resp.status_code)
            last_status = 502
            last_detail = f"上游创建视频任务失败: {err_text}"
            logger.warning(
                f"[Video Gen] Task {task_id} attempt {attempt}/{max_attempts} HTTP {resp.status_code}: {resp.text[:300]}"
            )
            if resp.status_code in (429, 500, 502, 503, 504) and attempt < max_attempts:
                await asyncio.sleep(2.5 * attempt)
                continue
            raise HTTPException(status_code=last_status, detail=last_detail)

        res_json = resp.json()
        upstream_task_id = res_json.get("id") or res_json.get("request_id")
        if not upstream_task_id:
            last_status = 502
            last_detail = f"上游未返回有效的任务ID: {res_json}"
            if attempt < max_attempts:
                await asyncio.sleep(2.0 * attempt)
                continue
            raise HTTPException(status_code=last_status, detail=last_detail)

        return {
            "upstream_task_id": str(upstream_task_id),
            "provider_id": provider["id"]
        }

    raise HTTPException(status_code=last_status, detail=last_detail)



async def run_veo_video_task(
    task_id: str,
    user_id: int,
    model: str,
    prompt: str,
    reference_image: Optional[str] = None,
    duration: int = 8,
    aspect_ratio: str = "16:9",
    resolution: str = "720p",
    cost: int = 20,
    provider: Optional[Dict[str, Any]] = None
):
    """
    Background worker for Veo video generation via OpenAI chat/completions compatible gateway.
    Handles progress ticks, upstream timeouts, media downloading, poster generation,
    database updates, quota refunds on failure, and cancellation checks.
    """
    logger.info(f"[Veo Task {task_id}] Started for user {user_id}, model={model}, duration={duration}, resolution={resolution}")
    stop_event = asyncio.Event()

    async def _progress_ticker():
        curr = 15
        while not stop_event.is_set():
            await asyncio.sleep(4)
            if stop_event.is_set():
                break
            try:
                conn = get_db()
                c = conn.cursor()
                c.execute("SELECT status FROM tasks WHERE id = ?", (task_id,))
                row = c.fetchone()
                if row and row["status"] in ("cancelled", "failed", "completed"):
                    conn.close()
                    stop_event.set()
                    return
                if curr < 85:
                    curr += 5
                    c.execute("UPDATE tasks SET progress = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'processing'", (curr, task_id))
                    conn.commit()
                conn.close()
            except Exception:
                pass

    ticker_task = asyncio.create_task(_progress_ticker())

    try:
        if not provider:
            provider = await get_provider_for_model(model)
        base_url = provider["base_url"].rstrip("/")
        api_key = provider["api_key"]
        auth_val = f"Bearer {api_key}" if not api_key.startswith("Bearer ") else api_key
        headers = {
            "Authorization": auth_val,
            "Content-Type": "application/json"
        }

        # Check if cancelled before starting
        conn = get_db()
        c = conn.cursor()
        c.execute("SELECT status FROM tasks WHERE id = ?", (task_id,))
        check_row = c.fetchone()
        conn.close()
        if check_row and check_row["status"] == "cancelled":
            stop_event.set()
            ticker_task.cancel()
            return

        # Prepare messages
        ratio_note = f"in {aspect_ratio} aspect ratio" if aspect_ratio else ""
        res_note = f"{resolution} quality" if resolution else ""
        dur_note = f"{duration} seconds duration" if duration else ""
        specs = ", ".join(filter(None, [ratio_note, res_note, dur_note]))

        image_data_uri = prepare_image_data_uri(reference_image) if reference_image else None
        if image_data_uri:
            text_prompt = prompt
            if not any(k in prompt.lower() for k in ("animate", "reference", "video", "视频", "动画", "动起来")):
                text_prompt = f"Animate this reference image into a video: {prompt}"
            if specs:
                text_prompt = f"{text_prompt} ({specs})"
            messages = [
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image_url",
                            "image_url": {"url": image_data_uri}
                        },
                        {
                            "type": "text",
                            "text": text_prompt
                        }
                    ]
                }
            ]
        else:
            text_prompt = prompt
            if specs and specs not in prompt:
                text_prompt = f"{text_prompt} ({specs})"
            messages = [
                {
                    "role": "user",
                    "content": text_prompt
                }
            ]

        payload = {
            "model": model,
            "messages": messages,
            "stream": False
        }

        endpoint = f"{base_url}/chat/completions"
        async with httpx.AsyncClient(timeout=180.0) as client:
            try:
                resp = await client.post(endpoint, json=payload, headers=headers)
            except httpx.TimeoutException:
                raise Exception("连接视频上游响应超时(已超过 180 秒)")
            except Exception as e:
                raise Exception(f"连接视频上游供应商失败: {str(e)}")

        if resp.status_code != 200:
            err_text = sanitize_upstream_error(resp.text, resp.status_code)
            raise Exception(f"上游生成视频失败: {err_text}")

        res_json = resp.json()
        choices = res_json.get("choices") or []
        if not choices:
            raise Exception(f"上游未返回视频数据: {res_json}")

        msg = choices[0].get("message", {})
        content = msg.get("content") or ""
        reasoning = msg.get("reasoning_content") or ""
        combined_text = f"{content}\n{reasoning}"
        url_match = re.search(r'https?://[^\s"\'<>\)\]]+\.mp4[^\s"\'<>\)\]]*', combined_text)
        if not url_match:
            url_match = re.search(r'https?://[^\s"\'<>\)\]]+', combined_text)
            if not url_match:
                raise Exception(f"上游返回的内容中未解析到视频链接: {combined_text[:200] if combined_text.strip() else '上游返回内容为空'}")

        raw_video_url = url_match.group(0).rstrip(".)'\"")
        logger.info(f"[Veo Task {task_id}] Extracted raw video URL: {raw_video_url}")

        local_filename = f"{task_id}.mp4"
        local_url = await download_and_save_media(raw_video_url, local_filename, auth_header=auth_val)

        # Post-process: if user requested a duration < 8 (e.g. 5s or 6s), optionally trim to requested length
        try:
            mp4_path = MEDIA_DIR / f"{task_id}.mp4"
            jpg_path = MEDIA_DIR / f"{task_id}.jpg"
            if mp4_path.exists():
                if duration in (5, 6):
                    try:
                        trimmed_path = MEDIA_DIR / f"{task_id}_trimmed.mp4"
                        trim_proc = await asyncio.create_subprocess_exec(
                            "ffmpeg", "-y", "-i", str(mp4_path), "-t", str(duration),
                            "-c", "copy", str(trimmed_path),
                            stdout=asyncio.subprocess.DEVNULL,
                            stderr=asyncio.subprocess.DEVNULL
                        )
                        await trim_proc.wait()
                        if trimmed_path.exists() and trimmed_path.stat().st_size > 1000:
                            trimmed_path.replace(mp4_path)
                    except Exception as te:
                        logger.warning(f"Could not trim video to {duration}s: {te}")

                # Generate video poster
                proc = await asyncio.create_subprocess_exec(
                    "ffmpeg", "-y", "-ss", "00:00:00.500", "-i", str(mp4_path),
                    "-vframes", "1", "-q:v", "2", str(jpg_path),
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL
                )
                await proc.wait()
        except Exception as pe:
            logger.warning(f"Could not generate video poster for {task_id}: {pe}")

        # Check if cancelled before final commit
        conn = get_db()
        c = conn.cursor()
        c.execute("SELECT status FROM tasks WHERE id = ?", (task_id,))
        final_row = c.fetchone()
        if final_row and final_row["status"] == "cancelled":
            conn.close()
            return

        c.execute("""
        UPDATE tasks 
        SET status = 'completed', progress = 100, result_url = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """, (local_url, task_id))
        conn.commit()
        conn.close()
        logger.info(f"[Veo Task {task_id}] Successfully completed! Result: {local_url}")

    except Exception as e:
        logger.error(f"[Veo Task {task_id}] Error: {e}", exc_info=True)
        err_msg = str(e)
        try:
            conn = get_db()
            c = conn.cursor()
            c.execute("SELECT status, quota_spent FROM tasks WHERE id = ?", (task_id,))
            row = c.fetchone()
            if row and row["status"] != "cancelled":
                c.execute("""
                UPDATE tasks 
                SET status = 'failed', error_message = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """, (err_msg, task_id))
                conn.commit()
                refund_quota(user_id, row["quota_spent"] or cost)
                logger.info(f"[Veo Task {task_id}] Refunded quota for user {user_id}")
            conn.close()
        except Exception as qe:
            logger.error(f"[Veo Task {task_id}] Error in failure handler: {qe}")

    finally:
        stop_event.set()
        ticker_task.cancel()


async def poll_video_upstream(provider_id: int, upstream_task_id: str) -> Dict[str, Any]:
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers WHERE id = ?", (provider_id,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        return {"status": "failed", "progress": 0, "error": "供应商已被删除"}

    provider = dict(row)
    base_url = provider["base_url"].rstrip("/")
    api_key = provider["api_key"]

    auth_val = f"Bearer {api_key}" if not api_key.startswith("Bearer ") else api_key
    headers = {
        "Authorization": auth_val
    }

    endpoint = f"{base_url}/videos/{upstream_task_id}"
    pending = {"status": "processing", "progress": 20, "provider_api_key": api_key, "base_url": base_url}
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.get(endpoint, headers=headers)
            if resp.status_code in (400, 401, 403, 404, 410, 422):
                return {**pending, "status": "failed", "progress": 0,
                        "error": f"上游视频任务不可用 (HTTP {resp.status_code}): "
                                 + sanitize_upstream_error(resp.text, resp.status_code)}
            if resp.status_code != 200:
                return pending
            data = resp.json()
        except (httpx.HTTPError, ValueError):
            return pending

    if not isinstance(data, dict):
        return pending

    # Normalize grok2api video response
    status = str(data.get("status") or "processing").lower()
    try:
        progress = max(0, min(99, int(data.get("progress") or 0)))
    except (ValueError, TypeError, OverflowError):
        progress = 0
    video_url = data.get("url")
    if not video_url and isinstance(data.get("video"), dict):
        video_url = data["video"].get("url")
    if not isinstance(video_url, str):
        video_url = None

    if video_url and video_url.startswith("/"):
        origin = base_url.replace("/v1", "")
        video_url = f"{origin}{video_url}"

    # Map status to standard
    if status in ("done", "completed", "success"):
        if not video_url:
            return {**pending, "status": "failed", "progress": 0,
                    "error": "上游标记视频完成，但未返回视频地址"}
        return {
            "status": "completed",
            "progress": 100,
            "url": video_url,
            "error": None,
            "provider_api_key": api_key,
            "base_url": base_url
        }
    elif status in ("failed", "error", "cancelled", "canceled", "expired"):
        return {
            "status": "failed",
            "progress": progress,
            "url": None,
            "error": data.get("error", {}).get("message") if isinstance(data.get("error"), dict) else str(data.get("error") or "视频生成失败"),
            "provider_api_key": api_key,
            "base_url": base_url
        }
    else:
        return {
            "status": "processing",
            "progress": progress or 25,
            "url": None,
            "error": None,
            "provider_api_key": api_key,
            "base_url": base_url
        }
