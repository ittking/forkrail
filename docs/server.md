# Orbit 服务器运维

本页适用于 Orbit 1.0.0 的 Ubuntu 24.04 x86_64 自建实例。安装命令和环境变量见[安装指南](install.md)。

## DNS 与证书

下表是 OOPC Orbit 的域名分工。请使用部署时确认的 DNS 目标，官网和后台可根据实际拓扑使用不同的入口。

| 域名 | DNS 与证书 |
| --- | --- |
| `orbit.oopc.cc` | 指向公开站点入口。证书包含该主机名。 |
| `console.orbit.oopc.cc` | 指向管理后台入口。证书包含该完整主机名。 |
| `apps.oopc.cc` | 应用基准域的记录按部署拓扑设置。管理后台使用独立域名。 |
| `*.apps.oopc.cc` | 指向应用路由器。应用地址使用覆盖该通配域的证书。 |
| `vpn.oopc.cc` 等现有业务域名 | 保持现有记录，除非你明确决定迁移该业务。 |

若应用通配证书由 Orbit 的内置 DNS 验证签发，将 `_acme-challenge.apps.oopc.cc` 的 NS 委派给部署所用的权威 DNS 主机，并确保 TCP 和 UDP 的 53 端口可达。其他证书方式按实际配置处理。逐个验证证书和续期，包含官网、管理后台和至少一个应用地址。

<a id="first-sign-in"></a>

## 首次登录与验证

1. 在服务器执行 `sudo orbit sign-in`，使用输出的一次性链接完成管理员登录。请勿把链接发给别人或写进日志。
2. 验证后台会话只能在管理入口使用。打开 [管理后台](https://console.orbit.oopc.cc)，从支持的 CLI 环境执行 `orbit login https://console.orbit.oopc.cc` 和 `orbit whoami`。自建实例使用自己的后台地址。
3. [部署一个预览](deploying.md)，确认预览域名、证书与日志工作正常。再创建一个生产部署，验证默认生产地址。
4. 如需 GitHub 部署，先在该实例配置自己的 GitHub App，再将应用连接到代码仓库，并核对回调和 Webhook 使用管理后台的域名。

<a id="maintenance"></a>

## 日常维护

```sh
sudo orbit server doctor
systemctl status orbit-auto-update.timer
```

- 查看主机资源、服务健康和证书到期时间。保留现有 SSH 和第三方业务的防火墙规则。
- 升级前备份 Orbit 配置及数据并确认可恢复。使用 [ittking/orbit](https://github.com/ittking/orbit/releases) 的已签名版本，并核对自动更新单元是否已安装和启用。不要将旧产品的更新器用于 Orbit。
- 若手动回退，先检查并暂停 Orbit 自动更新定时器，等当前更新任务退出。仅在已有上一份有效 Orbit 版本时使用 `sudo orbit upgrade --back`，然后检查后台和应用是否正常。程序版本回退不会恢复业务数据。
- `sudo orbit uninstall` 会删除实例数据。先备份再操作，并检查 Orbit 更新定时器是否仍存在。不得用 Orbit 卸载器清理旧产品。

## Server operations in English

Keep the public site, console and app DNS separate. Issue certificates for each origin and the app wildcard. If you use Orbit's built-in DNS validation, check the ACME NS delegation and TCP/UDP port 53. Run `sudo orbit sign-in` on the server, approve a CLI session against the console and deploy a preview to verify routing. Use `sudo orbit server doctor` for host checks. Back up before updating, and roll back only when a previous Orbit version is available.
