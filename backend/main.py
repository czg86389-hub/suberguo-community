import os
import asyncio
from pathlib import Path
from contextlib import asynccontextmanager
from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from config import PORT, HOST, BASE_DIR
from database import init_db
from tasks_worker import video_poller_loop
from routes.auth_routes import router as auth_router
from routes.generation_routes import router as generation_router
from routes.gallery_routes import router as gallery_router
from routes.admin_routes import router as admin_router
from routes.admin_access_routes import router as admin_access_router
from access_control import require_allowed_ip
from routes.media_routes import router as media_router
from routes.chat_routes import router as chat_router
from routes.cdk_routes import router as cdk_router
from routes.editor_routes import router as editor_router
from routes.invitation_routes import router as invitation_router
from routes.message_routes import router as message_router
from publisher_license import router as publisher_router, init_publisher_tables

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    init_db()
    init_publisher_tables()
    # No image background coroutine survives process restart; avoid permanent spinners.
    from database import get_db
    from quota import refund_quota
    conn = get_db()
    interrupted = conn.execute("SELECT id, user_id, quota_spent FROM tasks WHERE type='image' AND model LIKE '%muse%' AND status='processing'").fetchall()
    for row in interrupted:
        changed = conn.execute("UPDATE tasks SET status='failed', error_message='服务重启中断了图片任务，请重新提交', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='processing'", (row['id'],)).rowcount
        conn.commit()
        if changed:
            refund_quota(row['user_id'], row['quota_spent'])
    conn.close()
    poller_task = asyncio.create_task(video_poller_loop())
    yield
    # Shutdown
    poller_task.cancel()
    await asyncio.gather(poller_task, return_exceptions=True)

app = FastAPI(title="suberguo AI Studio", version="1.0.0", lifespan=lifespan,
              dependencies=[Depends(require_allowed_ip)])

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=[x.strip() for x in os.getenv("CORS_ORIGINS", "").split(",") if x.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# API Routers
app.include_router(auth_router)
app.include_router(chat_router)
app.include_router(generation_router)
app.include_router(gallery_router)
app.include_router(admin_router)
app.include_router(admin_access_router)
app.include_router(media_router)
app.include_router(cdk_router)
app.include_router(editor_router)
app.include_router(invitation_router)
app.include_router(message_router)
app.include_router(publisher_router)

# Publisher Admin HTML Page Direct Endpoint (guaranteed priority over SPA fallback)
@app.get("/publisher-admin", include_in_schema=False)
def serve_publisher_admin():
    admin_html = Path(__file__).parent / "publisher_admin.html"
    if admin_html.exists():
        return FileResponse(admin_html, media_type="text/html", headers={"Cache-Control": "no-store"})
    raise HTTPException(status_code=404, detail="Publisher admin page not found")

# Frontend Static Assets
frontend_dist = Path(os.getenv("FRONTEND_DIST", BASE_DIR.parent / "frontend" / "dist")).resolve()
if frontend_dist.exists():
    app.mount("/assets", StaticFiles(directory=str(frontend_dist / "assets")), name="assets")

    @app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def serve_spa(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(404)
        file_path = (frontend_dist / full_path).resolve()
        if not file_path.is_relative_to(frontend_dist):
            raise HTTPException(404)
        if file_path.exists() and file_path.is_file():
            return FileResponse(file_path)
        return FileResponse(frontend_dist / "index.html")
else:
    @app.get("/")
    def index():
        return {
            "message": "suberguo AI Studio Backend is running. Frontend build in progress...",
            "docs": "/docs"
        }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host=HOST, port=PORT, reload=False, proxy_headers=False)
