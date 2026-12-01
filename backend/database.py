import sqlite3
import json
from datetime import datetime, date
from pathlib import Path
from config import DB_PATH, DEFAULT_DAILY_QUOTA, IMAGE_QUOTA_COST, VIDEO_QUOTA_COST, INITIAL_ADMIN_USERNAME, INITIAL_ADMIN_PASSWORD
from passlib.hash import bcrypt

def get_db():
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_db()
    cursor = conn.cursor()

    # Users Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        daily_quota INTEGER NOT NULL DEFAULT 20,
        used_quota_today INTEGER NOT NULL DEFAULT 0,
        last_reset_date TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Providers Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS providers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        api_key TEXT NOT NULL,
        supported_models TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Tasks Table (Image / Video jobs)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        type TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt TEXT NOT NULL,
        parameters TEXT,
        status TEXT NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0,
        upstream_task_id TEXT,
        upstream_provider_id INTEGER,
        result_url TEXT,
        local_path TEXT,
        error_message TEXT,
        quota_spent INTEGER NOT NULL DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )
    """)

    # Chat Conversations Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS chat_conversations (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        system_role TEXT DEFAULT 'director',
        model TEXT DEFAULT 'grok-chat-fast',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )
    """)

    # Chat Messages Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        attachments TEXT DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
    )
    """)

    # Ensure attachments column exists if table was created previously
    cursor.execute("PRAGMA table_info(chat_messages)")
    cols = [col["name"] for col in cursor.fetchall()]
    if "attachments" not in cols:
        cursor.execute("ALTER TABLE chat_messages ADD COLUMN attachments TEXT DEFAULT NULL")

    # Ensure linuxdo columns exist in users table
    cursor.execute("PRAGMA table_info(users)")
    user_cols = [col["name"] for col in cursor.fetchall()]
    if "linuxdo_id" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN linuxdo_id TEXT")
    if "linuxdo_username" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN linuxdo_username TEXT DEFAULT NULL")
    if "avatar_url" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN avatar_url TEXT DEFAULT NULL")
    if "trust_level" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN trust_level INTEGER DEFAULT 0")
    if "bonus_quota" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN bonus_quota INTEGER DEFAULT 0")
    if "last_active_at" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN last_active_at DATETIME DEFAULT NULL")

    for column, definition in {
        "is_banned": "INTEGER NOT NULL DEFAULT 0",
        "ban_reason": "TEXT NOT NULL DEFAULT ''",
        "banned_at": "DATETIME DEFAULT NULL",
        "banned_by": "INTEGER DEFAULT NULL",
        "auth_version": "INTEGER NOT NULL DEFAULT 0",
        "vip_expires_at": "DATETIME DEFAULT NULL",
        "vip_type": "TEXT DEFAULT NULL",
    }.items():
        if column not in user_cols:
            cursor.execute(f"ALTER TABLE users ADD COLUMN {column} {definition}")

    # Ensure is_admin_only column exists in providers table
    cursor.execute("PRAGMA table_info(providers)")
    provider_cols = [col["name"] for col in cursor.fetchall()]
    if "is_admin_only" not in provider_cols:
        cursor.execute("ALTER TABLE providers ADD COLUMN is_admin_only INTEGER DEFAULT 0")

    # Clean up fabricated gpt-image-2.5 and ensure real models for ChatGPT2API
    try:
        cursor.execute("SELECT id, supported_models FROM providers WHERE name LIKE '%ChatGPT2API%' OR base_url LIKE '%chatgpt2api%'")
        for row in cursor.fetchall():
            try:
                models = json.loads(row["supported_models"])
                # Remove invalid gpt-image-2.5
                models = [m for m in models if m not in ("gpt-image-2.5", "GPT-IMAGE-2.5")]
                for real_m in ["gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"]:
                    if real_m not in models:
                        models.append(real_m)
                cursor.execute("UPDATE providers SET supported_models = ? WHERE id = ?", (json.dumps(models), row["id"]))
            except Exception:
                pass
    except Exception:
        pass

    cursor.execute("""CREATE TABLE IF NOT EXISTS login_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
        ip TEXT, ip_source TEXT NOT NULL, method TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )""")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_login_user ON login_events(user_id, id DESC)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_login_ip ON login_events(ip)")
    cursor.execute("""CREATE TABLE IF NOT EXISTS blocked_ips (
        ip TEXT PRIMARY KEY, reason TEXT NOT NULL, banned_by INTEGER NOT NULL,
        banned_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )""")
    cursor.execute("""CREATE TABLE IF NOT EXISTS admin_access_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER NOT NULL,
        action TEXT NOT NULL, target_user_id INTEGER, target TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '', ip TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )""")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_chat_conversation_user ON chat_conversations(user_id, updated_at DESC)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_chat_message_conversation ON chat_messages(conversation_id, created_at)")

    # CDK Codes Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS cdk_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT UNIQUE NOT NULL,
        quota_points INTEGER NOT NULL,
        batch_name TEXT DEFAULT NULL,
        status TEXT DEFAULT 'unused',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        used_at DATETIME DEFAULT NULL,
        used_by_user_id INTEGER DEFAULT NULL,
        FOREIGN KEY(used_by_user_id) REFERENCES users(id)
    )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_cdk_status ON cdk_codes(status)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_cdk_code ON cdk_codes(code)")

    # Registration Invitation Codes Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS invitation_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT UNIQUE NOT NULL,
        batch_name TEXT DEFAULT NULL,
        max_uses INTEGER DEFAULT 1,
        used_count INTEGER DEFAULT 0,
        reward_quota INTEGER DEFAULT 0,
        status TEXT DEFAULT 'active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        used_at DATETIME DEFAULT NULL,
        used_by_user_id INTEGER DEFAULT NULL,
        FOREIGN KEY(used_by_user_id) REFERENCES users(id)
    )
    """)
    cursor.execute("PRAGMA table_info(invitation_codes)")
    inv_cols = [col["name"] for col in cursor.fetchall()]
    if "duration_days" not in inv_cols:
        cursor.execute("ALTER TABLE invitation_codes ADD COLUMN duration_days INTEGER NOT NULL DEFAULT 1")

    cursor.execute("CREATE INDEX IF NOT EXISTS idx_inv_code ON invitation_codes(code)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_inv_status ON invitation_codes(status)")

    # Invitation Code Usage History (Supports multi-use codes)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS invitation_code_uses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        used_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(code_id) REFERENCES invitation_codes(id),
        FOREIGN KEY(user_id) REFERENCES users(id)
    )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_inv_uses_code ON invitation_code_uses(code_id)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_inv_uses_user ON invitation_code_uses(user_id)")

    # Shared, rolling registration limit across processes and app restarts.
    cursor.execute("""CREATE TABLE IF NOT EXISTS registration_attempts (
        ip TEXT NOT NULL, attempted_at INTEGER NOT NULL
    )""")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_registration_ip_time ON registration_attempts(ip, attempted_at)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_registration_time ON registration_attempts(attempted_at)")

    # Direct Messages & Broadcast Tables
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

    # System Settings Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    )
    """)

    # Seed System Settings if not exists
    default_settings = {
        "default_daily_quota": str(DEFAULT_DAILY_QUOTA),
        "image_quota_cost": str(IMAGE_QUOTA_COST),
        "video_quota_cost": str(VIDEO_QUOTA_COST),
        "chat_quota_cost": "0",
        "default_chat_model": "grok-chat-fast",
        "force_image_model": "none",
        "allow_registration": "false",
        "require_invite_code": "true",
        "max_registered_users": "0",
        "linuxdo_enabled": "true",
        "linuxdo_client_id": "",
        "linuxdo_client_secret": "",
        "linuxdo_redirect_uri": "",
    }
    for k, v in default_settings.items():
        cursor.execute("INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)", (k, v))
    
    # Seed Admin User if not exists
    cursor.execute("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
    admin = cursor.fetchone()
    today_str = date.today().isoformat()
    if not admin:
        if not 12 <= len(INITIAL_ADMIN_PASSWORD.encode()) <= 72:
            conn.close()
            raise RuntimeError("Set INITIAL_ADMIN_PASSWORD to 12–72 UTF-8 bytes for the first start")
        hashed = bcrypt.hash(INITIAL_ADMIN_PASSWORD)
        cursor.execute("""
        INSERT INTO users (username, password_hash, role, daily_quota, used_quota_today, last_reset_date)
        VALUES (?, ?, 'admin', 9999, 0, ?)
        """, (INITIAL_ADMIN_USERNAME, hashed, today_str))

    conn.commit()
    conn.close()
