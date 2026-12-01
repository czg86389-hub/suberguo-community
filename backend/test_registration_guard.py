"""Run: python test_registration_guard.py. Temporary data; all upstream requests mocked."""
import io
import json
import os
import secrets
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import httpx


def check(response, status=200):
    assert response.status_code == status, (response.status_code, status, response.text[:250])
    return response.json()


with tempfile.TemporaryDirectory(prefix="suberguo-registration-") as temporary:
    os.environ["DATA_DIR"] = temporary
    os.environ["JWT_SECRET"] = "test-only-" + secrets.token_hex(32)
    from database import init_db, get_db
    from auth import create_access_token, get_password_hash
    from fastapi.testclient import TestClient
    import main
    import registration_guard as guard
    from routes import auth_routes

    with redirect_stdout(io.StringIO()):
        init_db()
    password = "synthetic-password-only"
    with closing(get_db()) as c, c:
        c.execute("DELETE FROM users")
        c.execute("DELETE FROM providers")
        c.execute("INSERT INTO users(id, username, password_hash, role, daily_quota, last_reset_date) VALUES (1, 'synthetic-admin', ?, 'admin', 100, date('now'))", (get_password_hash(password),))
    @main.app.middleware("http")
    async def synthetic_peer(request, call_next):
        request.scope["client"] = (request.headers.get("x-test-peer", "127.0.0.1"), 12345)
        return await call_next(request)

    client = TestClient(main.app, base_url="https://testserver")
    admin = {"Authorization": "Bearer " + create_access_token({"sub": "1"}), "cf-connecting-ip": "192.0.2.1"}
    config_path = Path(temporary) / "turnstile.json"
    config_path.write_text(json.dumps({"site_key": "synthetic-site", "secret_key": "synthetic-secret", "hostnames": ["testserver"]}))
    public = check(client.get("/api/auth/registration-config"))
    assert public == {"site_key": "synthetic-site", "human_verification_required": True, "require_invite_code": True, "allow_registration": False}
    assert "no-store" in client.get("/api/auth/registration-config").headers["cache-control"]
    invitations = check(client.post("/api/admin/invitations/generate", headers=admin, json={"count": 8, "batch_name": "synthetic-only", "max_uses": 1, "reward_quota": 7}))
    codes = invitations["codes"]
    rows = check(client.get("/api/admin/invitations/list", headers=admin))
    assert rows["total"] == 8 and rows["stats"]["total_active"] == 8
    assert check(client.get("/api/admin/invitations/export-raw", headers=admin))["count"] == 8
    assert client.get("/api/admin/invitations/list").status_code in (401, 403)
    used = set()
    upstream_calls = []
    lock = threading.Lock()

    class ChallengeClient:
        def __init__(self, *args, **kwargs):
            assert kwargs.get("timeout") == 10.0 and kwargs.get("verify", True) is True
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def post(self, url, data):
            assert url == "https://challenges.cloudflare.com/turnstile/v0/siteverify"
            assert data["secret"] == "synthetic-secret"
            token = data["response"]
            with lock:
                upstream_calls.append(dict(data))
                repeated = token in used
                used.add(token)
            if token == "timeout":
                raise httpx.ReadTimeout("synthetic timeout")
            if token == "malformed":
                return httpx.Response(200, request=httpx.Request("POST", url), content=b"not-json")
            result = {"success": not repeated and token != "invalid", "hostname": "testserver", "action": "register", "challenge_ts": datetime.now(timezone.utc).isoformat()}
            if token == "wrong-host": result["hostname"] = "elsewhere.invalid"
            if token == "wrong-action": result["action"] = "login"
            if token == "expired": result["challenge_ts"] = (datetime.now(timezone.utc) - timedelta(minutes=6)).isoformat()
            if token == "future": result["challenge_ts"] = (datetime.now(timezone.utc) + timedelta(minutes=6)).isoformat()
            return httpx.Response(200, request=httpx.Request("POST", url), json=result)

    def snapshot():
        with closing(get_db()) as c:
            return tuple(c.execute(q).fetchone()[0] for q in ("SELECT COUNT(*) FROM users", "SELECT SUM(used_count) FROM invitation_codes", "SELECT COUNT(*) FROM invitation_code_uses"))

    def register(token, *, code=None, username=None, ip="192.0.2.10"):
        return client.post("/api/auth/register", headers={"cf-connecting-ip": ip}, json={
            "username": username or "synthetic-" + secrets.token_hex(5), "password": password,
            "invite_code": code or codes[0], "turnstile_token": token,
        })

    with patch.object(guard.httpx, "Client", ChallengeClient):
        initial = snapshot()
        for i, (token, status) in enumerate([(None, 400), ("invalid", 400), ("wrong-host", 400), ("wrong-action", 400), ("expired", 400), ("future", 400), ("timeout", 503), ("malformed", 503)]):
            check(register(token, ip=f"192.0.2.{20+i}"), status)
            assert snapshot() == initial, "Failed verification must not create users or consume invites"
        config_path.rename(config_path.with_suffix(".disabled"))
        check(register("without-configuration", ip="192.0.2.39"), 503)
        config_path.with_suffix(".disabled").rename(config_path)
        assert snapshot() == initial

        successful = check(register("valid-once", code=codes[0], username="synthetic-member"))
        assert successful["user"]["is_vip"] is True
        assert successful["user"]["vip_remaining_seconds"] > 0
        member = {"Authorization": "Bearer " + successful["access_token"], "cf-connecting-ip": "192.0.2.10"}
        check(client.get("/api/admin/invitations/list", headers=member), 403)
        check(client.get("/api/auth/me", headers=member))
        check(register("valid-once", code=codes[1], ip="192.0.2.11"), 400)  # Provider's single-use contract.
        check(register("used-code", code=codes[0], ip="192.0.2.12"), 400)
        check(register("wrong-code", code="SYNTHETIC-NO-SUCH-INVITE", ip="192.0.2.13"), 400)
        check(register("duplicate-name", code=codes[1], username="synthetic-member", ip="192.0.2.14"), 400)
        assert snapshot() == (2, 1, 1)
        with closing(get_db()) as c:
            event = c.execute("SELECT method, ip FROM login_events WHERE user_id=?", (successful["user"]["id"],)).fetchone()
            assert tuple(event) == ("register", "192.0.2.10")

        # Failed SQL must roll back BOTH the new account and invitation consumption.
        with closing(get_db()) as c, c:
            c.execute("CREATE TRIGGER synthetic_fail_usage BEFORE INSERT ON invitation_code_uses BEGIN SELECT RAISE(ABORT, 'synthetic'); END")
        failing_client = TestClient(main.app, base_url="https://testserver", raise_server_exceptions=False)
        response = failing_client.post("/api/auth/register", headers={"cf-connecting-ip": "192.0.2.40"}, json={"username": "synthetic-rollback", "password": password, "invite_code": codes[1], "turnstile_token": "rollback"})
        assert response.status_code == 500 and snapshot() == (2, 1, 1)
        failing_client.close()
        with closing(get_db()) as c, c:
            c.execute("DROP TRIGGER synthetic_fail_usage")

        # Simultaneous redemption from different IPs: one single-use code creates exactly one account.
        def competing(i):
            return register(f"compete-{i}", code=codes[1], ip=f"198.51.100.{i+1}").status_code
        with ThreadPoolExecutor(max_workers=4) as pool:
            statuses = list(pool.map(competing, range(4)))
        assert sorted(statuses) == [200, 400, 400, 400] and snapshot() == (3, 2, 2), statuses

        for i in range(guard.ATTEMPT_LIMIT):
            check(register(None, ip="203.0.113.10"), 400)
        throttled = register(None, ip="203.0.113.10")
        check(throttled, 429)
        assert int(throttled.headers["retry-after"]) > 0
        # New browser/client instances do not reset the database-backed limit.
        another = TestClient(main.app, base_url="https://testserver")
        check(another.post("/api/auth/register", headers={"cf-connecting-ip": "203.0.113.10"}, json={"username": "synthetic-new", "password": password}), 429)
        another.close()
        with patch.object(guard.time, "time", return_value=time.time() + guard.ATTEMPT_WINDOW + 1):
            check(register(None, ip="203.0.113.10"), 400)

        for i in range(guard.ATTEMPT_LIMIT):
            check(register(None, ip=f"2001:db8:1:1::{i+1}"), 400)
        check(register(None, ip="2001:db8:1:1::999"), 429)
        spoof_client = TestClient(main.app, headers={"x-test-peer": "203.0.113.80"})
        for i in range(guard.ATTEMPT_LIMIT):
            check(spoof_client.post("/api/auth/register", headers={"cf-connecting-ip": f"198.51.100.{90+i}", "x-forwarded-for": f"198.51.100.{90+i}"}, json={"username": "synthetic-spoof", "password": password}), 400)
        check(spoof_client.post("/api/auth/register", headers={"cf-connecting-ip": "192.0.2.255"}, json={"username": "synthetic-spoof", "password": password}), 429)
        spoof_client.close()

        # A registration cap and a disabled/free-registration policy still apply after verification.
        with closing(get_db()) as c, c:
            c.execute("UPDATE system_settings SET value='3' WHERE key='max_registered_users'")
        check(register("user-cap", code=codes[2], ip="192.0.2.60"), 403)
        assert snapshot() == (3, 2, 2)
        with closing(get_db()) as c, c:
            c.execute("UPDATE system_settings SET value='0' WHERE key='max_registered_users'")
            c.execute("UPDATE system_settings SET value='false' WHERE key='require_invite_code'")
        check(register("closed-free", ip="192.0.2.61"), 403)
        assert snapshot() == (3, 2, 2)
        # Normal login never depends on Turnstile, including from a rate-limited registration IP.
        count = len(upstream_calls)
        check(client.post("/api/auth/login", headers={"cf-connecting-ip": "203.0.113.10"}, json={"username": "synthetic-member", "password": password}))
        assert len(upstream_calls) == count

    # An unlinked OAuth identity must not bypass invitation + human verification, even if free signup is enabled.
    with closing(get_db()) as c, c:
        c.execute("UPDATE system_settings SET value='true' WHERE key IN ('allow_registration', 'require_invite_code')")
    class OAuthClient:
        def __init__(self, *a, **k): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): pass
        async def post(self, *a, **k): return httpx.Response(200, json={"access_token": "synthetic"})
        async def get(self, *a, **k): return httpx.Response(200, json={"id": 999, "username": "synthetic-unlinked"})
    cfg = {"enabled": True, "client_id": "synthetic", "client_secret": "synthetic", "redirect_uri": "https://testserver/callback"}
    with patch.object(auth_routes, "get_linuxdo_config", return_value=cfg), patch.object(auth_routes.httpx, "AsyncClient", OAuthClient):
        from urllib.parse import parse_qs, urlsplit
        response = client.get("/api/auth/linuxdo/login", follow_redirects=False)
        state = parse_qs(urlsplit(response.headers["location"]).query)["state"][0]
        response = client.get("/api/auth/callback/linuxdo?code=synthetic&state=" + state, follow_redirects=False)
        assert "linuxdo_register=1" in response.headers["location"] and "temp_token=" in response.headers["location"]
        assert "?token=" not in response.headers["location"]
        assert snapshot() == (3, 2, 2)
    client.close()

print("PASS: invitation API preserved; required/expired/replayed/foreign-action challenge checks; fail-closed service; atomic invite redemption/rollback; persistent concurrent IPv4/IPv6 rate limits; normal login and linuxdo invite signup supported.")
