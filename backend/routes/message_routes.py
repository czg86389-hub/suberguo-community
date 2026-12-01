from datetime import datetime
from typing import Optional, List
from fastapi import APIRouter, HTTPException, Depends, Query, status
from pydantic import BaseModel, Field

from database import get_db
from auth import get_current_user, get_current_admin

router = APIRouter(prefix="/api/messages", tags=["messages"])

class SendMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000, description="Message text content")
    recipient_id: Optional[int] = Field(None, description="Target user ID for 1-on-1 direct message")
    message_type: Optional[str] = Field("direct", description="'direct' or 'broadcast'")

class BroadcastMessageRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000, description="Broadcast announcement text")

class MarkBroadcastReadRequest(BaseModel):
    broadcast_id: Optional[int] = None

def _get_primary_admin_id(cursor) -> int:
    cursor.execute("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1")
    row = cursor.fetchone()
    if row:
        return row[0]
    return 1

def _init_message_tables(cursor):
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS direct_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sender_id INTEGER NOT NULL,
            recipient_id INTEGER DEFAULT NULL,
            message_type TEXT NOT NULL DEFAULT 'direct',
            content TEXT NOT NULL,
            is_read INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(sender_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY(recipient_id) REFERENCES users(id) ON DELETE CASCADE
        )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_dm_recipient ON direct_messages(recipient_id, is_read)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_dm_type ON direct_messages(message_type)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_dm_sender ON direct_messages(sender_id)")

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS user_broadcast_reads (
            user_id INTEGER NOT NULL,
            message_id INTEGER NOT NULL,
            read_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, message_id),
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY(message_id) REFERENCES direct_messages(id) ON DELETE CASCADE
        )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_ubr_user ON user_broadcast_reads(user_id)")

def _init_broadcast_reads_table(cursor):
    _init_message_tables(cursor)

