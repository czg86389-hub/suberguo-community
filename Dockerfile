FROM node:22-alpine AS frontend
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build && node check-admin-frontend.cjs && node check-editor-audit.cjs

FROM python:3.12-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=frontend /ui/dist/ /app/frontend/dist/
ENV HOST=0.0.0.0 PORT=18200 DATA_DIR=/app/data FRONTEND_DIST=/app/frontend/dist
EXPOSE 18200
CMD ["python", "main.py"]
