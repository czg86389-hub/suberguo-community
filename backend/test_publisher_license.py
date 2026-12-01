# -*- coding: utf-8 -*-
"""授权模块离线测试：临时数据库，不触碰生产数据。运行：python test_publisher_license.py"""
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

TMP = tempfile.mkdtemp(prefix="publisher-license-test-")
os.environ["DATA_DIR"] = TMP
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import database  # noqa: E402
import publisher_license as pl  # noqa: E402
from auth import get_password_hash  # noqa: E402
from routes.auth_routes import router as auth_router  # noqa: E402

app = FastAPI()
app.include_router(auth_router)
app.include_router(pl.router)
client = TestClient(app)
DEV_A, DEV_B, DEV_C = "a" * 32, "b" * 32, "c" * 32


def make_user(username, role="user"):
    with database.get_db() as c:
        c.execute("INSERT INTO users(username,password_hash,role,last_reset_date) VALUES(?,?,?,?)",
                  (username, get_password_hash("secret-123"), role, "2026-01-01"))
        return c.execute("SELECT id FROM users WHERE username=?", (username,)).fetchone()[0]


def login(username):
    r = client.post("/api/auth/login", json={"username": username, "password": "secret-123"})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["access_token"]}


def checkin(headers, device=DEV_A, accounts=(), name="PC"):
    return client.post("/api/publisher/checkin", headers=headers,
                       json={"device_id": device, "device_name": name, "client_version": "2.1", "accounts": list(accounts)})


class LicenseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        database.init_db()
        pl.init_publisher_tables()
        with database.get_db() as c:
            c.execute("""
            INSERT OR IGNORE INTO providers (id, name, base_url, api_key, supported_models, priority, is_active, is_admin_only)
            VALUES (1, 'Grok2API Official Gateway', 'https://grok2api.example.com/v1', 'test_key', '["grok-chat-fast", "grok-4.5-high"]', 1, 1, 0)
            """)
        cls.admin_id = make_user("boss", "admin")
        cls.admin = login("boss")
        cls.merchant_id = make_user("merchant")
        cls.merchant = login("merchant")

    def test_01_unlicensed_user_is_denied_and_logged(self):
        r = checkin(self.merchant)
        self.assertEqual(r.status_code, 403)
        self.assertIn("尚未开通", r.json()["detail"])
        detail = client.get(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin)
        self.assertEqual(detail.status_code, 404)
        self.assertEqual(client.get("/api/publisher/status", headers=self.merchant).json()["licensed"], False)

    def test_02_merchant_cannot_use_admin_endpoints(self):
        self.assertEqual(client.get("/api/admin/publisher/licenses", headers=self.merchant).status_code, 403)
        self.assertEqual(client.get("/api/admin/publisher/licenses").status_code, 401)

    def test_03_grant_then_limits_enforced(self):
        r = client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin,
                       json={"max_accounts": 2, "max_devices": 1, "expires_at": "2099-12-31", "plan": "basic", "notes": "测试商家"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["expires_at"], "2099-12-31T23:59:59Z")
        ok = checkin(self.merchant, DEV_A, ["@Shop_One", "shop_two"], name="Office PC")
        self.assertEqual(ok.status_code, 200, ok.text)
        lic = ok.json()["license"]
        self.assertEqual((lic["accounts_used"], lic["devices_used"], lic["max_accounts"]), (2, 1, 2))
        # 第二台电脑超限
        r = checkin(self.merchant, DEV_B, ["shop_one"])
        self.assertEqual(r.status_code, 403)
        self.assertIn("电脑数量已达上限", r.json()["detail"])
        # 第三个账号超限（即使已有账号重复签到也不报错）
        self.assertEqual(checkin(self.merchant, DEV_A, ["shop_one", "shop_two"]).status_code, 200)
        r = checkin(self.merchant, DEV_A, ["shop_three"])
        self.assertEqual(r.status_code, 403)
        self.assertIn("@shop_three", r.json()["detail"])
        # 释放一个名额后可以换账号
        self.assertEqual(client.delete(f"/api/admin/publisher/licenses/{self.merchant_id}/accounts/shop_two", headers=self.admin).status_code, 200)
        self.assertEqual(checkin(self.merchant, DEV_A, ["shop_three"]).status_code, 200)
        # 解绑旧电脑后新电脑可登记；封锁后永久拒绝
        self.assertEqual(client.delete(f"/api/admin/publisher/licenses/{self.merchant_id}/devices/{DEV_A}", headers=self.admin).status_code, 200)
        self.assertEqual(checkin(self.merchant, DEV_B, ["shop_one"]).status_code, 200)
        self.assertEqual(client.delete(f"/api/admin/publisher/licenses/{self.merchant_id}/devices/{DEV_B}?block=true", headers=self.admin).status_code, 200)
        r = checkin(self.merchant, DEV_B, ["shop_one"])
        self.assertEqual(r.status_code, 403)
        self.assertIn("撤销", r.json()["detail"])
        self.assertEqual(checkin(self.merchant, DEV_C, ["shop_one"]).status_code, 200)  # 封锁的不占名额

    def test_04_disable_expire_extend(self):
        client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin, json={"enabled": False})
        r = checkin(self.merchant, DEV_C, ["shop_one"])
        self.assertEqual(r.status_code, 403)
        self.assertIn("停用", r.json()["detail"])
        client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin, json={"enabled": True, "expires_at": "2020-01-01"})
        r = checkin(self.merchant, DEV_C, ["shop_one"])
        self.assertEqual(r.status_code, 403)
        self.assertIn("到期", r.json()["detail"])
        r = client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin, json={"extend_days": 30})
        expires = datetime.fromisoformat(r.json()["expires_at"].replace("Z", "+00:00"))
        self.assertGreater(expires, datetime.now(timezone.utc) + timedelta(days=29))
        self.assertEqual(checkin(self.merchant, DEV_C, ["shop_one"]).status_code, 200)
        r = client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin, json={"clear_expiry": True})
        self.assertIsNone(r.json()["expires_at"])
        self.assertEqual(client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin, json={"expires_at": "next week"}).status_code, 422)
        rows = client.get("/api/admin/publisher/licenses", headers=self.admin).json()
        self.assertEqual([x["username"] for x in rows if x["user_id"] == self.merchant_id], ["merchant"])
        detail = client.get(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin).json()
        self.assertTrue(any(k["result"] == "denied" for k in detail["checkins"]))
        self.assertTrue(any(k["result"] == "admin_update" for k in detail["checkins"]))

    def test_05_admin_gets_implicit_license_and_validation(self):
        self.assertEqual(checkin(self.admin, DEV_A, ["any_handle"]).status_code, 200)
        self.assertEqual(checkin(self.merchant, "zz", []).status_code, 422)
        self.assertEqual(checkin(self.merchant, DEV_C, ["bad handle!"]).status_code, 422)
        self.assertEqual(client.get("/api/admin/publisher/users?q=merch", headers=self.admin).json()[0]["username"], "merchant")
        page = client.get("/publisher-admin")
        self.assertEqual(page.status_code, 200)
        self.assertIn("授权管理", page.text)
        self.assertEqual(client.put("/api/admin/publisher/licenses/999999", headers=self.admin, json={"enabled": True}).status_code, 404)

    def test_06_hashtags_require_license_and_cache_results(self):
        calls = []

        async def fake_model(provider, model, system, user_text):
            calls.append((model, user_text))
            return {"category": "Furniture", "hashtags": ["#TikTokShop", "tiktokmademebuyit", "home decor", "sofa", "sofa", "living_room", "x"]}

        original = pl.MODEL_CALL
        pl.MODEL_CALL = fake_model
        try:
            body = {"product_name": "Green Sofa", "document_text": "Product Name: Green Sofa\nMain Color: Green", "color": "Green", "count": 6}
            nobody = make_user("nobody")
            self.assertEqual(client.post("/api/publisher/hashtags", headers=login("nobody"), json=body).status_code, 403)
            client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin, json={"enabled": True, "clear_expiry": True})
            r = client.post("/api/publisher/hashtags", headers=self.merchant, json=body)
            self.assertEqual(r.status_code, 200, r.text)
            self.assertEqual(r.json()["hashtags"], ["TikTokShop", "tiktokmademebuyit", "homedecor", "sofa", "living_room"])
            self.assertEqual((r.json()["cached"], r.json()["category"], r.json()["model"]), (False, "Furniture", pl.HASHTAG_MODEL))
            self.assertIn("Green Sofa", calls[0][1])
            again = client.post("/api/publisher/hashtags", headers=self.merchant, json=body)
            self.assertTrue(again.json()["cached"])
            self.assertEqual(len(calls), 1)
            client.post("/api/publisher/hashtags", headers=self.merchant, json={**body, "refresh": True})
            self.assertEqual(len(calls), 2)
            client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin, json={"enabled": False})
            self.assertEqual(client.post("/api/publisher/hashtags", headers=self.merchant, json=body).status_code, 403)
            client.put(f"/api/admin/publisher/licenses/{self.merchant_id}", headers=self.admin, json={"enabled": True})

            async def bad_model(provider, model, system, user_text):
                return {"hashtags": ["??", "!!"]}
            pl.MODEL_CALL = bad_model
            r = client.post("/api/publisher/hashtags", headers=self.merchant, json={**body, "product_name": "Other Chair"})
            self.assertEqual(r.status_code, 502)
            self.assertEqual(client.post("/api/publisher/hashtags", headers=self.merchant, json={**body, "count": 99}).status_code, 422)
            self.assertEqual(client.post("/api/publisher/hashtags", headers=self.merchant, json={**body, "model": "made-up"}).status_code, 422)
            pl.MODEL_CALL = fake_model
            r = client.post("/api/publisher/hashtags", headers=self.merchant, json={**body, "model": "grok-4.5-high"})
            self.assertEqual((r.status_code, r.json()["model"], r.json()["cached"]), (200, "grok-4.5-high", False))
            self.assertEqual(calls[-1][0], "grok-4.5-high")
            models = client.get("/api/publisher/models", headers=self.merchant).json()
            self.assertEqual(models["default"], pl.HASHTAG_MODEL)
            self.assertEqual(models["models"][0]["id"], pl.HASHTAG_MODEL)
            self.assertIn("grok-chat-fast", [m["id"] for m in models["models"]])
            self.assertIn("grok-4.5-high", [m["id"] for m in models["models"]])
        finally:
            pl.MODEL_CALL = original


if __name__ == "__main__":
    unittest.main(verbosity=2)
