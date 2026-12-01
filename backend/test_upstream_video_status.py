"""Run: python -m unittest test_upstream_video_status -v (no network)."""
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import provider_router as router


class VideoStatusTests(unittest.IsolatedAsyncioTestCase):
    async def poll(self, response=None, provider=True):
        db = MagicMock()
        db.cursor.return_value.fetchone.return_value = (
            {"base_url": "https://upstream.test/v1", "api_key": "test-key"}
            if provider else None
        )
        client = AsyncMock()
        client.__aenter__.return_value = client
        if isinstance(response, Exception):
            client.get.side_effect = response
        else:
            client.get.return_value = response
        with patch.object(router, "get_db", return_value=db), \
             patch.object(router.httpx, "AsyncClient", return_value=client):
            return await router.poll_video_upstream(1, "video_test")

    async def test_permanent_http_errors_stop_polling(self):
        for code in (400, 401, 403, 404, 410, 422):
            with self.subTest(code=code):
                result = await self.poll(httpx.Response(code, json={"error": {"message": "unavailable"}}))
                self.assertEqual(result["status"], "failed")
                self.assertIn(str(code), result["error"])
                self.assertEqual(result["progress"], 0)

    async def test_transient_errors_can_retry_with_worker_deadline(self):
        for response in (httpx.Response(503), httpx.Response(429),
                         httpx.ReadTimeout("timeout"), httpx.Response(200, text="invalid"),
                         httpx.Response(200, json=[])):
            self.assertEqual((await self.poll(response))["status"], "processing")

    async def test_missing_provider_has_terminal_shape(self):
        result = await self.poll(provider=False)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["progress"], 0)

    async def test_completed_requires_url(self):
        result = await self.poll(httpx.Response(200, json={"status": "completed", "video": None}))
        self.assertEqual(result["status"], "failed")
        result = await self.poll(httpx.Response(200, json={"status": "done", "video": {"url": "/videos/test.mp4"}}))
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["url"], "https://upstream.test/videos/test.mp4")

    async def test_terminal_states_and_malformed_progress(self):
        for status in ("error", "failed", "cancelled", "canceled", "expired"):
            result = await self.poll(httpx.Response(200, json={"status": status, "progress": "invalid"}))
            self.assertEqual(result["status"], "failed")
            self.assertEqual(result["progress"], 0)
        result = await self.poll(httpx.Response(200, json={"status": "processing", "progress": None}))
        self.assertEqual(result["status"], "processing")
        self.assertIsInstance(result["progress"], int)


if __name__ == "__main__":
    unittest.main()
