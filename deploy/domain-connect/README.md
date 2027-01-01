# Domain Connect 模板 / Domain Connect templates

这两份 JSON 是 OOPC Orbit 的 DNS 模板草案。首发绑定自定义域时，请先将域名添加到项目，再按 [Orbit 管理后台](https://console.orbit.oopc.cc)或 CLI 返回的记录手动配置。模板在 DNS 提供商注册并验证之前，不得公开为可一键应用的入口。

- 子域使用项目的 `<project>.apps.oopc.cc` 目标。确认该目标与后台返回的 CNAME 一致。
- 根域模板仅适用于后台给出单个 IPv4 目标的情况。请用后台返回的值填写 `%ipv4%`。如果有多条记录，请逐条按后台的结果配置。
- 只有后台要求配置证书验证 CNAME 时，才应用 `certificate` 记录组。其 `%acme%` 使用后台返回的目标标签。请逐项核对完整记录名和目标。
- `orbit.oopc.cc` 是模板提供商标识，`apps.oopc.cc` 是应用基准域。这些文件不会配置官网或后台自身的 DNS。

## English

These are draft DNS templates. Until provider registration and validation are complete, add the domain in Orbit and use the DNS records shown by its console or CLI. Use the apex template only for a single IPv4 target supplied by that instance. Apply the certificate record group only when Orbit requests ACME delegation. These templates do not configure the public site or the console.
