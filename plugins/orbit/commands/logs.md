---
description: Read recent request errors and app output for an Orbit project
argument-hint: "[project] [since, e.g. 30m or 2h]"
---

按 `orbit-debug` 技能读取 $ARGUMENTS 中的项目，未指定时使用当前目录关联的项目。调用 `get_runtime_logs`，初筛 `status: "5xx"`，默认时间窗口为 `1h`。用请求 ID 查看相应的应用日志，概括异常并移除敏感数据。

Read recent 5xx requests, inspect relevant output and redact secrets from the summary.
