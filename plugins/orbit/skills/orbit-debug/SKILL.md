---
name: orbit-debug
description: Diagnose Orbit build failures and request errors using deployment, build and runtime logs.
---

# 排查 Orbit 部署 / Diagnose Orbit deployments

1. 用 `get_deployment` 确认部署状态。检查 `error.step`、`error.message` 和 `log_tail`。
2. 构建失败时，用 `get_build_logs` 查看错误或日志末尾。先核对依赖锁文件、构建命令和必要的环境变量。
3. 应用请求报错时，用 `get_runtime_logs` 调查相应项目、路径、状态码和时间段。拿到请求 ID 后，可用 `request` 查看该请求详情。需要查看应用输出时，用 `output: true`。
4. 用 `list_env` 核查变量名和适用环境。不要从用户索取密钥，也不要在摘要中输出令牌、未经处理的请求数据或堆栈中的凭证。
5. 先验证预览中的修复。如果是权限、证书或规则导致的问题，请说明观察结果，让管理员确认变更。按用户授权执行生产回滚。

## English

Inspect the deployment record first, then use build logs for failures during deployment or request logs for runtime errors. Follow a request ID to its output and redact sensitive material. Verify fixes in a preview before changing production.
