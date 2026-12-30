# 本地生产运行手册

本机使用独立的 `carepath_local` PostgreSQL 数据库与角色、FastAPI 生产进程、两个构建过的前端和 Nginx HTTPS。公共站与后台分别使用 `localhost` 和 `127.0.0.1`，各自转发对应 API。监听仅绑定回环地址。HTTPS 会话使用 Secure Cookie，生产模式关闭交互 API 文档。

## 准备

使用 Python 3.13、uv、Node.js 22、PostgreSQL 16 客户端、Nginx 和 OpenSSL。先检查本机已有 PostgreSQL 服务与连接。以下命令默认使用 `/tmp` Unix socket 和 5432 端口，可按实际情况设置 `CAREPATH_PG_SOCKET`、`CAREPATH_PG_PORT`。执行用户需要在该实例中创建项目专用库和角色的权限。

```sh
python3 scripts/provision-local-postgres.py
python3 scripts/local-production.py start --rebuild
```

首次启动安装锁定依赖、构建前端、迁移数据库并生成本机 HTTPS 证书。构建产物就绪后可执行 `python3 scripts/local-production.py start`，用终端 Ctrl+C 停止两项服务。

| 入口 | 地址 |
| --- | --- |
| 用户 Web/H5 | https://localhost:8443 |
| 运营后台 | https://127.0.0.1:8443 |
| 状态检查 | `python3 scripts/local-production.py status` |

使用本地自签证书 `.local/production-runtime/localhost.crt`。命令行健康检查会验证这张证书。浏览器首次访问时需要在测试设备上接受或单独信任此本地证书。私钥、数据库配置、收件箱、数据库备份及运行日志都在被 Git 忽略的 `.local/` 下。

## 就诊支持与模型设置

用户从首页进入对话、就诊卡、科室查询及独自就医清单。首次联网缓存成功后可以离线使用对话常用语、现场回复和手动卡片。管理员登录后进入 [AI 服务设置](https://127.0.0.1:8443/ai-settings) 选择平台、模型及超时。密钥留在后端。详见[配置、回退与合成验收](10-care-support.md)。

## 本机管理员与联调

```sh
set -a
source .local/production.env
set +a
(cd backend && uv run --locked python -m app.auth.cli create-admin admin@example.com)
```

在安全的终端设置密码并用认证器验证一次 TOTP，下一枚动态验证码用于后台登录。前台用户注册的本机验证码写入 `.local/production-mail/`，可用合成邮箱演练。生产密码、邮件和业务资料使用该环境独立配置。本机模拟订金不发生真实扣款。已启用的外部模型可能产生实际调用费用，计入[服务器运行成本](11-public-interest.md)。

## 本地支付和护照功能

- 有偿陪诊在本机使用模拟收银台。陪诊员接单后，患者核对报价并进入收银台。模拟成功、失败、退款及凭证使用单独记录。订金成功由服务器确认，确认后才显示会合点并开放聊天。余款只在费用摘要显示。真实支付渠道、银行卡数据和医疗费代付不在部署范围。
- 护照字段在双签到后由指定陪诊员申请。患者可拒绝，或重新输入账号密码并选择姓名、护照类型和号码尾四位。模拟环境请使用合成资料。授权最长五分钟，受服务截止时间限制。陪诊员每次打开最多显示 15 秒，撤回或服务结束时界面收起并拒绝后续读取。
- 正常续用或恢复无需护照字段的旧值。启用状态依赖本机环境变量和独立密钥。网页受控查看限制选择、复制、长按菜单和打印，系统截图、录屏及外部拍摄仍可发生。完整护照由患者现场出示，影像功能保持关闭。
- 授权字段临时加密存放，撤回、取消和结束时清理。运行时每 30 秒检查到期记录。备份排除载荷表的数据，只保存授权和查看审计所需的记录。

已有环境配置会保留原值。支付和护照字段分别通过 `APP_PAYMENTS_SIMULATION_ENABLED` 与 `APP_PASSPORT_FIELDS_ENABLED` 开启或关闭。各自使用至少 32 个字符的独立本机密钥 `APP_PAYMENTS_SIMULATION_SECRET` 和 `APP_PASSPORT_FIELD_SECRET`。首次配置由初始化脚本生成，调整后重启。两个功能的本机演练实现只在 `local_production` 和测试环境开放。

## 合成验收步骤

1. 在后台新建一个标注为「测试」的医院和院区，填写中英地址、可用状态和默认会合点。再邀请一个合成邮箱，授予陪诊角色并在前台完成验证码注册。
2. 陪诊员在前台关联院区、填写至少一个未来可约时段并提交。后台审核发布。另用一个浏览器会话注册患者账号，按院区找到该档案并发起预约。
3. 免费档案接单后直接确认。测试有偿档案时，患者核对报价并选择本地模拟结果，观察失败重试、确认、凭证和取消退款。浏览器返回页不会自行解锁预约。
4. 双方在预约页签到。陪诊员修改流程并保存，患者在另一会话观察自动更新。各自可选择共享已验证邮箱。需要演练护照字段时，用合成字段走申请、密码确认和撤回。
5. 任一方结束。验证旧页面收起聊天、联系方式与护照字段。患者可查看流程总结，有偿预约的模拟凭证保持可查。

## 备份与恢复验收

```sh
python3 scripts/local-production.py backup
python3 scripts/local-production.py verify-backup
```

备份使用 `pg_dump -Fc`，产物保存在仅当前本机用户可读的 `.local/backups/`。护照临时资料表仅备份表结构。处理真实资料前应制定访问和留存规则。

恢复演练从本地生产库的同一只读快照提取迁移版本、预约、流程模板和审计记录的匿名核对值，并生成一份临时备份。命令将备份还原到随机命名的 `carepath_restore_*` 数据库，核对版本与记录，确认护照临时资料表为空，然后删除临时库和临时备份。演练使用现有 PostgreSQL 本机维护权限创建和清理临时库，日常备份继续使用项目专用数据库角色。恢复已有数据须使用干净的目标数据库，并先核对快照的归属与时间。 [后端配置与验证](../backend/README.md)

## 验收依据

- [待实现清单](08-implementation-checklist.md) 随里程碑记录构建、PostgreSQL 检查、双端联调及仍待合作方确认的事项。
- 本地生产验收应使用合成账号和合成资料做回归。正式资料分享须按 [支付与数据治理](04-payments-and-data-governance.md) 完成独立检查。
