"""Run: python test_admin_access.py. Temporary data only; no live accounts or model calls."""
import asyncio
import base64
import io
import json
import os
import secrets
import sqlite3
import tempfile
from contextlib import closing, redirect_stdout
from pathlib import Path
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit


def check(response, code=200):
    assert response.status_code == code, (response.status_code, code, response.text[:300])
    return response


with tempfile.TemporaryDirectory(prefix="suberguo-admin-check-") as temporary:
    os.environ["PUBLIC_BASE_URL"] = "https://studio.example.test"
    os.environ["DATA_DIR"] = temporary
    os.environ["JWT_SECRET"] = "test-only-" + secrets.token_hex(32)
    from config import DB_PATH, MEDIA_DIR
    from database import init_db, get_db
    from auth import create_access_token, get_password_hash

    # Start from a pre-feature schema, with existing users, to exercise a real migration.
    password = "synthetic-password-123"
    hashed = get_password_hash(password)
    with sqlite3.connect(str(DB_PATH)) as conn:
        conn.execute("""CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', daily_quota INTEGER NOT NULL DEFAULT 100,
            used_quota_today INTEGER NOT NULL DEFAULT 0, last_reset_date TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP)""")
        conn.executemany("""INSERT INTO users (id, username, password_hash, role, last_reset_date)
            VALUES (?, ?, ?, ?, date('now'))""",
            [(1, "synthetic_admin", hashed, "admin"), (2, "synthetic_member", hashed, "user"),
             (3, "synthetic_other", hashed, "user")])
    with redirect_stdout(io.StringIO()):
        init_db()
        init_db()
    with closing(get_db()) as conn, conn:
        assert conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 3
        assert conn.execute("SELECT is_banned, auth_version FROM users WHERE id=2").fetchone()[:] == (0, 0)
        assert conn.execute("SELECT password_hash FROM users WHERE id=2").fetchone()[0] == hashed
        conn.execute("UPDATE system_settings SET value='true' WHERE key='allow_registration'")
        conn.execute("UPDATE system_settings SET value='false' WHERE key='require_invite_code'")
        conn.execute("UPDATE system_settings SET value='0' WHERE key='max_registered_users'")
        conn.execute("UPDATE users SET linuxdo_id='42' WHERE id=3")
        for uid in (2, 3):
            conn.execute("""INSERT INTO chat_conversations (id,user_id,title,system_role,model)
                VALUES (?,?,'Synthetic saved conversation','general','fixture-model')""", (f"conv{uid}", uid))
        conn.executemany("""INSERT INTO chat_messages(id,conversation_id,role,content,attachments,created_at)
            VALUES (?,'conv2',?,?,?,'2026-09-01 12:00:00')""", [
                ("message1", "user", "SYNTHETIC_ONLY <script>alert(1)</script>",
                 json.dumps([{"original_name": "fixture.txt", "stored_filename": "../../private",
                              "parsed_text": "ATTACHMENT_NOT_IN_AUDIT_LOG", "file_size": 12}])),
                ("message2", "assistant", "Synthetic answer, never a real user message.", None),
                ("message3", "user", "Synthetic second question.", "{broken"),
            ])
        conn.execute("""INSERT INTO chat_messages(id,conversation_id,role,content)
            VALUES ('other_message','conv3','user','Synthetic other member')""")

    import main
    from fastapi.testclient import TestClient
    from fastapi import HTTPException
    from access_control import normalize_ip, ensure_account_active
    from routes import generation_routes as generation, auth_routes

    # Test-only transport fixture. Production never reads this header.
    @main.app.middleware("http")
    async def synthetic_peer(request, call_next):
        request.scope["client"] = (request.headers.get("x-test-peer", "198.51.100.10"), 42000)
        return await call_next(request)

    client = TestClient(main.app, base_url="https://testserver")
    # No lifespan context: background queue workers are not started by this test.
    admin_login = check(client.post("/api/auth/login", json={"username": "synthetic_admin", "password": password})).json()
    admin = {"Authorization": "Bearer " + admin_login["access_token"]}
    member_login = check(client.post("/api/auth/login", json={"username": "synthetic_member", "password": password},
                                    headers={"x-test-peer": "192.0.2.20", "x-forwarded-for": "8.8.8.8", "cf-connecting-ip": "8.8.4.4"})).json()
    member = {"Authorization": "Bearer " + member_login["access_token"], "x-test-peer": "192.0.2.20"}
    other = {"Authorization": "Bearer " + create_access_token({"sub": "3"}), "x-test-peer": "192.0.2.30"}
    forged_role = {"Authorization": "Bearer " + create_access_token({"sub": "2", "role": "admin"})}
    for path in ["/api/admin/users", "/api/admin/tasks", "/api/admin/users/2/conversations",
                 "/api/admin/conversations/conv2/messages", "/api/admin/users/2/logins",
                 "/api/admin/tasks/picture/reference", "/api/admin/ip-bans", "/api/admin/access/events",
                 "/api/admin/access/context"]:
        assert client.get(path).status_code in (401, 403), path
        check(client.get(path, headers=member), 403)
        assert client.get(path, headers=forged_role).status_code in (401, 403)
    for method, path, body in [
        ("put", "/api/admin/users/2/ban", {"banned": True, "reason": "fixture"}),
        ("post", "/api/admin/ip-bans", {"ip": "192.0.2.30", "reason": "fixture"}),
        ("delete", "/api/admin/ip-bans/192.0.2.30", None),
    ]:
        check(client.request(method, path, json=body, headers=member), 403)

    users = check(client.get("/api/admin/users", headers=admin)).json()
    assert next(u for u in users if u["id"] == 2)["last_login_ip"] == "192.0.2.20"
    assert all("password_hash" not in u and "auth_version" not in u for u in users)
    login_log = check(client.get("/api/admin/users/2/logins", headers=admin))
    assert login_log.headers["cache-control"] == "no-store"
    assert login_log.json()["total"] == 1 and login_log.json()["items"][0]["ip_source"] == "socket"
    for _ in range(2):
        check(client.post("/api/auth/heartbeat", headers=member))
    assert check(client.get("/api/admin/users/2/logins", headers=admin)).json()["total"] == 1
    check(client.get("/api/admin/users/999/logins", headers=admin), 404)
    check(client.get("/api/admin/users/2/logins?page=0", headers=admin), 422)
    check(client.get("/api/admin/users/2/logins?page_size=101", headers=admin), 422)
    assert normalize_ip("::ffff:192.0.2.20") == "192.0.2.20"
    assert normalize_ip("2001:0db8:0000::1") == "2001:db8::1"
    for value in ("unknown", "1.2.3.4, 5.6.7.8", "fe80::1%eth0", "192.0.2.0/24"):
        assert normalize_ip(value) is None
    ctx = check(client.get("/api/admin/access/context", headers={**admin, "x-test-peer": "127.0.0.1", "cf-connecting-ip": "2001:db8::10"})).json()
    assert ctx["ip"] == "2001:db8::10" and ctx["ip_source"] == "cloudflare"
    ctx = check(client.get("/api/admin/access/context", headers={**admin, "x-test-peer": "127.0.0.1", "cf-connecting-ip": "invalid", "x-forwarded-for": "8.8.8.8"})).json()
    assert ctx["ip"] is None
    assert "proxy_headers=False" in Path(main.__file__).read_text()

    conversations = check(client.get("/api/admin/users/2/conversations?page_size=1", headers=admin)).json()
    assert conversations["total"] == 1 and conversations["items"][0]["message_count"] == 3
    assert check(client.get("/api/admin/users/2/conversations?search=not-found", headers=admin)).json()["total"] == 0
    messages = check(client.get("/api/admin/conversations/conv2/messages?page_size=1", headers=admin)).json()
    assert messages["total"] == 3 and messages["items"][0]["id"] == "message1"
    assert "stored_filename" not in messages["items"][0]["attachments"][0]
    assert "parsed_text" not in messages["items"][0]["attachments"][0]
    assert check(client.get("/api/admin/conversations/conv2/messages?page_size=1&page=2", headers=admin)).json()["items"][0]["id"] == "message2"
    assert check(client.get("/api/admin/conversations/conv2/messages?page_size=1&page=3", headers=admin)).json()["items"][0]["attachments"] == []
    check(client.get("/api/admin/conversations/missing/messages", headers=admin), 404)
    check(client.get("/api/chat/conversations/conv2/messages", headers=other), 404)
    check(client.delete("/api/chat/conversations/conv2", headers=other), 404)
    check(client.post("/api/chat/stream", headers=other, json={"conversation_id": "conv2", "message": "not permitted"}), 404)
    assert len(check(client.get("/api/chat/conversations/conv2/messages", headers=member)).json()) == 3

    from PIL import Image
    sample = io.BytesIO()
    Image.new("RGB", (1, 1)).save(sample, format="PNG")
    png = sample.getvalue()
    (MEDIA_DIR / "fixture.png").write_bytes(png)
    refs = {
        "picture": "/api/media/fixture.png",
        "video": "data:image/png;base64," + base64.b64encode(png).decode(),
        "fullurl": "https://studio.example.test/api/media/fixture.png",
        "none": None, "missing": "/api/media/missing.png",
        "traversal": "/api/media/%2e%2e/private.png",
        "fileurl": "file:///etc/passwd",
        "remote": "https://tracker.example/track.png",
        "remote2": "//studio.example.test/api/media/fixture.png",
        "svg": "data:image/svg+xml;base64," + base64.b64encode(b"<svg></svg>").decode(),
        "fakepng": "data:image/png;base64," + base64.b64encode(b"<html>not an image</html>").decode(),
        "wrongtype": "data:image/jpeg;base64," + base64.b64encode(png).decode(),
        "corrupt": "data:image/png;base64,abc",
        "oversized": "data:image/png;base64," + "A" * (28 * 1024 * 1024),
    }
    outside = Path(temporary) / "outside.png"
    outside.write_bytes(png)
    try:
        (MEDIA_DIR / "symlink.png").symlink_to(outside)
    except OSError as exc:
        if getattr(exc, "winerror", None) != 1314:
            raise
    else:
        refs["symlink"] = "/api/media/symlink.png"
    with closing(get_db()) as conn, conn:
        for name, reference in refs.items():
            conn.execute("""INSERT INTO tasks(id,user_id,type,model,prompt,parameters,status)
                VALUES (?,2,?,'fixture','Synthetic prompt',?,'completed')""",
                (name, "video" if name == "video" else "image", json.dumps({"reference_image": reference, "aspect_ratio": "1:1"})))
    for name in ("picture", "video", "fullurl"):
        result = check(client.get("/api/admin/tasks/" + name + "/reference", headers=admin))
        assert result.content == png and result.headers["content-type"] == "image/png"
        assert result.headers["cache-control"] == "no-store" and result.headers["x-content-type-options"] == "nosniff"
    for name in refs:
        if name not in {"picture", "video", "fullurl"}:
            check(client.get("/api/admin/tasks/" + name + "/reference", headers=admin),
                  404 if name == "none" else 410 if name == "missing" else 413 if name == "oversized" else 422)
    task_list = check(client.get("/api/admin/tasks?user_id=2", headers=admin)).json()["items"]
    assert all("reference_image" not in t["parameters"] for t in task_list)
    assert next(t for t in task_list if t["id"] == "picture")["has_reference_image"]
    assert not next(t for t in task_list if t["id"] == "none")["has_reference_image"]

    # Bans are independent, protect administrators, and invalidate previously issued tokens.
    check(client.put("/api/admin/users/1/ban", headers=admin, json={"banned": True, "reason": "fixture"}), 400)
    check(client.put("/api/admin/users/999/ban", headers=admin, json={"banned": True, "reason": "fixture"}), 404)
    check(client.put("/api/admin/users/2/ban", headers=admin, json={"banned": True, "reason": "  "}), 422)
    check(client.put("/api/admin/users/2/ban", headers=admin, json={"banned": True, "reason": "Synthetic account test"}))
    check(client.get("/api/auth/me", headers=member), 403)
    check(client.post("/api/auth/login", json={"username": "synthetic_member", "password": password}), 403)
    check(client.put("/api/admin/users/2/role", headers=admin, json={"role": "admin"}), 400)
    check(client.post("/api/generate/image", headers=member, json={"prompt": "never submit"}), 403)
    check(client.post("/api/generate/video", headers=member, json={"prompt": "never submit"}), 403)
    for call in [
        lambda: ensure_account_active(2),
        lambda: asyncio.run(generation.generate_image(generation.ImageGenRequest(prompt="fixture"), generation.BackgroundTasks(), {"id": 2})),
        lambda: asyncio.run(generation.generate_video(generation.VideoGenRequest(prompt="fixture"), {"id": 2})),
    ]:
        try:
            call()
        except HTTPException as exc:
            assert exc.status_code == 403
        else:
            raise AssertionError("Banned internal worker was allowed to submit")

    for ip, code in [("198.51.100.10", 400), ("127.0.0.1", 400), ("::1", 400), ("::ffff:127.0.0.1", 400),
                     ("0.0.0.0", 400), ("224.0.0.1", 400), ("192.0.2.0/24", 422), ("invalid", 422)]:
        check(client.post("/api/admin/ip-bans", headers=admin, json={"ip": ip, "reason": "fixture"}), code)
    check(client.post("/api/admin/ip-bans", headers=admin, json={"ip": "192.0.2.20", "reason": "   "}), 422)
    check(client.post("/api/admin/ip-bans", headers=admin, json={"ip": "::ffff:192.0.2.20", "reason": "Synthetic IP test"}))
    assert check(client.get("/api/admin/ip-bans", headers=admin)).json()["items"][0]["ip"] == "192.0.2.20"
    for path in ("/api/generate/models", "/api/chat/models", "/api/auth/me", "/api/media/fixture.png", "/api/auth/linuxdo/config"):
        check(client.get(path, headers={**member, "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "1.1.1.1"}), 403)
        check(client.get(path, headers={"x-test-peer": "127.0.0.1", "cf-connecting-ip": "192.0.2.20"}), 403)
    check(client.post("/api/auth/register", headers=member, json={"username": "no_registration", "password": password}), 403)
    check(client.get("/api/auth/linuxdo/login", headers=member), 403)
    check(client.get("/api/auth/callback/linuxdo?code=fixture&state=fixture", headers=member), 403)
    check(client.delete("/api/admin/ip-bans/192.0.2.20", headers=admin))
    check(client.get("/api/auth/me", headers=member), 403)  # IP unban does not unban account.
    check(client.put("/api/admin/users/2/ban", headers=admin, json={"banned": False}))
    check(client.get("/api/auth/me", headers=member), 401)  # Old token remains revoked.
    fresh = check(client.post("/api/auth/login", headers={"x-test-peer": "192.0.2.20"}, json={"username": "synthetic_member", "password": password})).json()
    member["Authorization"] = "Bearer " + fresh["access_token"]
    check(client.get("/api/auth/me", headers=member))
    check(client.post("/api/admin/ip-bans", headers=admin, json={"ip": "2001:0db8::20", "reason": "IPv6 fixture"}))
    check(client.get("/api/auth/me", headers={**member, "x-test-peer": "2001:db8::20"}), 403)
    check(client.delete("/api/admin/ip-bans/2001%3Adb8%3A%3A20", headers=admin))
    check(client.get("/api/auth/me", headers={**member, "x-test-peer": "2001:db8::20"}))

    # This file checks login attribution; the full challenge/invitation contract has its own test.
    with patch.object(auth_routes, "verify_registration"):
        registered = check(client.post("/api/auth/register", headers={"x-test-peer": "192.0.2.40"},
                                       json={"username": "synthetic_registered", "password": password, "turnstile_token": "fixture"})).json()
    logins = check(client.get("/api/admin/users/" + str(registered["user"]["id"]) + "/logins", headers=admin)).json()
    assert logins["items"][0]["method"] == "register" and logins["items"][0]["ip"] == "192.0.2.40"

    with closing(get_db()) as c, c:
        c.execute("UPDATE users SET vip_expires_at=datetime('now','+2 days') WHERE id=2")
    # Only mocked generation. Preserve existing failure/refund and ambiguous-request semantics.
    with closing(get_db()) as conn:
        used_before = conn.execute("SELECT used_quota_today FROM users WHERE id=2").fetchone()[0]
    with patch.object(generation, "create_video_upstream", new=AsyncMock(side_effect=HTTPException(502, "synthetic upstream error"))):
        check(client.post("/api/generate/video", headers=member, json={"prompt": "Synthetic failed video", "reference_image": "/api/media/fixture.png"}), 502)
    with closing(get_db()) as conn:
        assert conn.execute("SELECT id FROM tasks WHERE prompt='Synthetic failed video'").fetchone() is None
        assert conn.execute("SELECT used_quota_today FROM users WHERE id=2").fetchone()[0] == used_before
    with patch.object(generation, "generate_image_upstream", new=AsyncMock(return_value={"result_url": "/api/media/fixture.png", "provider_id": 1})):
        check(client.post("/api/generate/image", headers=member, json={"prompt": "Synthetic image", "reference_image": "/api/media/fixture.png"}))
    with patch.object(generation, "create_video_upstream", new=AsyncMock(return_value={"upstream_task_id": "fixture-upstream", "provider_id": 1})):
        check(client.post("/api/generate/video", headers=member, json={"prompt": "Synthetic video", "reference_image": "/api/media/fixture.png"}))

    # OAuth state, account/IP restrictions and successful-login auditing without contacting the IdP.
    import httpx
    oauth_calls = []
    class FakeOAuth:
        def __init__(self, *args, **kwargs):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, *args):
            pass
        async def post(self, *args, **kwargs):
            oauth_calls.append("post")
            return httpx.Response(200, json={"access_token": "synthetic-idp-token"})
        async def get(self, *args, **kwargs):
            oauth_calls.append("get")
            return httpx.Response(200, json={"id": 42, "username": "synthetic_other"})
    fake_config = {"enabled": True, "client_id": "fixture", "client_secret": "fixture", "redirect_uri": "https://testserver/callback"}
    with patch.object(auth_routes, "get_linuxdo_config", return_value=fake_config), patch.object(auth_routes.httpx, "AsyncClient", FakeOAuth):
        bad = check(client.get("/api/auth/callback/linuxdo?code=fixture&state=fixture", follow_redirects=False), 307)
        assert "oauth_error" in bad.headers["location"] and not oauth_calls
        begin = check(client.get("/api/auth/linuxdo/login", follow_redirects=False), 307)
        state = parse_qs(urlsplit(begin.headers["location"]).query)["state"][0]
        assert "secure" in begin.headers["set-cookie"].lower()
        check(client.put("/api/admin/users/3/ban", headers=admin, json={"banned": True, "reason": "OAuth fixture"}))
        bad = check(client.get("/api/auth/callback/linuxdo?code=fixture&state=" + state, follow_redirects=False), 307)
        assert "oauth_error" in bad.headers["location"] and "token=" not in bad.headers["location"]
        check(client.put("/api/admin/users/3/ban", headers=admin, json={"banned": False}))
        good = check(client.get("/api/auth/callback/linuxdo?code=fixture&state=" + state,
                                headers={"x-test-peer": "127.0.0.1", "cf-connecting-ip": "192.0.2.30"}, follow_redirects=False), 307)
        assert "token=" in good.headers["location"]
        assert client.cookies.get("linuxdo_oauth_state") is None
    login = check(client.get("/api/admin/users/3/logins", headers=admin)).json()["items"][0]
    assert login["ip"] == "192.0.2.30" and login["method"] == "linuxdo"

    events = check(client.get("/api/admin/access/events?page_size=100", headers=admin)).json()["items"]
    assert {"account.ban", "account.unban", "ip.ban", "ip.unban", "messages.view", "logins.view", "reference.view"} <= {e["action"] for e in events}
    serialized = json.dumps(events)
    assert "SYNTHETIC_ONLY" not in serialized and "ATTACHMENT_NOT_IN_AUDIT_LOG" not in serialized and password not in serialized
    assert check(client.get("/api/admin/access/events?page_size=1&page=2", headers=admin)).json()["items"][0]["id"] < events[0]["id"]
    check(client.delete("/api/chat/conversations/conv2", headers=member))
    check(client.get("/api/admin/conversations/conv2/messages", headers=admin), 404)
    with closing(get_db()) as conn:
        assert conn.execute("SELECT COUNT(*) FROM chat_messages WHERE conversation_id='conv2'").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM chat_messages WHERE conversation_id='conv3'").fetchone()[0] == 1
    client.close()
    print("PASS: migration preservation, admin-only reads/writes, chat ownership/pagination, reference validation,")
    print("login IP trust boundary, IPv4/IPv6 bans, token revocation, OAuth/register/password paths,")
    print("internal generation blocking, unchanged generation/refund behavior and metadata-only audit records.")