@router.get("/unread-count")
def get_unread_message_count(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    try:
        _init_broadcast_reads_table(cursor)
        conn.commit()
        user_id = current_user["id"]
        is_admin = (current_user.get("role") == "admin")
        if is_admin:
            cursor.execute(
                "SELECT COUNT(*) FROM direct_messages WHERE is_read = 0 AND sender_id NOT IN (SELECT id FROM users WHERE role = 'admin')"
            )
            count = cursor.fetchone()[0]
            return {"unread_count": count, "direct_unread": count, "broadcast_unread": 0}
        else:
            cursor.execute(
                "SELECT COUNT(*) FROM direct_messages WHERE recipient_id = ? AND is_read = 0",
                (user_id,)
            )
            direct_unread = cursor.fetchone()[0]

            cursor.execute(
                """
                SELECT COUNT(*) FROM direct_messages 
                WHERE message_type = 'broadcast' 
                  AND id NOT IN (SELECT message_id FROM user_broadcast_reads WHERE user_id = ?)
                """,
                (user_id,)
            )
            broadcast_unread = cursor.fetchone()[0]
            total_unread = direct_unread + broadcast_unread

            latest_broadcast = None
            if broadcast_unread > 0:
                cursor.execute(
                    """
                    SELECT id, content, created_at FROM direct_messages 
                    WHERE message_type = 'broadcast' 
                      AND id NOT IN (SELECT message_id FROM user_broadcast_reads WHERE user_id = ?)
                    ORDER BY id DESC LIMIT 1
                    """,
                    (user_id,)
                )
                b_row = cursor.fetchone()
                if b_row:
                    latest_broadcast = {"id": b_row[0], "content": b_row[1], "created_at": b_row[2]}

            return {
                "unread_count": total_unread,
                "direct_unread": direct_unread,
                "broadcast_unread": broadcast_unread,
                "latest_broadcast": latest_broadcast
            }
    finally:
        conn.close()

@router.post("/mark-broadcast-read")
def mark_broadcast_read(
    req: Optional[MarkBroadcastReadRequest] = None,
    current_user: dict = Depends(get_current_user)
):
    conn = get_db()
    cursor = conn.cursor()
    try:
        _init_broadcast_reads_table(cursor)
        user_id = current_user["id"]
        b_id = req.broadcast_id if req else None
        if b_id:
            cursor.execute("INSERT OR IGNORE INTO user_broadcast_reads (user_id, message_id) VALUES (?, ?)", (user_id, b_id))
        else:
            cursor.execute("INSERT OR IGNORE INTO user_broadcast_reads (user_id, message_id) SELECT ?, id FROM direct_messages WHERE message_type = 'broadcast'", (user_id,))
        conn.commit()
        return {"success": True}
    finally:
        conn.close()

@router.get("/history")
def get_message_history(
    with_user_id: Optional[int] = None,
    user_id: Optional[int] = None,
    current_user: dict = Depends(get_current_user)
):
    conn = get_db()
    cursor = conn.cursor()
    try:
        _init_message_tables(cursor)
        cur_user_id = current_user["id"]
        is_admin = (current_user.get("role") == "admin")
        primary_admin_id = _get_primary_admin_id(cursor)
        target_user_id = None
        if isinstance(with_user_id, int):
            target_user_id = with_user_id
        elif isinstance(user_id, int):
            target_user_id = user_id

        if not is_admin:
            cursor.execute('''
                SELECT 
                    m.id, m.sender_id, m.recipient_id, m.message_type, 
                    m.content, m.is_read, m.created_at,
                    u.username as sender_username, u.role as sender_role
                FROM direct_messages m
                LEFT JOIN users u ON m.sender_id = u.id
                WHERE 
                    (m.message_type = 'broadcast')
                    OR
                    (m.sender_id = ? AND m.recipient_id = ?)
                    OR
                    (m.sender_id = ? AND m.recipient_id = ?)
                ORDER BY m.id ASC
            ''', (cur_user_id, primary_admin_id, primary_admin_id, cur_user_id))
            rows = cursor.fetchall()

            cursor.execute('''
                UPDATE direct_messages 
                SET is_read = 1 
                WHERE recipient_id = ? AND sender_id = ? AND is_read = 0
            ''', (cur_user_id, primary_admin_id))
            conn.commit()

        else:
            if not target_user_id:
                cursor.execute('''
                    SELECT 
                        m.id, m.sender_id, m.recipient_id, m.message_type, 
                        m.content, m.is_read, m.created_at,
                        u.username as sender_username, u.role as sender_role
                    FROM direct_messages m
                    LEFT JOIN users u ON m.sender_id = u.id
                    WHERE m.message_type = 'broadcast'
                    ORDER BY m.id ASC
                ''')
                rows = cursor.fetchall()
            else:
                cursor.execute('''
                    SELECT 
                        m.id, m.sender_id, m.recipient_id, m.message_type, 
                        m.content, m.is_read, m.created_at,
                        u.username as sender_username, u.role as sender_role
                    FROM direct_messages m
                    LEFT JOIN users u ON m.sender_id = u.id
                    WHERE 
                        (m.sender_id = ? AND m.recipient_id = ?)
                        OR
                        (m.sender_id = ? AND m.recipient_id = ?)
                    ORDER BY m.id ASC
                ''', (cur_user_id, target_user_id, target_user_id, cur_user_id))
                rows = cursor.fetchall()

                cursor.execute('''
                    UPDATE direct_messages 
                    SET is_read = 1 
                    WHERE recipient_id = ? AND sender_id = ? AND is_read = 0
                ''', (cur_user_id, target_user_id))
                conn.commit()

        messages = []
        for r in rows:
            messages.append({
                "id": r["id"],
                "sender_id": r["sender_id"],
                "recipient_id": r["recipient_id"],
                "sender_username": r["sender_username"] or "系统",
                "sender_role": r["sender_role"] or "user",
                "message_type": r["message_type"],
                "content": r["content"],
                "is_read": bool(r["is_read"]),
                "created_at": r["created_at"],
                "is_from_me": (r["sender_id"] == cur_user_id)
            })

        return {"messages": messages}
    finally:
        conn.close()

@router.post("/send")
def send_message(
    req: SendMessageRequest,
    current_user: dict = Depends(get_current_user)
):
    content = req.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="消息内容不能为空")

    conn = get_db()
    cursor = conn.cursor()
    try:
        _init_message_tables(cursor)
        user_id = current_user["id"]
        is_admin = (current_user.get("role") == "admin")
        primary_admin_id = _get_primary_admin_id(cursor)

        if not is_admin:
            msg_type = "direct"
            target_recipient_id = primary_admin_id
        else:
            msg_type = req.message_type or "direct"
            if msg_type == "broadcast":
                target_recipient_id = None
            else:
                if not req.recipient_id:
                    raise HTTPException(status_code=400, detail="请指定接收消息的用户 ID")
                target_recipient_id = req.recipient_id

        cursor.execute('''
            INSERT INTO direct_messages (sender_id, recipient_id, message_type, content, is_read)
            VALUES (?, ?, ?, ?, 0)
        ''', (user_id, target_recipient_id, msg_type, content))
        conn.commit()
        msg_id = cursor.lastrowid

        return {
            "success": True,
            "message": {
                "id": msg_id,
                "sender_id": user_id,
                "recipient_id": target_recipient_id,
                "sender_username": current_user["username"],
                "sender_role": current_user.get("role", "user"),
                "message_type": msg_type,
                "content": content,
                "is_read": False,
                "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "is_from_me": True
            }
        }
    finally:
        conn.close()

