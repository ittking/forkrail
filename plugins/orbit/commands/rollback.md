---
description: Restore an Orbit project's previous production deployment
argument-hint: "[project] [deployment id]"
---

根据 $ARGUMENTS 或当前目录识别项目。先调用 `list_deployments` 核对当前生产部署和目标部署。在目标及生产影响明确后按用户授权执行 `rollback`。若目标不明确，先请用户确认。完成后报告当前生产 URL。部署回滚不恢复数据库。

Check the active and target deployments, then roll back as authorized and report the production URL.
