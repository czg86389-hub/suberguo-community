import os
import sys
from pathlib import Path

# Patch bcrypt for passlib compatibility in Python 3.12
try:
    import bcrypt
    if not hasattr(bcrypt, "__about__"):
        bcrypt.__about__ = type("about", (object,), {"__version__": getattr(bcrypt, "__version__", "4.0.1")})
except Exception:
    pass

# Paths
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.getenv("DATA_DIR", BASE_DIR / "data"))
MEDIA_DIR = DATA_DIR / "media"
ATTACHMENTS_DIR = DATA_DIR / "attachments"
DB_PATH = DATA_DIR / "suberguo.db"

# Ensure data, media, and attachments directory exist
DATA_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_DIR.mkdir(parents=True, exist_ok=True)
ATTACHMENTS_DIR.mkdir(parents=True, exist_ok=True)

# Attachment limit (3MB)
MAX_ATTACHMENT_SIZE = 3 * 1024 * 1024

# Server Config
PORT = int(os.getenv("PORT", "18200"))
HOST = os.getenv("HOST", "0.0.0.0")

# Security
JWT_SECRET = os.getenv("JWT_SECRET", "")
if len(JWT_SECRET.encode()) < 32:
    raise RuntimeError("Set JWT_SECRET to a random secret of at least 32 bytes")
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "").rstrip("/")
JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7  # 7 days

# Quota Defaults
DEFAULT_DAILY_QUOTA = int(os.getenv("DEFAULT_DAILY_QUOTA", "10"))
IMAGE_QUOTA_COST = int(os.getenv("IMAGE_QUOTA_COST", "1"))
VIDEO_QUOTA_COST = int(os.getenv("VIDEO_QUOTA_COST", "5"))

# Initial Admin
INITIAL_ADMIN_USERNAME = os.getenv("INITIAL_ADMIN_USERNAME", "admin")
INITIAL_ADMIN_PASSWORD = os.getenv("INITIAL_ADMIN_PASSWORD", "")

# LINUX DO Connect OAuth 2.0
LINUXDO_CLIENT_ID = os.getenv("LINUXDO_CLIENT_ID", "")
LINUXDO_CLIENT_SECRET = os.getenv("LINUXDO_CLIENT_SECRET", "")
LINUXDO_REDIRECT_URI = os.getenv("LINUXDO_REDIRECT_URI", "")
LINUXDO_AUTHORIZE_URL = "https://connect.linux.do/oauth2/authorize"
LINUXDO_TOKEN_URL = "https://connect.linux.do/oauth2/token"
LINUXDO_USER_INFO_URL = "https://connect.linux.do/api/user"

