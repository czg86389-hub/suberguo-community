"""Run: python test_user_media_audit.py. Temporary data, no live users or AI calls."""
import io
import json
import os
import secrets
import tempfile
from contextlib import closing, redirect_stdout


with tempfile.TemporaryDirectory(prefix="suberguo-user-media-") as temporary:
    os.environ["DATA_DIR"] = temporary
    os.environ["JWT_SECRET"] = "test-only-" + secrets.token_hex(32)
    from auth import create_access_token
    from database import get_db, init_db
    from fastapi.testclient import TestClient
    import main

    with redirect_stdout(io.StringIO()):
        init_db()
    with closing(get_db()) as conn, conn:
        conn.execute("DELETE FROM users")
        conn.executemany("""INSERT INTO users(id,username,password_hash,role,last_reset_date)
            VALUES (?,?,'test-only',?,date('now'))""", [
            (1, "synthetic-admin", "admin"), (2, "synthetic-one", "user"),
            (3, "synthetic-two", "user"), (4, "synthetic-empty", "user")])
        for uid in (2, 3):
            for kind in ("image", "video"):
                for n, status in enumerate(["pending", "processing", "completed", "failed", "cancelled"]):
                    conn.execute("""INSERT INTO tasks(id,user_id,type,model,prompt,parameters,status,
                        progress,result_url,error_message,quota_spent,created_at)
                        VALUES (?,?,?,'fixture','Synthetic prompt',?,?,?,?,?,1,?)""", (
                        f"{uid}-{kind}-{n}", uid, kind,
                        json.dumps({"reference_image": "/api/media/reference.png", "aspect_ratio": "9:16"}),
                        status, 37 if status == "processing" else 100,
                        f"/api/media/{uid}-{kind}.mp4" if status == "completed" else None,
                        "Synthetic error" if status == "failed" else None,
                        f"2026-09-13 08:00:0{n}"))
    client = TestClient(main.app)  # No lifespan: generation workers never start.
    headers = lambda uid: {"Authorization": "Bearer " + create_access_token({"sub": str(uid)})}
    for uid in (2, 3):
        for kind in ("image", "video"):
            all_items = []
            for page in (1, 2, 3):
                params = {"user_id": uid, "type": kind, "page": page, "page_size": 2}
                response = client.get("/api/admin/tasks", headers=headers(1), params=params)
                assert response.status_code == 200, response.text
                assert response.headers["cache-control"] == "no-store"
                data = response.json()
                assert (data["total"], data["page"], data["page_size"]) == (5, page, 2)
                assert len(data["items"]) == (2 if page < 3 else 1)
                assert all(t["user_id"] == uid and t["type"] == kind for t in data["items"])
                assert all(t["has_reference_image"] and "reference_image" not in t["parameters"] for t in data["items"])
                all_items.extend(data["items"])
            assert [t["id"] for t in all_items] == [f"{uid}-{kind}-{i}" for i in range(4, -1, -1)]
            assert {t["status"] for t in all_items} == {"pending", "processing", "completed", "failed", "cancelled"}
            for denied in ({}, headers(uid), {"Authorization": "Bearer " + create_access_token({"sub": str(uid), "role": "admin"})}):
                assert client.get("/api/admin/tasks", params=params, headers=denied).status_code in (401, 403)
    for kind in ("image", "video"):
        data = client.get("/api/admin/tasks", headers=headers(1), params={"user_id": 4, "type": kind}).json()
        assert data["total"] == 0 and data["items"] == []
    for params in ({"page": 0}, {"page_size": 101}, {"user_id": "2 OR 1=1"}):
        assert client.get("/api/admin/tasks", headers=headers(1), params=params).status_code == 422
    for uid in (2, 3, 4):
        response = client.get("/api/editor/my-videos", headers=headers(uid))
        assert response.status_code == 200
        assert [t["id"] for t in response.json()] == ([f"{uid}-video-2"] if uid != 4 else [])
    assert client.get("/api/editor/my-videos").status_code in (401, 403)

print("PASS: admin-only per-user image/video filtering, all statuses, ordering/pagination, empty accounts, reference sanitization, private cache and account-isolated editor gallery; temporary synthetic data only.")