@router.post("/broadcast")
def broadcast_announcement(
    req: BroadcastMessageRequest,
    current_user: dict = Depends(get_current_admin)
):
    content = req.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="广播内容不能为空")

    conn = get_db()
    cursor = conn.cursor()
    try:
        _init_message_tables(cursor)
        user_id = current_user["id"]
        cursor.execute('''
            INSERT INTO direct_messages (sender_id, recipient_id, message_type, content, is_read)
            VALUES (?, NULL, 'broadcast', ?, 0)
        ''', (user_id, content))
        conn.commit()
        msg_id = cursor.lastrowid

        cursor.execute("SELECT COUNT(*) FROM users WHERE is_banned = 0")
        total_users = cursor.fetchone()[0]

        return {
            "success": True,
            "message_id": msg_id,
            "content": content,
            "sent_count": total_users,
            "message": f"全员公告已成功下发至全部用户！"
        }
    finally:
        conn.close()

@router.get("/conversations")
def get_conversations_list(
    search: Optional[str] = None,
    current_user: dict = Depends(get_current_admin)
):
    conn = get_db()
    cursor = conn.cursor()
    try:
        _init_message_tables(cursor)
        admin_id = current_user["id"]
        search_kw = (search or "").strip()
        
        if search_kw:
            cursor.execute('''
                SELECT 
                    u.id as user_id,
                    u.username,
                    u.role,
                    MAX(m.created_at) as last_message_at,
                    (
                        SELECT content FROM direct_messages 
                        WHERE ((sender_id = u.id AND recipient_id = :admin_id) OR (sender_id = :admin_id AND recipient_id = u.id))
                        ORDER BY id DESC LIMIT 1
                    ) as last_message,
                    (
                        SELECT COUNT(*) FROM direct_messages 
                        WHERE sender_id = u.id AND recipient_id = :admin_id AND is_read = 0
                    ) as unread_count
                FROM users u
                LEFT JOIN direct_messages m ON (
                    (m.sender_id = u.id AND m.recipient_id = :admin_id) 
                    OR 
                    (m.sender_id = :admin_id AND m.recipient_id = u.id)
                )
                WHERE u.id != :admin_id AND (u.username LIKE :search_pattern OR CAST(u.id AS TEXT) = :search_exact)
                GROUP BY u.id, u.username, u.role
                ORDER BY (CASE WHEN MAX(m.created_at) IS NOT NULL THEN 1 ELSE 0 END) DESC, last_message_at DESC, u.id DESC
                LIMIT 50
            ''', {"admin_id": admin_id, "search_pattern": f"%{search_kw}%", "search_exact": search_kw})
        else:
            cursor.execute('''
                SELECT 
                    u.id as user_id,
                    u.username,
                    u.role,
                    MAX(m.created_at) as last_message_at,
                    (
                        SELECT content FROM direct_messages 
                        WHERE ((sender_id = u.id AND recipient_id = :admin_id) OR (sender_id = :admin_id AND recipient_id = u.id))
                        ORDER BY id DESC LIMIT 1
                    ) as last_message,
                    (
                        SELECT COUNT(*) FROM direct_messages 
                        WHERE sender_id = u.id AND recipient_id = :admin_id AND is_read = 0
                    ) as unread_count
                FROM users u
                JOIN direct_messages m ON (
                    (m.sender_id = u.id AND m.recipient_id = :admin_id) 
                    OR 
                    (m.sender_id = :admin_id AND m.recipient_id = u.id)
                )
                WHERE u.id != :admin_id
                GROUP BY u.id, u.username, u.role
                ORDER BY last_message_at DESC
            ''', {"admin_id": admin_id})
        
        rows = cursor.fetchall()
        conversations = []
        total_unread = 0
        for r in rows:
            unread = r["unread_count"] or 0
            total_unread += unread
            conversations.append({
                "user_id": r["user_id"],
                "username": r["username"],
                "role": r["role"],
                "last_message": r["last_message"] or "",
                "last_message_at": r["last_message_at"] or "",
                "unread_count": unread
            })

        return {
            "conversations": conversations,
            "total_unread": total_unread
        }
    finally:
        conn.close()
