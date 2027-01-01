# Workspace email on a VPS

The dashboard sends sign-in codes and workspace invitations through the internal `orbit-notify` service. The Rust server handles SMTP with certificate validation and uses separate environment settings for workspace mail. The existing operational notification settings remain independent.

Configure the `orbit-server` service through the root-owned `/etc/orbit/server-more.env` file or your service manager's secret injection. Use file mode `0600` for an environment file. The dashboard and browser do not need these settings. Environment changes take effect when the service restarts.

| Server setting | Purpose |
| --- | --- |
| `ORBIT_SPACE_SMTP_HOST` | SMTP host name, without a scheme or port. Required. |
| `ORBIT_SPACE_SMTP_FROM` | Sender email address authorized by the relay. Required. |
| `ORBIT_SPACE_SMTP_FROM_NAME` | Sender display name. Defaults to `Orbit`. |
| `ORBIT_SPACE_SMTP_PORT` | Defaults to 587 for STARTTLS or 465 for implicit TLS. |
| `ORBIT_SPACE_SMTP_SECURITY` | `starttls` or `tls`. Defaults to implicit TLS on port 465 and STARTTLS otherwise. |
| `ORBIT_SPACE_SMTP_USER`, `ORBIT_SPACE_SMTP_PASSWORD` | Both required if the relay authenticates. Omit both for a relay that does not require login. |
| `ORBIT_CONSOLE_ORIGIN` | The instance's HTTPS console origin. Invitations append `/sign-in` to it. |

`sendSpaceMail` resolves after the relay accepts the message. It throws `mail_unavailable` if the notifier or configuration is unavailable and `mail_failed` if a validated request cannot be delivered or the input is rejected. Treat both as generic send failures when presenting them externally. Code issuance, expiry, rate limits and sample responses belong to the workspace authentication handler.

Chinese locale tags produce Simplified Chinese messages. Other locales use English. Sign-in codes appear only in the message body. Invitations contain a workspace name and a console sign-in link with no token or code. Sample mode never calls SMTP, including when `ORBIT_PREVIEW_MAIL=1`. The preview API owns any response containing the sample code.

## VPS 邮件配置

工作空间登录验证码和邀请邮件由 VPS 上的 Rust 通知服务发送。请将上表中的 SMTP 配置保存在仅 root 可读的 `/etc/orbit/server-more.env`（权限 `0600`）或通过服务管理器注入。SMTP 配置只供 `orbit-server` 服务使用，与现有运维通知设置独立。

邀请邮件使用实例的 HTTPS 控制台地址，链接固定到 `/sign-in`，不携带口令或验证码。中文地区代码使用简体中文，其余使用英文。样例模式不会发送真实邮件，样例验证码由工作空间接口按本地预览规则处理。

## Local verification

Run from the repository root. The Rust command requires Linux because the server executable includes Linux-specific process isolation. Neither test contacts a real SMTP relay.

```sh
cargo test -p orbit-server --locked notify::
cd web
node --experimental-strip-types --no-warnings --test test/space-mail.test.ts
```
