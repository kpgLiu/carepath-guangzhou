# FastAPI 后端

在项目根目录运行 `python3 scripts/provision-local-postgres.py` 可在既有本地 PostgreSQL Unix socket 上创建四个项目专用库。若已有连接配置，按 `.env.example` 创建本地 `.env`，使用项目专用的数据库与角色。需要支持 PostgreSQL 16 的客户端和服务器。配置独立的随机 `APP_AUTH_SECRET`，它用于令牌与联系方式保护，日后轮换需要迁移加密资料并吊销会话。实际配置文件需以 0600 保存。

在 `backend/` 运行：

```sh
uv sync --locked
uv run --locked alembic upgrade head
uv run --locked uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

- `GET /health` 检查进程。 `GET /ready` 检查数据库连接。公共和后台 API 各自也提供这两条路径。
- 开发环境可看 `/docs` 和 `/admin/docs`。规格分别位于 `/api/v1/openapi.json` 和 `/api/admin/v1/openapi.json`。预发和生产默认关闭交互文档。
- 开发者用 `.local/mail/` 下的私有邮件文件测试个人账号验证。部署时配置 `APP_SMTP_*`，具体收件地址必须由注册人填写。验证码 10 分钟有效，邮件测试优先用合成地址。
- 在受控终端执行 `uv run --locked python -m app.auth.cli create-admin 管理员邮箱`，设置密码并验证认证器。首次登录使用下一枚动态验证码。管理员与用户会话分别使用自己的 Cookie。预发和生产使用 HTTPS。
- 定期运行 `uv run --locked python -m app.auth.cli prune-expired` 清理过期验证挑战、限流窗口和会话。业务数据删除走软删除仓储。

测试命令从 `backend/` 执行。选择明确隔离的测试库。

```sh
set -a
source ../.local/test.env
set +a
uv run --locked alembic upgrade head
uv run --locked alembic check
uv run --locked pytest -q
```

预发反向代理配置在 `deploy/nginx/carepath.conf.template`。将应用构建产物、TLS 证书路径和两个域名替换为部署环境的值，从 Nginx 的 `http` 上下文加载，保持 `APP_PUBLIC_ORIGIN` 和 `APP_ADMIN_ORIGIN` 与实际浏览器来源一致。后端只监听代理可达的私网或本机地址，并仅信任所用代理的转发头。保留各环境独立的配置、数据库、密钥和邮件服务设置。

本地备份恢复演练从项目根目录运行。它只读取集成库、插入一个合成审计标记，并将备份恢复到自动命名的临时库。成功或失败后都会清理临时库；运行者需具备本地建库权限。

```sh
set -a
source .local/integration.env
set +a
(cd backend && uv run --locked alembic upgrade head)
python3 scripts/verify-postgres-backup.py
```
