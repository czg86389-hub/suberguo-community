import json
import uuid
import httpx
from pathlib import Path
from datetime import datetime
from typing import Optional, List
from fastapi import APIRouter, HTTPException, Depends, status, Query, UploadFile, File
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from database import get_db
from auth import get_current_user, get_optional_user
from quota import check_and_deduct_quota, refund_quota
from config import ATTACHMENTS_DIR, MAX_ATTACHMENT_SIZE
from document_parser import parse_document
from provider_router import is_admin_only_provider, is_video_model, is_image_model

router = APIRouter(prefix="/api/chat", tags=["chat"])

# ==================== System Role Prompts ====================
SYSTEM_ROLE_PROMPTS = {
    "director": """你是由 Suberguo AI 打造的专属「视觉创作导演与提示词架构师」。
你的核心任务是：帮助用户将粗糙的想法、中文描述或商业产品构想，提炼并润色为世界顶级的图像与视频生成提示词（深度适配 FLUX、Midjourney、Grok Image 2.0、GPT-Image-2 及 Wan 2.1 视频模型）。

你的回答格式规范要求：
1. 【构思解析】：用简明语言解析画面的焦点、光影风格与构图法则；
2. 【专业生图提示词 (英文)】：给出一段高质量、细节饱满且可直接复制的纯英文 Prompt（包含主体、镜头视角、材质光效、色彩氛围、渲染质量词）；
3. 【中文对照与参考】：对应的中文翻译与画面要点；
4. 【动态运镜提示 (视频专用)】：若作为视频生成，提供镜头推拉摇移（Camera Movement）描述。

始终保持专业、高级、审美卓越的专业视觉导演水准！""",

    "ecommerce": """你是由 Suberguo AI 打造的专属「跨境电商爆款文案与视觉营销大师」。
你精通 Amazon、Shopify、TikTok Shop、AliExpress 爆款逻辑与消费者心理学。
你的核心任务是：
1. 撰写高转化率的产品英文/中文 Listing 标题与五点描述 (Bullet Points)；
2. 挖掘消费者核心痛点，撰写极具说服力的营销卖点文案；
3. 输出高水准的电商白底图、场景生活图、A+ 详情页的商业摄影提示词（Prompt）；
4. 语言地道、用词专业、格式整齐，能够直接用于跨境电商运营上架。""",

    "general": """你是由 Suberguo AI 驱动的全能全场景人工智能创作助手。
你拥有博学而深邃的知识储备，回答逻辑缜密、层次分明、文笔优雅。
你擅长解答日常复杂疑问、多语言互译、文案创作构思、编程技术解析与商业分析，随时以最真诚、高效的态度协同用户完成创作。"""
}

# ==================== Models ====================
class CreateConversationRequest(BaseModel):
    title: Optional[str] = "新建对话"
    system_role: Optional[str] = "director"
    model: Optional[str] = None

class RenameConversationRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=100)

class UpdateConversationModelRequest(BaseModel):
    model: str = Field(..., min_length=1)

class ChatStreamRequest(BaseModel):
    conversation_id: str
    message: str = Field(..., min_length=1)
    model: Optional[str] = None
    system_role: Optional[str] = None
    attachments: Optional[List[dict]] = None

NON_CHAT_KEYWORDS = (
    "image", "imagen", "dall", "banana", "flux", "draw", "paint", "midjourney",
    "video", "veo", "sora", "kling", "runway", "luma", "animate", "stt", "voice"
)

