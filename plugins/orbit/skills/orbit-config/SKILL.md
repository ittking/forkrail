---
name: orbit-config
description: Manage Orbit environment variables and custom domains, and read Orbit's configuration documentation.
---

# 配置 Orbit 项目 / Configure an Orbit project

- 用 `list_env` 核查变量名。`set_env` 接受 `vars` 和 `targets`，请明确指定需要的环境。用 `remove_env` 移除变量前核对项目及环境。变量更新通常需要重新部署。请通过安全的管理入口配置密钥，勿将密钥写入仓库或日志。
- 用 `list_domains`、`get_domain` 查看域名与 DNS 记录。仅为用户确认的域名执行 `add_domain`。添加后核对后台给出的实际记录，不猜测 IP、证书目标或 DNS 验证值。Orbit 官网、管理后台及应用基准域用途不同。
- 用 `read_docs` 查阅当前文档条目。应用使用 `vercel.json` 时，先查证所需配置项，再通过预览验证效果。

## English

Scope environment changes to the intended project and environments. Keep secret values out of repositories and logs. Use Orbit's returned DNS records for a user-authorized custom domain. Check current documentation before advising on framework or `vercel.json` settings.
