---
description: Show the project's recent Orbit deployments
argument-hint: "[project]"
---

先用 `whoami` 确认当前账号，再用 `list_deployments` 获取最近五次部署。优先使用 $ARGUMENTS 中的项目名，其次是 `AGENTS.md` 记录的项目名，再其次是目录名。报告部署 ID、状态、环境和 URL，并标明当前生产部署。

List the five latest deployments and identify the active production deployment.
