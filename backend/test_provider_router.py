"""Run with: python -m unittest test_provider_router -v. No network or quota usage."""
import json
import unittest
from unittest.mock import AsyncMock, patch

import httpx
import provider_router as router


class ImageRoutingTests(unittest.IsolatedAsyncioTestCase):
    async def test_selected_model_reference_and_time_budgets(self):
        for model, reference, timeout in [
            ("grok-imagine-image-2.0", "data:image/png;base64,dGVzdA==", 120.0),
            ("grok-imagine-image-2.0", None, 45.0),
            ("gpt-image-2", "data:image/png;base64,dGVzdA==", 120.0),
            ("gpt-image-2", None, 120.0),
        ]:
            with self.subTest(model=model, reference=bool(reference)):
                client = AsyncMock()
                client.__aenter__.return_value = client
                client.post.return_value = httpx.Response(200, json={"data": [{"url": "https://upstream.test/result.jpg"}]})
                with patch.object(router.httpx, "AsyncClient", return_value=client) as factory, \
                     patch.object(router, "download_and_save_media", AsyncMock(return_value="/api/media/test.jpg")):
                    result = await router._execute_provider_image_call(
                        {"id": 1, "name": "test", "base_url": "https://upstream.test/v1", "api_key": "test-key"},
                        model, "make the square green", image_data_uri=reference, task_id="test",
                    )
                args, kwargs = client.post.call_args
                expected_payload_model = "grok-imagine-image-edit" if (reference and "grok" in model) else model
                self.assertEqual((kwargs.get("data") or kwargs["json"])["model"], expected_payload_model)
                self.assertEqual(factory.call_args.kwargs["timeout"], timeout)
                if "files" in kwargs:
                    self.assertEqual(kwargs["files"]["image"][1], b"test")
                elif reference:
                    self.assertEqual(kwargs["json"]["image"]["url"], reference)
                self.assertEqual(result["actual_model"], model)

    async def test_successful_grok_edit_never_invokes_gpt_fallback(self):
        result = {"result_url": "/api/media/test.jpg", "provider_id": 1, "actual_model": "grok-imagine-image-2.0"}
        with patch.object(router, "get_provider_for_model", AsyncMock(return_value={"id": 1})) as select, \
             patch.object(router, "_execute_provider_image_call", AsyncMock(return_value=result)) as execute:
            actual = await router.generate_image_upstream("test", "grok-imagine-image-2.0", "green square", reference_image="data:image/png;base64,dGVzdA==")
        self.assertEqual(actual, result)
        select.assert_awaited_once_with("grok-imagine-image-edit")
        execute.assert_awaited_once()
        self.assertEqual(execute.await_args.kwargs["model"], "grok-imagine-image-edit")


if __name__ == "__main__":
    unittest.main()
