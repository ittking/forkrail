---
name: orbit-deploy
description: Deploy an app to an authenticated Orbit instance, inspect the build, promote a preview or roll back production. Use when the user asks to deploy to Orbit.
---

# 部署到 Orbit / Deploy to Orbit

1. 用 `whoami` 确认目标实例和账号。若未登录，使用 `login` 和明确的管理后台地址。OOPC Orbit 的后台是 `https://console.orbit.oopc.cc`。让用户核对 `verify_url` 和 `user_code` 并批准后，再调用 `login` 检查授权结果。不要索取密码或令牌。
2. 优先选用 `AGENTS.md` 记录的项目名。让 `deploy` 的 `path` 指向应用目录的绝对路径。默认创建预览。部署仍排队或构建中时，用 `get_deployment` 和 `wait_seconds` 等待结果。
3. 就绪后返回部署 URL。失败时用 `get_build_logs` 查看错误，按 `orbit-debug` 排查。
4. 只有用户明确要求时才发布生产。使用 `deploy` 的 `production: true`，或用 `promote` 提升就绪的预览。晋升因环境变量差异失败时，可以用生产环境重新部署。
5. 回滚前核对当前生产部署及目标部署。`rollback` 默认回到此前的生产部署，也可传 `to` 指定目标。不要把回滚当作数据库恢复。

| MCP | CLI |
| --- | --- |
| `deploy` | `orbit deploy DIR --json` |
| `get_deployment` | `orbit inspect ID --json --wait 120` |
| `get_build_logs` | `orbit inspect ID --logs --json` |
| `list_deployments` | `orbit ls PROJECT --json` |
| `promote` | `orbit promote ID --json` |
| `rollback` | `orbit rollback PROJECT --json` |

## English

Verify the signed-in instance and deploy an absolute app directory as a preview. Wait for the build and share its URL or summarize the build failure. Promote, redeploy to production or roll back only as authorized. Check current and target deployments before a rollback.
