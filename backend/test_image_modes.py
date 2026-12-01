"""Run: python test_image_modes.py. Temporary database and mocked model calls only."""
import asyncio
import io
import json
import os
import secrets
import tempfile
from contextlib import closing, redirect_stdout
from itertools import product
from unittest.mock import AsyncMock, patch

GPT, GROK = "gpt-image-2", "grok-imagine-image-2.0"
KEYS = ("text_to_image_model", "image_to_image_model")


def check(response, status=200):
    assert response.status_code == status, (response.status_code, status, response.text[:250])
    return response.json()


with tempfile.TemporaryDirectory(prefix="suberguo-image-modes-") as temporary:
    os.environ["DATA_DIR"] = temporary
    os.environ["JWT_SECRET"] = "test-only-" + secrets.token_hex(32)
    from database import get_db, init_db
    from auth import create_access_token
    from fastapi import HTTPException
    from fastapi.testclient import TestClient
    from routes import generation_routes as generation
    import provider_router as providers
    import main

    with redirect_stdout(io.StringIO()):
        init_db()
    with closing(get_db()) as c, c:
        # This is the new temporary database, never production accounts/providers.
        c.execute("DELETE FROM users")
        c.execute("DELETE FROM providers")
        c.executemany("""INSERT INTO users(id,username,password_hash,role,daily_quota,last_reset_date)
            VALUES (?,?, 'test-only',?,100000,date('now'))""",
            [(1, "synthetic-admin", "admin"), (2, "synthetic-member", "user")])
        c.execute("UPDATE users SET vip_expires_at=datetime('now','+2 days') WHERE id=2")
        c.executemany("""INSERT INTO providers(id,name,base_url,api_key,supported_models,priority,is_active)
            VALUES (?,?,'https://example.invalid','test-only',?,?,?)""", [
                (10, "video-only", json.dumps(["grok-imagine-video"]), 1, 1),
                (11, "gpt", json.dumps([GPT]), 2, 1),
                (12, "grok-image", json.dumps([GROK]), 3, 1),
                (13, "disabled", json.dumps([GPT, GROK]), 0, 0),
            ])
        c.execute("INSERT OR REPLACE INTO system_settings(key,value) VALUES ('force_image_model',?)", (GROK,))

    client = TestClient(main.app)  # No lifespan: no queue workers or external calls.
    admin = {"Authorization": "Bearer " + create_access_token({"sub": "1"})}
    member = {"Authorization": "Bearer " + create_access_token({"sub": "2"})}

    def settings():
        return check(client.get("/api/admin/settings", headers=admin))

    def update(body):
        check(client.put("/api/admin/settings", headers=admin, json=body))

    original = settings()
    assert all(original[key] == GROK for key in KEYS), "Existing Grok config must be preserved"
    assert providers.image_model_settings({"force_image_model": "none"}) == dict.fromkeys(KEYS, GPT)
    assert providers.image_model_settings({"force_image_model": "unknown"}) == dict.fromkeys(KEYS, GPT)
    assert providers.image_model_settings({KEYS[0]: "unknown", KEYS[1]: GROK}) == dict(zip(KEYS, (GPT, GROK)))
    update({KEYS[0]: GPT})
    assert [settings()[k] for k in KEYS] == [GPT, GROK], "Single-mode changes must not overwrite the other"
    update({KEYS[1]: GPT})
    update({"force_image_model": GROK, KEYS[0]: GPT})
    assert [settings()[k] for k in KEYS] == [GPT, GROK], "Explicit modes override the legacy field"
    update({"force_image_model": GPT})
    assert [settings()[k] for k in KEYS] == [GPT, GPT], "Old clients can still update both together"

    for text_model, edit_model in product((GPT, GROK), repeat=2):
        update(dict(zip(KEYS, (text_model, edit_model))))
        public = check(client.get("/api/generate/models"))
        assert [public[k] for k in KEYS] == [text_model, edit_model]
        assert public["force_image_model"] == text_model
        assert not any("key" in k or "secret" in k for k in public)
        for reference in (None, "", "  ", " /api/media/synthetic-reference.png "):
            cleaned = (reference or "").strip() or None
            mode = "image_to_image" if cleaned else "text_to_image"
            for headers, choice in product((member, admin), (None, GPT, GROK)):
                expected = choice or (edit_model if cleaned else text_model)
                if cleaned and expected == GROK:
                    expected = "grok-imagine-image-edit"
                fake = AsyncMock(return_value={"result_url": "/api/media/synthetic.png", "provider_id": 11, "actual_model": expected})
                body = {"prompt": "Synthetic only", "reference_image": reference}
                if choice is not None:
                    body["model"] = choice
                with patch.object(generation, "generate_image_upstream", fake):
                    result = check(client.post("/api/generate/image", headers=headers, json=body))
                fake.assert_awaited_once()
                assert fake.await_args.kwargs["model"] == expected
                assert fake.await_args.kwargs["reference_image"] == cleaned
                with closing(get_db()) as c:
                    task = dict(c.execute("SELECT * FROM tasks WHERE id=?", (result["task_id"],)).fetchone())
                assert task["model"] == expected and task["status"] == "completed"
                assert json.loads(task["parameters"])["generation_mode"] == mode

    def balances():
        info = generation.get_quota_info(2)
        return tuple(info[k] for k in ("daily_quota", "remaining_quota", "bonus_quota", "used_quota_today"))

    before_quota = balances()
    with closing(get_db()) as c:
        before_tasks = c.execute("SELECT COUNT(*) FROM tasks").fetchone()[0]
    for invalid in ("forged-client-choice", "", "grok-imagine-video"):
        with patch.object(generation, "generate_image_upstream", AsyncMock()) as fake:
            check(client.post("/api/generate/image", headers=member, json={"prompt": "Rejected fixture", "model": invalid}), 422)
            fake.assert_not_called()
    assert balances() == before_quota
    with closing(get_db()) as c:
        assert c.execute("SELECT COUNT(*) FROM tasks").fetchone()[0] == before_tasks

    assert {k: v for k, v in settings().items() if k not in (*KEYS, "force_image_model")} == {
        k: v for k, v in original.items() if k not in (*KEYS, "force_image_model")
    }, "Unrelated settings must remain unchanged"
    for key in KEYS:
        check(client.put("/api/admin/settings", headers=admin, json={key: "grok-imagine-video"}), 422)
        check(client.put("/api/admin/settings", headers=member, json={key: GPT}), 403)
        assert client.put("/api/admin/settings", json={key: GPT}).status_code in (401, 403)
    check(client.get("/api/admin/settings", headers=member), 403)

    assert asyncio.run(providers.get_provider_for_model(GROK))["id"] == 12
    assert asyncio.run(providers.get_provider_for_model(GPT))["id"] == 11
    with closing(get_db()) as c, c:
        c.execute("UPDATE providers SET is_active=0 WHERE id=12")
    try:
        asyncio.run(providers.get_provider_for_model(GROK))
        raise AssertionError("A video-only Grok provider must not handle image generation")
    except HTTPException as exc:
        assert exc.status_code == 400
    with closing(get_db()) as c, c:
        c.execute("UPDATE providers SET is_active=1 WHERE id=12")

    update({KEYS[0]: GROK})
    before_quota = balances()
    failing = AsyncMock(side_effect=HTTPException(status_code=502, detail="Synthetic provider failure"))
    with patch.object(providers, "_execute_provider_image_call", failing):
        failure = check(client.post("/api/generate/image", headers=member, json={"prompt": "Failure fixture"}), 502)
    failing.assert_awaited_once()
    assert failing.await_args.kwargs["model"] == GROK, "Never silently fall back to GPT"
    assert balances() == before_quota, "Failed requests must refund quota"
    with closing(get_db()) as c:
        assert c.execute("SELECT COUNT(*) FROM tasks WHERE status='failed' AND model=?", (GROK,)).fetchone()[0] == 1
    assert "额度已自动返还" in failure["detail"]

print("PASS: 2x2 defaults, both user roles and explicit models, invalid-model rejection before quota/tasks, exact providers, no silent fallback and refunds.")
