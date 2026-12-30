# 为穗医通行贡献改进 · Contributing

欢迎用中文或英文提交建议和补丁。English and Chinese reports and pull requests are welcome. Check the [roadmap](docs/08-implementation-checklist.md) and [project license](LICENSE) before starting.

## 选一个能复现的场景 / Pick a reproducible scenario

- **语言与沟通** · Include a fictional Chinese or English sentence, the screen, the expected result and what actually happened. Keep negation, numbers, time, sides and units intact.
- **手机交互** · Record the browser, screen width and input method. Include a fallback when the microphone is blocked, the app is offline or no local voice is available.
- **公益陪诊** · Name the role and the current state. A possible match still needs acceptance. Check both parties’ views when schedules conflict or someone cancels.

请勿引入诊断、用药建议、医疗分诊结论、医院推荐、专业导航或商业导流。Keep the free volunteer flow separate from hospital appointments and medical decisions.

## 保护参与者 / Protect participants

只使用虚构数据。Do not include real symptoms tied to a person, names, IDs, recordings, contact details, private links, authentication codes, secrets, database exports or logs containing them. Check screenshots and Git author information before submitting.

若发现安全或隐私问题，请使用仓库已启用的私密报告渠道，或私下联系维护者。没有私密渠道时，可先公开请求联系方式，不附敏感细节。Keep security details private. Never place credentials, personal records or exploit details in a public issue.

### 提交前检查 / Before pushing

在 GitHub 的 [Emails 设置](https://github.com/settings/emails)中复制自己的隐私邮箱，用 `git config --local user.email` 后接该地址，仅设置当前仓库。不要使用其他贡献者的地址。Use your own GitHub-provided no-reply address for this clone. Check both author and committer settings, including environment overrides.

先检查暂存文件清单。在本机安装 [Gitleaks](https://github.com/gitleaks/gitleaks) 后，可在仓库根目录执行以下检查。Use synthetic test values. The second command checks staged changes and the third checks reachable history.

```sh
git diff --cached --name-only
gitleaks git --pre-commit --staged --redact=100
gitleaks git --log-opts="--all --full-history --root" --redact=100
```

不要公开粘贴扫描输出。图片、PDF、附件和日志需另行检查。发现真实密钥时先撤销或轮换，再处理历史副本。Keep scan results private. Review screenshots and attachments separately. Revoke or rotate exposed credentials before cleaning up history.

## 验证更改 / Verify your patch

按照[中文说明](README.md)或 [English setup](README.en.md) 安装依赖。从根目录运行下列命令。Only run migrations and tests against the dedicated local test configuration below. Never point tests at live data. If the test file is missing, follow the [backend guide](backend/README.md) first.

```sh
(cd frontend && npm test && npm run build)
(cd admin-frontend && npm run typecheck && npm run build)
(
  set -e
  cd backend
  set -a
  . ../.local/test.env
  set +a
  uv run --locked alembic upgrade head
  uv run --locked alembic check
  uv run --locked pytest -q
)
```

- UI changes should cover both languages and a narrow phone. Use fictional examples from the [walkthrough](output/pdf/CarePath-Guangzhou-Guide.pdf).
- 后端修改应覆盖角色权限、状态变化和异常分支。For booking changes, include conflicting requests and repeat submissions. See the [pilot test cases](docs/12-volunteer-pilot.md).
- Keep each pull request focused. Describe the user impact, reproduction steps, checks run and anything still unverified. Update affected docs and the checklist. No live calls to patients or volunteers.

## 使用许可 / Licensing

请确认有权按[项目许可](LICENSE)提交改动。Identify third-party sources and licenses separately. Do not bundle model weights or other assets without verified redistribution rights.
