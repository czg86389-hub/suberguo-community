"""Run: python test_editor_upload.py. Real FFmpeg, synthetic clips and temporary DB only."""
import io
import os
import secrets
import subprocess
import tempfile
from unittest.mock import patch
from contextlib import closing, redirect_stdout
from pathlib import Path


def run(args):
    result = subprocess.run(args, capture_output=True, timeout=90)
    assert result.returncode == 0, result.stderr[-600:].decode(errors="replace")
    return result.stdout


with tempfile.TemporaryDirectory(prefix="suberguo-editor-upload-") as temporary:
    os.environ["DATA_DIR"] = temporary
    os.environ["JWT_SECRET"] = "test-only-" + secrets.token_hex(32)
    from database import get_db, init_db
    from config import MEDIA_DIR
    from auth import create_access_token
    from fastapi.testclient import TestClient
    from routes.editor_routes import probe_video_file
    import main

    with redirect_stdout(io.StringIO()):
        init_db()
    with closing(get_db()) as c, c:
        c.execute("DELETE FROM users")
        c.execute("""INSERT INTO users(id,username,password_hash,role,last_reset_date)
            VALUES(1,'synthetic-editor','test-only','user',date('now'))""")
    client = TestClient(main.app)
    headers = {"Authorization": "Bearer " + create_access_token({"sub": "1"})}
    uploaded = []
    for name, color, size, duration, audio in [
        ("1.mp4", "red", "160x90", 0.8, False),
        ("2.mp4", "blue", "90x160", 1.2, True),
    ]:
        source = Path(temporary) / name
        cmd = ["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c={color}:s={size}:r=30:d={duration}"]
        if audio:
            cmd += ["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}", "-c:a", "aac"]
        cmd += ["-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "-t", str(duration), str(source)]
        run(cmd)
        response = client.post("/api/editor/upload", headers=headers, files={"file": (name, source.read_bytes(), "video/mp4")})
        assert response.status_code == 200, response.text
        item = response.json()
        assert abs(item["duration"] - duration) < 0.05
        uploaded.append({"video_url": item["url"], "start_time": 0, "end_time": item["duration"], "title": name})

    # No /trim call: whole uploaded files go straight into the existing merge endpoint.
    response = client.post("/api/editor/merge", headers=headers, json={"clips": uploaded, "aspect_ratio": "auto", "title": "Synthetic direct-upload check"})
    assert response.status_code == 200, response.text
    task_id = response.json()["task_id"]
    result = client.get("/api/editor/tasks/" + task_id, headers=headers).json()
    assert result["status"] == "completed", result.get("error_message")
    output = MEDIA_DIR / result["result_url"].split("/")[-1]
    info = probe_video_file(output)
    assert (info["width"], info["height"]) == (160, 90)
    assert abs(info["duration"] - 2.0) < 0.25, info
    assert info["has_audio"]
    for second, channel in [(0.2, 0), (1.4, 2)]:
        pixel = run(["ffmpeg", "-v", "error", "-ss", str(second), "-i", str(output), "-vf", "scale=1:1", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        assert len(pixel) == 3 and pixel[channel] > 2 * max(v for i, v in enumerate(pixel) if i != channel), pixel
    assert client.post("/api/editor/upload", files={"file": ("1.mp4", b"test", "video/mp4")}).status_code in (401, 403)
    assert client.post("/api/editor/upload", headers=headers, files={"file": ("test.exe", b"test", "application/octet-stream")}).status_code == 400
    assert client.get("/api/editor/tasks/" + task_id).status_code in (401, 403)

    # Gallery keeps real, cached covers, including older videos that have no JPG yet.
    source = MEDIA_DIR / uploaded[0]["video_url"].split("/")[-1]
    source_bytes = source.read_bytes()
    ranged = client.get(uploaded[0]['video_url'], headers={'Range': 'bytes=0-99'})
    assert ranged.status_code == 206 and ranged.content == source_bytes[:100]
    assert ranged.headers['accept-ranges'] == 'bytes'
    assert client.head(uploaded[0]['video_url']).headers['content-type'] == 'video/mp4'
    poster = source.with_suffix(".jpg")
    poster.unlink(missing_ok=True)
    with closing(get_db()) as c, c:
        c.execute("""INSERT INTO users(id,username,password_hash,role,last_reset_date)
            VALUES(2,'synthetic-other','test-only','user',date('now'))""")
        for identifier, uid, kind, status in [
            ('legacy', 1, 'video', 'completed'), ('other', 2, 'video', 'completed'),
            ('queued', 1, 'video', 'pending'), ('image', 1, 'image', 'completed')]:
            c.execute("""INSERT INTO tasks(id,user_id,type,model,prompt,status,result_url)
                VALUES (?,?,?,'fixture','Synthetic video',?,?)""",
                (identifier, uid, kind, status, uploaded[0]['video_url']))
    response = client.get('/api/editor/my-videos', headers=headers)
    assert response.status_code == 200, response.text
    gallery = response.json()
    assert {item['id'] for item in gallery} == {'legacy', task_id}
    legacy = next(item for item in gallery if item['id'] == 'legacy')
    assert legacy['poster_url'] == '/api/media/' + poster.name
    assert poster.read_bytes().startswith(b'\xff\xd8')
    assert source.read_bytes() == source_bytes, 'Thumbnail extraction must not modify the original video'
    cover_response = client.get(legacy['poster_url'])
    assert cover_response.status_code == 200 and cover_response.headers['content-type'] == 'image/jpeg'
    mtime = poster.stat().st_mtime_ns
    with patch('routes.editor_routes.subprocess.run', side_effect=AssertionError('Cached gallery must not start FFmpeg')):
        assert client.get('/api/editor/my-videos', headers=headers).status_code == 200
    assert poster.stat().st_mtime_ns == mtime
    info = client.post('/api/editor/probe', headers=headers, json={'video_url': uploaded[0]['video_url']})
    assert info.status_code == 200 and info.json()['poster_url'] == legacy['poster_url']
    assert abs(info.json()['duration'] - 0.8) < 0.05
    assert client.post('/api/editor/probe', json={'video_url': uploaded[0]['video_url']}).status_code in (401, 403)

    # A damaged video/failed cover neither breaks other gallery cards nor invents a six-second import.
    (MEDIA_DIR / 'broken.mp4').write_bytes(b'synthetic invalid video')
    with closing(get_db()) as c, c:
        c.execute("""INSERT INTO tasks(id,user_id,type,model,prompt,status,result_url)
            VALUES ('broken',1,'video','fixture','Synthetic broken video','completed','/api/media/broken.mp4')""")
    gallery = client.get('/api/editor/my-videos', headers=headers).json()
    assert next(item for item in gallery if item['id'] == 'broken')['poster_url'] is None
    assert client.post('/api/editor/probe', headers=headers, json={'video_url': '/api/media/broken.mp4'}).status_code == 422
    assert client.post('/api/editor/probe', headers=headers, json={'video_url': '/api/media/missing.mp4'}).status_code == 404
    from routes.editor_routes import generate_video_poster
    timeout_poster = MEDIA_DIR / 'timeout-test.jpg'
    with patch('routes.editor_routes.subprocess.run', side_effect=subprocess.TimeoutExpired('ffmpeg', 5)):
        assert not generate_video_poster(source, timeout_poster)
    assert not timeout_poster.exists() and not list(MEDIA_DIR.glob('.*.jpg'))

    # Free-promotion copy changes no quota or account data.
    from quota import check_and_deduct_quota
    from fastapi import HTTPException
    with closing(get_db()) as c:
        before = tuple(c.execute('SELECT daily_quota,used_quota_today,bonus_quota FROM users WHERE id=1').fetchone())
    try:
        check_and_deduct_quota(1, 1000000)
        raise AssertionError('Quota exhaustion must still be enforced')
    except HTTPException as error:
        assert error.status_code == 402 and '会员' in error.detail
    with closing(get_db()) as c:
        assert tuple(c.execute('SELECT daily_quota,used_quota_today,bonus_quota FROM users WHERE id=1').fetchone()) == before

print("PASS: original whole-video upload/merge and clip order; gallery owner isolation, cached JPEG covers, legacy backfill, intact video bytes, honest invalid-source errors, poster timeout cleanup, unchanged quota accounting and free-promotion copy; synthetic files only.")
