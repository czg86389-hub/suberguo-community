"""Run offline application checks in separate processes with disposable settings."""
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile

backend = Path(__file__).resolve().parents[1] / "backend"
for test in sorted(backend.glob("test_*.py")):
    with tempfile.TemporaryDirectory() as temp:
        env = {**os.environ, "DATA_DIR": temp, "JWT_SECRET": secrets.token_hex(32),
               "INITIAL_ADMIN_PASSWORD": secrets.token_urlsafe(24), "PYTHONUTF8": "1",
               "PUBLIC_BASE_URL": "https://studio.example.test", "FRONTEND_DIST": str(Path(temp) / "no-ui"),
               "LINUXDO_CLIENT_ID": "", "LINUXDO_CLIENT_SECRET": "", "LINUXDO_REDIRECT_URI": ""}
        print(test.name, flush=True)
        subprocess.run([sys.executable, str(test)], cwd=backend, env=env, check=True)