KNOWN_CHAT_META = {
    "grok-chat-fast": {
        "name": "Grok 快速响应",
        "badge": "推荐·极速",
        "description": "极速流式打字，出众的创意发散与提示词构思"
    },
    "grok-4.5-high": {
        "name": "Grok 4.5 深度思考",
        "badge": "最新·高阶",
        "description": "高阶思考与深度推理，全场景创作与提示词架构"
    },
    "grok-4.5": {
        "name": "Grok 4.5 进阶版",
        "badge": "进阶·通用",
        "description": "均衡全面的语言交互与综合创作能力"
    },
    "grok-4.20-multi-agent-0309-high": {
        "name": "Grok 4.20 多智能体 (高)",
        "badge": "多智能体·高",
        "description": "多智能体协同推理，复杂任务深度分析"
    },
    "grok-4.20-multi-agent-0309-medium": {
        "name": "Grok 4.20 多智能体",
        "badge": "多智能体",
        "description": "多智能体协同分析与创作策划"
    },
    "grok-4.20-0309-reasoning": {
        "name": "Grok 4.20 深度推理",
        "badge": "最新·推理",
        "description": "最新一代推理大模型，超强逻辑链路与复杂文案策划"
    },
    "grok-4.20-0309-non-reasoning": {
        "name": "Grok 4.20 高速模型",
        "badge": "最新·高速",
        "description": "最新版高速通用对话与文案构思"
    },
    "grok-4.3": {
        "name": "Grok 4.3 经典版",
        "badge": "经典·稳定",
        "description": "经典稳定的大语言模型，创意生成与文案润色"
    },
    "grok-4.7": {
        "name": "Grok 4.7",
        "badge": "最新模型",
        "description": "最新一代深度推理大模型，逻辑缜密，全场景创作大师"
    },
    "grok-4.6": {
        "name": "Grok 4.6",
        "badge": "深度·思考",
        "description": "全面思考与逻辑分析，适用于多领域构思"
    },
    "grok-composer-2.5-fast": {
        "name": "Grok Composer 2.5",
        "badge": "代码·排版",
        "description": "专精代码、结构化格式与快速排版撰写"
    },
    "gpt-5-6": {
        "name": "GPT-5.6 超强智脑",
        "badge": "旗舰·智脑",
        "description": "超强逻辑推理与跨境电商高转化文案策划"
    },
    "gpt-5-5": {
        "name": "GPT-5.5 全能旗舰",
        "badge": "全能·旗舰",
        "description": "高水准的全场景创作与多语言互译大师"
    },
    "gpt-5-4-t-mini": {
        "name": "GPT 深度智脑",
        "badge": "深度·逻辑",
        "description": "强大的逻辑推理与多语言跨境电商文案生成"
    },
    "gpt-5-3-mini": {
        "name": "GPT-5.3 快速响应",
        "badge": "轻量·极速",
        "description": "轻量极速打字，日常灵感启发与对话交互"
    },
    "auto": {
        "name": "GPT 智能自适应",
        "badge": "智能·自适应",
        "description": "根据对话复杂度与场景自动调度最佳匹配模型"
    },
    "research": {
        "name": "GPT 深度研究",
        "badge": "深度·研究",
        "description": "专精深度调研、市场痛点剖析与长文报告"
    }
}

# ==================== Endpoints ====================

@router.post("/attachments/upload")
async def upload_chat_attachment(file: UploadFile = File(...), current_user: dict = Depends(get_current_user)):
    """Upload and parse document attachment for AI Chat (Max 3MB)"""
    if not file.filename:
        raise HTTPException(status_code=400, detail="未选择有效文件")

    ext = Path(file.filename).suffix.lower().lstrip(".")
    allowed_exts = {
        "pdf", "docx", "doc", "rtf",
        "xlsx", "xls", "csv", "tsv",
        "html", "htm", "xhtml", "xml",
        "txt", "text", "md", "markdown", "json", "yaml", "yml", "log",
        "jpg", "jpeg", "png", "webp", "bmp", "gif"
    }
    if ext not in allowed_exts:
        raise HTTPException(
            status_code=400, 
            detail=f"暂不支持该文件格式: .{ext}。系统支持 HTML 网页、PDF、Word、Excel、CSV、TXT、Markdown 等常用文档（单文件 ≤ 3MB）。"
        )

    content = await file.read()
    file_size = len(content)

    # 3MB limit as specified
    if file_size > MAX_ATTACHMENT_SIZE:
        max_mb = MAX_ATTACHMENT_SIZE // (1024 * 1024)
        raise HTTPException(status_code=400, detail=f"文件体积超过限制（当前最大限制 {max_mb}MB），请上传较小的文档。")

    attachment_id = f"att_{uuid.uuid4().hex[:12]}"
    safe_filename = f"{attachment_id}_{Path(file.filename).name}"
    target_path = ATTACHMENTS_DIR / safe_filename
    target_path.write_bytes(content)

    # Parse content
    parsed_res = parse_document(target_path, file.filename)

    return {
        "id": attachment_id,
        "original_name": file.filename,
        "stored_filename": safe_filename,
        "file_size": file_size,
        "file_type": ext,
        "char_count": parsed_res.get("char_count", 0),
        "summary": parsed_res.get("summary", ""),
        "parsed_text": parsed_res.get("text", ""),
        "truncated": parsed_res.get("truncated", False)
    }


