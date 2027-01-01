---
description: Create an Orbit preview deployment, or deploy to production when explicitly requested
argument-hint: "[prod] [path]"
---

按 `orbit-deploy` 技能执行。参数为 $ARGUMENTS。默认部署预览，只有显式提供 `prod` 或 `production` 才部署到生产。使用应用目录的绝对路径，等待构建结束后报告 URL。失败时先查看构建日志并说明原因。

Use the app directory's absolute path, default to a preview and report the deployment URL once ready.
