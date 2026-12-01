"""Exercise clean installs, startup settings and absence of retired routes."""
from contextlib import closing
from pathlib import Path
import os
import secrets
import tempfile

with tempfile.TemporaryDirectory() as tmp:
    os.environ.update(DATA_DIR=tmp, FRONTEND_DIST=str(Path(tmp) / "dist"),
                      PUBLIC_BASE_URL="https://studio.example.test",
                      JWT_SECRET=secrets.token_hex(32), INITIAL_ADMIN_PASSWORD=secrets.token_urlsafe(24))
    dist = Path(os.environ["FRONTEND_DIST"])
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("studio", encoding="utf-8")
    from fastapi.testclient import TestClient
    from database import init_db, get_db
    from main import app
    with TestClient(app) as client:
        assert client.get("/").text == "studio"
        routes = client.get("/openapi.json").json()["paths"]
        for route in ("/api/generate/video", "/api/generate/image", "/api/auth/login"):
            assert route in routes
        for prefix in ("/api/product-studio", "/api/product-video"):
            assert not any(route.startswith(prefix) for route in routes)
            assert client.get(prefix + "/jobs").status_code == 404
        assert client.get("/api/auth/linuxdo/config").json()["enabled"] is False
        with closing(get_db()) as db, db:
            assert db.execute("SELECT count(*) FROM providers").fetchone()[0] == 0
            db.execute("UPDATE system_settings SET value='true' WHERE key='allow_registration'")
            db.execute("UPDATE system_settings SET value='false' WHERE key='require_invite_code'")
        init_db()
        with closing(get_db()) as db:
            vals = dict(db.execute("SELECT key,value FROM system_settings WHERE key IN ('allow_registration','require_invite_code')"))
            assert vals == {"allow_registration":"true","require_invite_code":"false"}
        assert not any(route.startswith("/api/credit/") for route in routes)
        assert client.get("/api/credit/tiers").status_code == 404
print("PASS: fresh install, active/retired routes, persisted settings, no payment API")
