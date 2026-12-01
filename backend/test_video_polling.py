"""Isolated worker regression checks: python -m unittest test_video_polling -v."""
import asyncio
import importlib.util
import sqlite3
import sys
import tempfile
import types
import unittest
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch


spec = importlib.util.spec_from_file_location("video_worker_under_test", Path(__file__).with_name("tasks_worker.py"))
worker = importlib.util.module_from_spec(spec)
with patch.dict(sys.modules, {
    "database": types.SimpleNamespace(get_db=None),
    "quota": types.SimpleNamespace(refund_quota=None),
    "provider_router": types.SimpleNamespace(poll_video_upstream=None, download_and_save_media=None),
}):
    spec.loader.exec_module(worker)


class VideoPollingTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "test.db"
        worker.get_db = self.connect
        worker.refund_quota = Mock()
        worker.poll_video_upstream = AsyncMock(return_value={"status": "processing"})
        worker.download_and_save_media = AsyncMock(return_value="/api/media/saved.mp4")
        config_patch = patch.dict(sys.modules, {"config": types.SimpleNamespace(MEDIA_DIR=Path(self.directory.name))})
        config_patch.start()
        self.addCleanup(config_patch.stop)
        with closing(self.connect()) as db:
            db.execute("""CREATE TABLE tasks (
                id TEXT PRIMARY KEY, type TEXT DEFAULT 'video', model TEXT DEFAULT 'grok-imagine-video',
                status TEXT DEFAULT 'processing', progress INTEGER DEFAULT 20,
                upstream_provider_id INTEGER DEFAULT 1, upstream_task_id TEXT DEFAULT 'upstream',
                user_id INTEGER DEFAULT 7, quota_spent INTEGER DEFAULT 5,
                created_at TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                result_url TEXT, error_message TEXT)""")

    def connect(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        return db

    def task(self, name="one", age=0):
        created = (datetime.now(timezone.utc) - timedelta(seconds=age)).replace(tzinfo=None).isoformat(" ")
        with closing(self.connect()) as db, db:
            db.execute("INSERT INTO tasks(id, created_at) VALUES(?,?)", (name, created))
        return self.row(name)

    def row(self, name="one"):
        with closing(self.connect()) as db:
            return dict(db.execute("SELECT * FROM tasks WHERE id=?", (name,)).fetchone())

    async def test_timeout_uses_creation_time_and_refunds_only_once(self):
        task = self.task(age=901)
        await worker._poll_video_task(task)
        await worker._poll_video_task(task)  # A stale worker snapshot cannot refund twice.
        self.assertEqual(self.row()["status"], "failed")
        worker.poll_video_upstream.assert_not_awaited()
        worker.refund_quota.assert_called_once_with(7, 5)

    async def test_cancel_during_poll_is_never_overwritten(self):
        for status in ("processing", "failed", "completed"):
            with self.subTest(status=status):
                task = self.task(status)
                async def poll(*args):
                    with closing(self.connect()) as db, db:
                        db.execute("UPDATE tasks SET status='cancelled' WHERE id=?", (status,))
                    return {"status": status, "url": "https://example.test/video.mp4"}
                worker.poll_video_upstream.side_effect = poll
                await worker._poll_video_task(task)
                self.assertEqual(self.row(status)["status"], "cancelled")
                self.assertIsNone(self.row(status)["result_url"])
        worker.refund_quota.assert_not_called()

    async def test_download_failure_retries_and_missing_url_fails(self):
        task = self.task()
        worker.poll_video_upstream.return_value = {"status": "completed", "url": "https://example.test/video.mp4"}
        worker.download_and_save_media.side_effect = OSError("temporary download failure")
        with self.assertRaises(OSError):
            await worker._poll_video_task(task)
        self.assertEqual(self.row()["status"], "processing")
        worker.refund_quota.assert_not_called()
        worker.poll_video_upstream.return_value = {"status": "completed"}
        await worker._poll_video_task(task)
        self.assertEqual(self.row()["status"], "failed")
        worker.refund_quota.assert_called_once_with(7, 5)

    async def test_missing_or_invalid_progress_and_success(self):
        task = self.task()
        for progress in (None, "invalid", float("inf")):
            worker.poll_video_upstream.return_value = {"status": "processing", "progress": progress}
            await worker._poll_video_task(task)
            self.assertEqual(self.row()["status"], "processing")
        worker.poll_video_upstream.return_value = {"status": "completed", "url": "https://example.test/video.mp4"}
        await worker._poll_video_task(task)
        self.assertEqual((self.row()["status"], self.row()["progress"]), ("completed", 100))
        self.assertEqual(self.row()["result_url"], "/api/media/saved.mp4")

    async def test_failure_without_progress_is_terminal(self):
        task = self.task()
        worker.poll_video_upstream.return_value = {"status": "failed", "error": "provider missing"}
        await worker._poll_video_task(task)
        self.assertEqual(self.row()["error_message"], "provider missing")
        worker.refund_quota.assert_called_once_with(7, 5)

    async def test_other_workers_are_untouched(self):
        for model, upstream in (("veo-3", "veo_one"),):
            task = self.task(model, age=10000)
            task.update(model=model, upstream_task_id=upstream)
            await worker._poll_video_task(task)
            self.assertEqual(self.row(model)["status"], "processing")
        worker.poll_video_upstream.assert_not_awaited()
        worker.refund_quota.assert_not_called()

    async def test_one_bad_task_does_not_block_other_tasks(self):
        self.task("bad")
        self.task("good")
        worker.poll_video_upstream.side_effect = [RuntimeError("broken response"), {"status": "processing", "progress": 75}]
        with patch.object(worker.asyncio, "sleep", side_effect=asyncio.CancelledError):
            with self.assertRaises(asyncio.CancelledError):
                await worker.video_poller_loop()
        self.assertEqual(self.row("bad")["status"], "processing")
        self.assertEqual(self.row("good")["progress"], 75)


if __name__ == "__main__":
    unittest.main()
