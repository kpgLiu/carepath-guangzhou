# 项目协作约定

## 数据库

- 新建项目未另行指定数据库时，默认使用本地 PostgreSQL，开发环境同样使用 PostgreSQL。
- 不自行选用 SQLite 或把 SQLite 作为 PostgreSQL 不可用时的临时替代。
- 优先检查本机已有 PostgreSQL 连接配置。缺少必要连接信息时请用户提供，凭据仅保存在本地环境配置中。

## Git 里程碑

- 本项目每完成一个重大节点，例如 M0–M5 的一个阶段，都在完成验证并更新待实现清单后提交代码和文档，再推送至项目远程仓库。
- 项目仓库为 [kpgLiu/carepath-guangzhou](https://github.com/kpgLiu/carepath-guangzhou)。推送前核对 origin 的仓库地址、远程分支与已有历史，推送后确认远端提交。
- 本地环境配置、凭据、数据库备份及真实个人资料不得提交。若推送失败，保留本地提交，并说明具体原因。
