# Suberguo AI Studio · 社区版

可自托管的 AI 创作工作台。用同一套账户管理 AI 对话、图像和视频生成、作品收藏与视频剪辑。项目使用 FastAPI、SQLite、React、TypeScript 和 FFmpeg；不附带模型、API Key 或公共算力。

## 界面预览

以下截图展示三个创作界面。截图来自旧版部署；社区版已移除顶部导航中的「产品成片」，可选模型取决于你配置的上游服务。

### AI 对话

![AI 对话：左侧切换历史会话，右侧显示模型回复](docs/screenshots/ai-chat.png)

### 图片工坊

![图片工坊：输入提示词、选择画幅后预览生成的图片](docs/screenshots/image-studio.png)

### 视频工坊

![视频工坊：设置参考图、时长和画幅，预览生成的视频](docs/screenshots/video-studio.png)

## 用 Docker Compose 启动

```sh
git clone https://github.com/czg86389-hub/suberguo-community.git
cd suberguo-community
cp .env.example .env
```

在本地编辑 `.env`：用 `python -c "import secrets; print(secrets.token_hex(32))"` 生成 `JWT_SECRET`，另为 `INITIAL_ADMIN_PASSWORD` 设置独立密码（12–72 个 UTF-8 字节）。不要提交该文件。首次启动创建管理员，以后修改此变量不会重置已有账户。

```sh
docker compose up -d --build
```

打开 <http://localhost:18200>，用配置的管理员账号登录，在管理后台添加你自己的兼容模型服务、支持的模型和 API Key。新安装默认关闭普通注册。对外提供服务时，请在反向代理上启用 HTTPS；Compose 默认仅监听本机。备份 `data/` 时请按敏感数据处理：其中含账号、配置和媒体。

## 功能与可选集成

- **对话和媒体生成**：按上游支持的模型进行对话、生图、图片编辑和视频生成；可查看任务状态、管理作品或收藏。
- **视频剪辑**：用 FFmpeg 裁剪、拼接视频，调整音轨并导出。
- **账号与管理**：用户、邀请码、用量、卡密、公告和模型通道管理均可在后台配置。
- **开放注册前**：在数据目录创建私有的 `turnstile.json`，设置自己的 `site_key`、`secret_key` 和允许注册的域名列表 `hostnames`；请勿提交此文件。
- **LINUX DO Connect**：使用自己的应用凭据，回调为 `https://你的域名/api/auth/callback/linuxdo`；未配置时不显示登录入口。

## 本地开发与验证

后端需要 Python 3.12 和可在 PATH 找到的 FFmpeg/ffprobe。在项目根目录创建虚拟环境并安装 `pip install -r backend/requirements.txt`。把上述环境变量设置到当前进程；在兼容 POSIX 的 shell 中也可执行 `set -a; . ./.env; set +a`（变量值按 shell 规则引用）。然后运行 `python backend/main.py`。

前端需要 Node.js 22。在 `frontend/` 运行 `npm ci && npm run dev`，打开 Vite 输出的地址；开发服务器会把 API 请求转发到本机后端。运行 `npm run build` 可生成供后端提供的前端资源。

运行 `python scripts/check.py` 可使用临时数据库和模拟上游执行后端回归检查，无需真实凭据。运行前先安装后端依赖，并确保 FFmpeg 与 ffprobe 可用。

## 社区致谢

感谢 [LINUX DO](https://linux.do/) 社区的开放交流。本项目认可社区的分享精神，欢迎佬友通过 [GitHub Issues](https://github.com/czg86389-hub/suberguo-community/issues) 提交使用反馈。Suberguo 是独立社区项目，不代表 LINUX DO 官方。

## 许可

项目代码采用 [MIT 许可证](LICENSE)。第三方依赖遵循各自的许可证。