def get_active_chat_models_list(is_admin: bool = False, include_hidden: bool = False) -> List[dict]:
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers WHERE is_active = 1 ORDER BY priority ASC")
    providers = cursor.fetchall()

    hidden_chat_models = set()
    cursor.execute("SELECT value FROM system_settings WHERE key = 'hidden_chat_models'")
    h_row = cursor.fetchone()
    if h_row and h_row["value"]:
        try:
            arr = json.loads(h_row["value"])
            if isinstance(arr, list):
                hidden_chat_models = set(str(x).strip() for x in arr if str(x).strip())
        except Exception:
            hidden_chat_models = set(x.strip() for x in str(h_row["value"]).split(",") if x.strip())
    conn.close()

    chat_models_map = {}
    has_grok_provider = False

    for row in providers:
        p = dict(row)
        p_is_admin_only = is_admin_only_provider(p)
        if not is_admin and p_is_admin_only:
            continue

        p_name = p.get("name") or "AI Provider"
        p_name_low = p_name.lower()
        if "grok" in p_name_low or "grok" in str(p.get("base_url", "")).lower():
            has_grok_provider = True

        try:
            supported = json.loads(p.get("supported_models") or "[]")
        except Exception:
            supported = []

        for m in supported:
            m_str = str(m).strip()
            if not m_str or m_str == "*":
                continue
            if is_video_model(m_str) or is_image_model(m_str):
                continue
            if not (is_admin and include_hidden) and m_str in hidden_chat_models:
                continue

            if m_str not in chat_models_map:
                meta = KNOWN_CHAT_META.get(m_str, {})
                chat_models_map[m_str] = {
                    "id": m_str,
                    "name": meta.get("name", m_str.replace("-", " ").title()),
                    "provider": p_name,
                    "badge": meta.get("badge", "通用模型"),
                    "description": meta.get("description", f"{m_str} 对话与创作语言模型"),
                    "is_admin_only": p_is_admin_only,
                    "is_hidden": m_str in hidden_chat_models
                }

    # Ensure grok-chat-fast and grok-4.5-high fallbacks if map is empty
    if not chat_models_map:
        for mid, mname, mbadge, mdesc in [
            ("grok-chat-fast", "Grok 快速响应", "推荐·极速", "极速流式打字，出众的创意发散与提示词构思"),
            ("grok-4.5-high", "Grok 4.5 深度思考", "最新·高阶", "高阶思考与深度推理，全场景创作与提示词架构")
        ]:
            if not (is_admin and include_hidden) and mid in hidden_chat_models:
                continue
            chat_models_map[mid] = {
                "id": mid,
                "name": mname,
                "provider": "Grok2API Official Gateway",
                "badge": mbadge,
                "description": mdesc,
                "is_admin_only": False,
                "is_hidden": mid in hidden_chat_models
            }
        if not chat_models_map:
            chat_models_map["grok-chat-fast"] = {
                "id": "grok-chat-fast",
                "name": "Grok 快速响应",
                "provider": "Grok2API Official Gateway",
                "badge": "推荐·极速",
                "description": "极速流式打字，出众的创意发散与提示词构思",
                "is_admin_only": False,
                "is_hidden": False
            }
    elif "grok-chat-fast" not in chat_models_map and has_grok_provider:
        if (is_admin and include_hidden) or "grok-chat-fast" not in hidden_chat_models:
            fast_meta = KNOWN_CHAT_META.get("grok-chat-fast", {})
            chat_models_map["grok-chat-fast"] = {
                "id": "grok-chat-fast",
                "name": fast_meta.get("name", "Grok 快速响应"),
                "provider": "Grok2API Official Gateway",
                "badge": fast_meta.get("badge", "推荐·极速"),
                "description": fast_meta.get("description", "极速流式打字，出众的创意发散与提示词构思"),
                "is_admin_only": False,
                "is_hidden": "grok-chat-fast" in hidden_chat_models
            }

    def sort_key(item):
        mid = item["id"]
        if mid == "grok-chat-fast":
            return 0
        if mid == "grok-4.5-high":
            return 1
        if mid == "grok-4.7":
            return 2
        if "grok-4.5" in mid:
            return 3
        return 10

    res = list(chat_models_map.values())
    res.sort(key=sort_key)
    return res


