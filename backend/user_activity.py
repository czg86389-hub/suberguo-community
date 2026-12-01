import time
from datetime import datetime, timezone
from typing import Dict, Set, Optional, Tuple
from database import get_db

# Memory caches:
# user_id -> timestamp (time.time())
_user_activity: Dict[int, float] = {}
# user_id -> timestamp of last database write (time.time())
_last_db_sync: Dict[int, float] = {}

ONLINE_THRESHOLD_SECONDS = 120  # 2 minutes: active -> online
AWAY_THRESHOLD_SECONDS = 300    # 5 minutes: 2~5 mins -> away, > 5 mins -> offline
DB_SYNC_INTERVAL = 60           # Write to DB at most once per 60 seconds per user


def record_user_activity(user_id: int, force_db: bool = False) -> None:
    """
    Record user activity in memory and throttle writes to SQLite database.
    """
    if not user_id:
        return

    now = time.time()
    _user_activity[user_id] = now

    last_sync = _last_db_sync.get(user_id, 0)
    if force_db or (now - last_sync >= DB_SYNC_INTERVAL):
        _last_db_sync[user_id] = now
        try:
            conn = get_db()
            cursor = conn.cursor()
            # Use local time for human-friendly DB storage
            cursor.execute(
                "UPDATE users SET last_active_at = datetime('now', 'localtime') WHERE id = ?",
                (user_id,)
            )
            conn.commit()
            conn.close()
        except Exception as e:
            print(f"[user_activity] Error updating last_active_at for user {user_id}: {e}")


def get_online_user_ids(threshold_seconds: int = ONLINE_THRESHOLD_SECONDS) -> Set[int]:
    """
    Return the set of user IDs that were active within the given threshold.
    """
    now = time.time()
    return {uid for uid, t in _user_activity.items() if (now - t) <= threshold_seconds}


def get_online_count(threshold_seconds: int = ONLINE_THRESHOLD_SECONDS) -> int:
    """
    Return count of currently online users.
    """
    return len(get_online_user_ids(threshold_seconds))


def get_user_status_detail(user_id: int, db_last_active: Optional[str] = None) -> dict:
    """
    Calculate real-time online status and elapsed seconds for a user.
    """
    now = time.time()
    mem_time = _user_activity.get(user_id)

    if mem_time is not None:
        elapsed = max(0, int(now - mem_time))
        if elapsed <= ONLINE_THRESHOLD_SECONDS:
            status = "online"
        elif elapsed <= AWAY_THRESHOLD_SECONDS:
            status = "away"
        else:
            status = "offline"

        return {
            "is_online": status == "online",
            "online_status": status,
            "last_active_seconds_ago": elapsed,
            "last_active_at": db_last_active
        }

    # If not in memory yet, inspect db_last_active
    if db_last_active:
        try:
            # db_last_active format: YYYY-MM-DD HH:MM:SS
            # Parse as local time
            dt = datetime.strptime(db_last_active, "%Y-%m-%d %H:%M:%S")
            now_dt = datetime.now()
            db_elapsed = max(0, int((now_dt - dt).total_seconds()))

            if db_elapsed <= ONLINE_THRESHOLD_SECONDS:
                status = "online"
            elif db_elapsed <= AWAY_THRESHOLD_SECONDS:
                status = "away"
            else:
                status = "offline"

            return {
                "is_online": status == "online",
                "online_status": status,
                "last_active_seconds_ago": db_elapsed,
                "last_active_at": db_last_active
            }
        except Exception:
            pass

    return {
        "is_online": False,
        "online_status": "offline",
        "last_active_seconds_ago": None,
        "last_active_at": db_last_active
    }
