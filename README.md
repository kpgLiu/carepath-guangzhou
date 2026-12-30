# 穗医通行 · CarePath Guangzhou

**简体中文** · [English](README.en.md) · [中英双语 PDF 使用指南](output/pdf/CarePath-Guangzhou-Guide.pdf) · [开发进度](docs/08-implementation-checklist.md) · [参与贡献](CONTRIBUTING.md)

![穗医通行，广州双语门诊助手](docs/assets/carepath-guangzhou.png)

> I don’t feel well. Where should I go? Can someone help me see a doctor?<br>
> 身体不舒服，该问哪个科室？有人能帮我看医生吗？

穗医通行帮助在广州生活的外籍成年人准备普通门诊、向工作人员问清下一步，并在需要时寻找免费陪诊志愿者。打开手机或电脑浏览器就能使用中英文自助工具，现场沟通无需注册。

**M10 · 本地试点版 · Web / H5 · [源码可用](LICENSE)**

项目以覆盖服务器费用和一人维护成本为目标。公益陪诊免平台费、订金和佣金，医院及第三方费用另计。当前提供本地体验，广州真人招募、线下核验和交接演练仍在准备中。仓库中的院区配置不代表合作或服务承诺。

## 贡献者 · Contributors

| 协作者 | 参与内容 |
| --- | --- |
| [kpgLiu](https://github.com/kpgLiu) | 项目发起与维护、公益方向、需求决策和体验验收 |
| **GPT-6.3 Astra** · Codex | 主要 AI 协作者，参与交互设计、前后端实现、自动化测试、隐私检查与双语文档 |

**联系维护者** · [Telegram @Goodduckkk](https://t.me/Goodduckkk)

欢迎交流使用反馈、志愿者合作和代码贡献。请勿通过 Telegram 发送病历、证件、个人医疗信息或密钥。此渠道不提供医疗咨询或紧急救助。

## 先试试同屏双语对话

只需 Node.js 22.x（至少 22.12）或 24.x 和 npm。首次体验可以从克隆仓库开始，已有项目请从根目录进入 `frontend`。

```sh
git clone https://github.com/kpgLiu/carepath-guangzhou.git
cd carepath-guangzhou
cd frontend
npm ci
npm run dev
```

1. 在启动服务的设备上打开 [localhost:5173](http://localhost:5173/)，点 **I’m at the hospital / 我已经到医院了**。
2. 输入 `I have a toothache.` 或从 **＋** 选句并发送。原文下方会出现 **我牙痛。** 设备有对应语音时，点哪一行就读哪种语言。
3. 把手机递给对方，确认输入语言为中文。发送 `您有预约吗？`，核对译文 **Do you have an appointment?**
4. 右上角可以新建对话。交给下一位工作人员前，清空不需要的内容。离开或刷新此页会清除所有现场对话。

这两句话属于内置的 **109 组双语常用语**，无需数据库或模型密钥。还可以直接体验[双语就诊卡](http://localhost:5173/card)、[现场问句](http://localhost:5173/phrases)和[初诊清单](http://localhost:5173/guide)。仅启动前端时，依赖接口的功能会提示连接失败。

想测试离线体验，在 `frontend/` 执行 `npm run build && npm run preview`，联网打开 [localhost:4173](http://localhost:4173/)，等待浏览器完成静态缓存后再断网。账号、科室查询、志愿者搜索与预约仍需联网。

## 从首页选择下一步

[![手机实测画面，依次为首页、科室问句、大字就诊卡和现场对话](docs/assets/visit-preview.png)](output/pdf/CarePath-Guangzhou-Guide.pdf)

图中使用虚构案例。[打开 16 页双语指南](output/pdf/CarePath-Guangzhou-Guide.pdf)，可按角色跳转到患者、窗口人员、志愿者或审核员的操作步骤。

| 我现在需要什么 | 入口和操作 | 得到什么 |
| --- | --- | --- |
| 还说不清 | 在首页输入中英文求助，点 **继续** | 程序会追问需要哪类帮助。可以点选、回复编号或继续描述 |
| 我想看医生 | 输入 `My tooth has been hurting for two days.`，核对牙痛和 2 天，再确认 | 向分诊人员出示“我牙痛，请问适合挂口腔科吗？”也可生成双语卡，或把问句带入对话草稿 |
| 我已经到医院了 | 选择**现场对话**，轮流打字、选句或录音 | 在同一屏核对原文和译文。另有 18 条双语现场问句，可请工作人员点选回复 |
| 我第一次在中国看病 | 根据是否已挂号选择就诊清单 | 分步核对护照建档、挂号、报到等事项，遇到障碍可出示求助句 |
| 我需要有人陪我去 | 按语言、广州时间和院区查询免费志愿者 | 登录后可以申请指定时段，或登记需求等候接单。无响应时仍可使用自助工具 |

科室用语仅供向分诊人员核实。程序不做诊断、紧急程度判断、治疗或用药建议、医院推荐、专业导航或代挂号。医疗决定请与医护人员核实，需要时请寻求专业口译。紧急情况请直接求助，勿等待翻译或志愿者。

## 公益陪诊怎样运作

- **患者**在[我的公益登记](http://localhost:5173/assistance)核对院区、时段、语言和协助事项，同意后发布。登记不带入症状、就诊卡或联系方式。接单前可撤回，开始时间仍无人接单则失效。
- **志愿者**从[账户 → 加入广州陪诊志愿者](http://localhost:5173/account/companion-profile)提交资料和公益承诺。管理员人工核验口语、院区、时段和服务边界。通过后在[志愿接单](http://localhost:5173/assistance#matches)确认能完成的需求。
- **双方**接单后可由[站内通知](http://localhost:5173/assistance#alerts)进入同一预约，核对会合点、聊天、签到、协作和结束服务。结束后关闭共享，患者可自愿私密评分。

**有合适时段仍需等志愿者接单。陪诊预约只确认有人同行，医生挂号需另行办理。** 当前使用站内通知，没有短信、邮件或微信派单。详见[试点演练和异常处理](docs/12-volunteer-pilot.md)。

## 启动完整开发环境

准备 Python 3.13、uv、PostgreSQL 16 和 `psql`。以下三个终端都从仓库根目录开始。

### 1. 后端与数据库

首次安装时，配置脚本需要本地实例的建库和建角色权限，分别为开发、测试、集成及本地生产创建独立数据库和角色。默认 Unix socket 为 `/tmp`，端口为 `5432`，可通过 `CAREPATH_PG_SOCKET` 和 `CAREPATH_PG_PORT` 覆盖。已有专用连接的环境按[后端配置](backend/README.md)准备并跳过首行。

```sh
python3 scripts/provision-local-postgres.py
cd backend
uv sync --locked
uv run --locked alembic upgrade head
uv run --locked uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

更新代码后也请在目标环境执行 `alembic upgrade head`。通过 [health](http://127.0.0.1:8000/health) 检查进程，通过 [ready](http://127.0.0.1:8000/ready) 检查数据库连接。已启用 Kokoro 的实例请使用[带 voice 依赖的命令](docs/10-care-support.md)。

### 2. 用户端

如果上面的体验服务仍在运行，可以继续使用。否则在 `frontend/` 执行 `npm ci` 和 `npm run dev`。开发环境账号验证邮件写入私有目录 `.local/mail/`。请使用 `localhost` 访问，保持浏览器来源与后端配置一致。

### 3. 管理端

```sh
cd admin-frontend
npm ci
PORT=8001 npm run dev
```

在 `backend/` 通过 `uv run --locked python -m app.auth.cli create-admin admin@example.com` 创建演练管理员，按提示绑定动态口令后登录[管理端](http://localhost:8001/)。新库没有可接单的真实人员，演练前请配置测试院区、会合点和已审核的虚构志愿者。

### 模型、语音和数据

科室查询支持本站词表和常见句式。可选文本平台包括 DeepSeek 和 OpenAI，密钥只配置在服务端。外部模型按单次授权处理。启用 DeepSeek 录音转写后，松开先回听，确认上传后再校对文字。浏览器听写可能从录音开始就向其语音服务发送音频。可选的本站 Kokoro 仅合成点选的那一行。

请只用虚构样本试用。真实就医信息处理条件、真机语音可用性和广州现场效果仍待验证。见[接入及同意流程](docs/10-care-support.md)与[本地 HTTPS、备份和恢复](docs/09-local-production.md)。

## 贡献与验证

欢迎提交中英表达、无障碍体验、隐私保护、异常流程和自动化测试方面的改进。先读[贡献指南](CONTRIBUTING.md)，按[持续集成工作流](.github/workflows/m0.yml)在本机验证。

```sh
(cd frontend && npm test && npm run build)
(cd admin-frontend && npm run typecheck && npm run build)
```

后端请只在**隔离测试库**运行，具体环境加载、迁移检查和 `pytest` 命令见[贡献指南](CONTRIBUTING.md)。请勿在 Issue、截图或提交中携带凭据或就诊资料。

## 文档索引

| 主题 | 资料 |
| --- | --- |
| 体验 | [双语图文指南](output/pdf/CarePath-Guangzhou-Guide.pdf) · [产品方案](docs/01-product-spec.md) · [交互规格](docs/02-ux-spec.md) · [早期概念图，非当前截图](docs/06-ui-gallery.md) |
| 工程 | [系统架构](docs/03-architecture.md) · [待实现清单](docs/08-implementation-checklist.md) · [本地生产](docs/09-local-production.md) · [AI 与语音](docs/10-care-support.md) |
| 公益试点 | [广州核验](docs/05-guangzhou-pilot.md) · [陪诊规则](docs/07-accompaniment.md) · [单人运营与成本](docs/11-public-interest.md) · [试点验收](docs/12-volunteer-pilot.md) |
| 治理 | [支付模拟与授权](docs/04-payments-and-data-governance.md) · [协作约定](AGENTS.md) |

## 许可

项目有权授权的原创内容采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)。第 2 条排除 Anthropic 及其中定义的关联主体和系统。第 2(c) 条允许独立使用者为自身与 Anthropic 无关的目的选择工具。再分发时需保留相应声明并延续排除条款。第三方代码、模型、字体和其他资源各自适用上游许可。

特定主体限制与 [OSI 开源定义第 5 条](https://opensource.org/osd)不兼容，因此本项目标注为 **Source available / 源码可用**。复用前请阅读[本项目许可全文](LICENSE)及[上游版本](https://github.com/the-shop/mitnc/blob/main/versions/MITNC-1.0/LICENSE)。