@router.get("/models")
def get_chat_models(
    include_hidden: bool = False,
    current_user: Optional[dict] = Depends(get_optional_user)
):
    """Dynamically returns chat models from active providers"""
    is_admin = False
    if isinstance(current_user, dict):
        is_admin = bool(current_user.get("role") == "admin")
    models = get_active_chat_models_list(is_admin=is_admin, include_hidden=include_hidden)
    valid_ids = [m["id"] for m in models]

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT value FROM system_settings WHERE key = 'default_chat_model'")
    cm_row = cursor.fetchone()
    conn.close()

    default_model = cm_row["value"] if cm_row and cm_row["value"] in valid_ids else None
    if not default_model:
        if "grok-chat-fast" in valid_ids:
            default_model = "grok-chat-fast"
        elif valid_ids:
            default_model = valid_ids[0]
        else:
            default_model = "grok-chat-fast"

    return {
        "models": models,
        "default_model": default_model
    }

@router.get("/conversations")
def list_conversations(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT id, user_id, title, system_role, model, created_at, updated_at
    FROM chat_conversations
    WHERE user_id = ?
    ORDER BY updated_at DESC
    """, (current_user["id"],))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

@router.post("/conversations")
def create_conversation(req: CreateConversationRequest, current_user: dict = Depends(get_current_user)):
    conv_id = f"conv_{uuid.uuid4().hex[:16]}"
    now_str = datetime.utcnow().isoformat()

    is_admin = bool(current_user and current_user.get("role") == "admin")
    active_models = [m["id"] for m in get_active_chat_models_list(is_admin=is_admin)]
    default_model = "grok-chat-fast" if "grok-chat-fast" in active_models else (active_models[0] if active_models else "grok-chat-fast")

    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT value FROM system_settings WHERE key = 'default_chat_model'")
    cm_row = cursor.fetchone()
    if cm_row and cm_row["value"] in active_models:
        default_model = cm_row["value"]

    req_model = (req.model or "").strip()
    if req_model and req_model in active_models:
        active_model = req_model
    else:
        active_model = default_model

    cursor.execute("""
    INSERT INTO chat_conversations (id, user_id, title, system_role, model, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (conv_id, current_user["id"], req.title, req.system_role or "director", active_model, now_str, now_str))
    conn.commit()
    conn.close()

    return {
        "id": conv_id,
        "title": req.title,
        "system_role": req.system_role or "director",
        "model": active_model,
        "created_at": now_str,
        "updated_at": now_str
    }

@router.get("/conversations/{conversation_id}/messages")
def get_conversation_messages(conversation_id: str, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    # Check ownership
    cursor.execute("SELECT id FROM chat_conversations WHERE id = ? AND user_id = ?", (conversation_id, current_user["id"]))
    if not cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="会话不存在或无权访问")

    cursor.execute("""
    SELECT id, conversation_id, role, content, attachments, created_at
    FROM chat_messages
    WHERE conversation_id = ?
    ORDER BY created_at ASC
    """, (conversation_id,))
    rows = cursor.fetchall()
    conn.close()
    result = []
    for r in rows:
        item = dict(r)
        if item.get("attachments"):
            try:
                item["attachments"] = json.loads(item["attachments"])
            except Exception:
                item["attachments"] = None
        else:
            item["attachments"] = None
        result.append(item)
    return result

@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    if not cursor.execute("SELECT 1 FROM chat_conversations WHERE id = ? AND user_id = ?",
                          (conversation_id, current_user["id"])).fetchone():
        conn.close()
        raise HTTPException(404, "会话不存在或无权访问")
    cursor.execute("DELETE FROM chat_messages WHERE conversation_id = ?", (conversation_id,))
    cursor.execute("DELETE FROM chat_conversations WHERE id = ? AND user_id = ?", (conversation_id, current_user["id"]))
    conn.commit()
    conn.close()
    return {"message": "会话已删除"}

@router.put("/conversations/{conversation_id}")
def rename_conversation(conversation_id: str, req: RenameConversationRequest, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("""
    UPDATE chat_conversations 
    SET title = ?, updated_at = CURRENT_TIMESTAMP 
    WHERE id = ? AND user_id = ?
    """, (req.title, conversation_id, current_user["id"]))
    conn.commit()
    conn.close()
    return {"message": "会话名称已更新"}

@router.put("/conversations/{conversation_id}/model")
def update_conversation_model(conversation_id: str, req: UpdateConversationModelRequest, current_user: dict = Depends(get_current_user)):
    is_admin = bool(current_user and current_user.get("role") == "admin")
    active_models = [m["id"] for m in get_active_chat_models_list(is_admin=is_admin)]
    default_model = "grok-chat-fast" if "grok-chat-fast" in active_models else (active_models[0] if active_models else "grok-chat-fast")

    target_model = req.model.strip()
    if target_model not in active_models:
        target_model = default_model
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM chat_conversations WHERE id = ? AND user_id = ?", (conversation_id, current_user["id"]))
    if not cursor.fetchone():
        conn.close()
        raise HTTPException(404, "会话不存在或无权访问")
    cursor.execute("""
    UPDATE chat_conversations 
    SET model = ?, updated_at = CURRENT_TIMESTAMP 
    WHERE id = ? AND user_id = ?
    """, (target_model, conversation_id, current_user["id"]))
    conn.commit()
    conn.close()
    return {"message": "模型已切换", "model": target_model}


# ==================== Upstream Provider Router for Chat ====================
def get_chat_provider(model: str):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM providers WHERE is_active = 1 ORDER BY priority ASC")
    providers = cursor.fetchall()
    conn.close()

    model_clean = (model or "").strip()
    m_lower = model_clean.lower()

    # 1. Exact match in supported_models
    for p in providers:
        p_dict = dict(p)
        try:
            supported = json.loads(p_dict.get("supported_models", "[]"))
            if model_clean in supported:
                return p_dict
        except Exception:
            pass

    # 2. Case-insensitive match in supported_models
    for p in providers:
        p_dict = dict(p)
        try:
            supported = [str(x).strip().lower() for x in json.loads(p_dict.get("supported_models", "[]"))]
            if m_lower in supported:
                return p_dict
        except Exception:
            pass

    # 3. Match by prefix / keywords
    if "grok" in m_lower:
        for p in providers:
            p_dict = dict(p)
            name_low = str(p_dict.get("name", "")).lower()
            url_low = str(p_dict.get("base_url", "")).lower()
            if "grok" in name_low or "grok" in url_low:
                return p_dict

    if any(kw in m_lower for kw in ("gpt", "chatgpt", "openai", "auto", "research", "o1", "o3")):
        for p in providers:
            p_dict = dict(p)
            name_low = str(p_dict.get("name", "")).lower()
            url_low = str(p_dict.get("base_url", "")).lower()
            if any(k in name_low or k in url_low for k in ("chatgpt", "openai")):
                return p_dict

    if "gemini" in m_lower or "banana" in m_lower:
        for p in providers:
            p_dict = dict(p)
            name_low = str(p_dict.get("name", "")).lower()
            url_low = str(p_dict.get("base_url", "")).lower()
            if "gemini" in name_low or "gemini" in url_low:
                return p_dict

    if providers:
        return dict(providers[0])
    return None


# ==================== Core SSE Stream Endpoint ====================
@router.post("/stream")
async def chat_stream(req: ChatStreamRequest, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()

    is_admin = bool(current_user and current_user.get("role") == "admin")
    active_models = [m["id"] for m in get_active_chat_models_list(is_admin=is_admin)]
    default_model = "grok-chat-fast" if "grok-chat-fast" in active_models else (active_models[0] if active_models else "grok-chat-fast")

    # 1. Fetch system default chat model controlled by admin in Global Settings
    cursor.execute("SELECT value FROM system_settings WHERE key = 'default_chat_model'")
    cm_row = cursor.fetchone()
    admin_model = cm_row["value"] if cm_row and cm_row["value"] in active_models else default_model

    # 2. Check or retrieve conversation
    cursor.execute("SELECT * FROM chat_conversations WHERE id = ? AND user_id = ?", (req.conversation_id, current_user["id"]))
    conv = cursor.fetchone()
    if not conv:
        if cursor.execute("SELECT 1 FROM chat_conversations WHERE id = ?", (req.conversation_id,)).fetchone():
            conn.close()
            raise HTTPException(404, "会话不存在或无权访问")
        # Auto create
        conv_id = req.conversation_id
        now_str = datetime.utcnow().isoformat()
        init_title = req.message[:20] + ("..." if len(req.message) > 20 else "")
        role = req.system_role or "director"
        model_name = req.model or admin_model
        if model_name not in active_models:
            model_name = admin_model
        cursor.execute("""
        INSERT INTO chat_conversations (id, user_id, title, system_role, model, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (conv_id, current_user["id"], init_title, role, model_name, now_str, now_str))
        conn.commit()
    else:
        role = req.system_role or conv["system_role"]
        model_name = req.model or conv["model"] or admin_model
        if model_name not in active_models:
            model_name = admin_model
        if model_name != conv["model"]:
            cursor.execute("UPDATE chat_conversations SET model = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", (model_name, req.conversation_id))
            conn.commit()

    # 2. Check quota
    cursor.execute("SELECT value FROM system_settings WHERE key = 'chat_quota_cost'")
    q_row = cursor.fetchone()
    chat_cost = int(q_row["value"]) if q_row and q_row["value"] else 0

    if chat_cost > 0:
        check_and_deduct_quota(current_user["id"], chat_cost)

    # 3. Save User Message
    user_msg_id = f"msg_{uuid.uuid4().hex[:16]}"
    attachments_json = json.dumps(req.attachments) if req.attachments else None
    cursor.execute("""
    INSERT INTO chat_messages (id, conversation_id, role, content, attachments)
    VALUES (?, ?, 'user', ?, ?)
    """, (user_msg_id, req.conversation_id, req.message, attachments_json))
    conn.commit()

    # 4. Fetch recent history for context
    cursor.execute("""
    SELECT role, content FROM chat_messages
    WHERE conversation_id = ?
    ORDER BY created_at ASC
    """, (req.conversation_id,))
    all_msgs = cursor.fetchall()
    conn.close()

    system_prompt = SYSTEM_ROLE_PROMPTS.get(role, SYSTEM_ROLE_PROMPTS["director"])
    messages_payload = [{"role": "system", "content": system_prompt}]
    
    # Previous history messages (excluding the latest one which we format with attachments below)
    history_msgs = all_msgs[:-1] if len(all_msgs) > 1 else []
    for m in history_msgs[-10:]:
        messages_payload.append({"role": m["role"], "content": m["content"]})

    # Prepare latest message with attachments injected
    effective_latest_message = req.message
    if req.attachments:
        doc_blocks = []
        for att in req.attachments:
            fname = att.get("original_name") or att.get("filename") or "附件文档"
            text = att.get("parsed_text") or ""
            if not text and att.get("stored_filename"):
                fpath = ATTACHMENTS_DIR / att["stored_filename"]
                if fpath.exists():
                    p_res = parse_document(fpath, fname)
                    text = p_res.get("text", "")
            if text:
                doc_blocks.append(f"【参考附件文档：{fname}】\n--- 文档提取内容开始 ---\n{text}\n--- 文档提取内容结束 ---")
        if doc_blocks:
            effective_latest_message = "\n\n".join(doc_blocks) + f"\n\n用户具体要求与指令：\n{req.message}"

    messages_payload.append({"role": "user", "content": effective_latest_message})

    # 5. Resolve upstream provider
    provider = get_chat_provider(model_name)
    if not provider:
        raise HTTPException(status_code=500, detail="未找到可用的上游对话模型供应商")

    target_url = f"{provider['base_url'].rstrip('/')}/chat/completions"
    api_key = provider["api_key"]
    auth_header = api_key if api_key.startswith("Bearer ") else f"Bearer {api_key}"
    headers = {
        "Content-Type": "application/json",
        "Authorization": auth_header
    }

    upstream_body = {
        "model": model_name,
        "messages": messages_payload,
        "stream": True,
        "temperature": 0.7
    }

    async def event_generator():
        accumulated_text = []
        assistant_msg_id = f"msg_{uuid.uuid4().hex[:16]}"

        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                async with client.stream("POST", target_url, headers=headers, json=upstream_body) as response:
                    if response.status_code != 200:
                        err_text = await response.aread()
                        err_msg = f"上游服务响应异常 (HTTP {response.status_code})"
                        yield f"data: {json.dumps({'error': err_msg})}\n\n"
                        yield "data: [DONE]\n\n"
                        return

                    async for line in response.aiter_lines():
                        if not line:
                            continue
                        if line.startswith("data: "):
                            raw_data = line[6:].strip()
                            if raw_data == "[DONE]":
                                break
                            try:
                                chunk = json.loads(raw_data)
                                choices = chunk.get("choices", [])
                                if choices:
                                    delta = choices[0].get("delta", {})
                                    content_part = delta.get("content", "")
                                    if content_part:
                                        accumulated_text.append(content_part)
                                        yield f"data: {json.dumps({'content': content_part})}\n\n"
                            except Exception:
                                continue

            full_reply = "".join(accumulated_text)
            if full_reply:
                # Save assistant response to DB
                c_conn = get_db()
                c_cur = c_conn.cursor()
                c_cur.execute("""
                INSERT INTO chat_messages (id, conversation_id, role, content, attachments)
                VALUES (?, ?, 'assistant', ?, NULL)
                """, (assistant_msg_id, req.conversation_id, full_reply))

                # Update conversation updated_at and update title if initial
                c_cur.execute("SELECT COUNT(*) as cnt FROM chat_messages WHERE conversation_id = ?", (req.conversation_id,))
                cnt_row = c_cur.fetchone()
                if cnt_row and cnt_row["cnt"] <= 2:
                    # Update title using user message
                    new_title = req.message[:18].replace("\n", " ") + ("..." if len(req.message) > 18 else "")
                    c_cur.execute("""
                    UPDATE chat_conversations 
                    SET title = ?, updated_at = CURRENT_TIMESTAMP 
                    WHERE id = ?
                    """, (new_title, req.conversation_id))
                else:
                    c_cur.execute("""
                    UPDATE chat_conversations 
                    SET updated_at = CURRENT_TIMESTAMP 
                    WHERE id = ?
                    """, (req.conversation_id,))
                c_conn.commit()
                c_conn.close()

            yield f"data: {json.dumps({'message_id': assistant_msg_id, 'full_reply': full_reply})}\n\n"
            yield "data: [DONE]\n\n"

        except Exception as e:
            if chat_cost > 0:
                refund_quota(current_user["id"], chat_cost)
            yield f"data: {json.dumps({'error': f'连接超时或出错: {str(e)}'})}\n\n"
            yield "data: [DONE]\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")
