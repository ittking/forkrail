# OOPC Orbit

Orbit 是面向个人、团队和公司的开源 VPS 项目管理平台。用一台 VPS 部署多个应用，统一管理域名、证书、成员权限、日志和备份。资源页展示实际使用量，无需云账号或订阅。当前支持 **Ubuntu 24.04 x86_64**。

[官网](https://orbit.oopc.cc) · [管理后台](https://console.orbit.oopc.cc) · [安装说明](docs/install.md) · [部署指南](docs/deploying.md) · [English quickstart](#english-quickstart)

## 快速开始

1. **安装服务端。** 在准备好 DNS 和域名配置的 Ubuntu 24.04 x86_64 主机上，按[安装说明](docs/install.md)从 [`/server`](https://orbit.oopc.cc/server) 安装。已有 Orbit 实例的使用者可跳过这一步。
2. **安装 CLI。** 在运行 CLI 的 Ubuntu 24.04 x86_64 环境执行以下命令。

   ```sh
   curl -fsSL https://orbit.oopc.cc/install | sh
   orbit --version
   ```

3. **登录并部署预览。** 从应用目录运行以下命令。确认终端授权后，打开部署输出的预览 URL。

   ```sh
   orbit login https://console.orbit.oopc.cc
   orbit whoami
   orbit deploy .
   ```

4. **发布生产版本。** 验证预览并设置好生产环境变量后，运行 `orbit deploy . --prod`。例如，项目 `shop` 的默认生产域名为 `shop.apps.oopc.cc`。查看日志和回滚的步骤见[部署指南](docs/deploying.md)。

自行安装时，请将登录地址换成该实例的管理后台。官网 `orbit.oopc.cc` 用于公开页面和安装入口，管理后台位于 `console.orbit.oopc.cc`，`apps.oopc.cc` 是应用基准域。

## 进一步阅读

| 主题 | 文档 |
| --- | --- |
| 安装、DNS 与域名变量 | [安装 Orbit](docs/install.md) |
| 首次登录、证书与服务器日常维护 | [服务器运维](docs/server.md) |
| 预览、生产、日志和回滚 | [部署应用](docs/deploying.md) |
| Codex、Claude Code 和 MCP | [Orbit 插件](plugins/orbit/README.md) |
| 版本、安全与许可证 | [变更记录](CHANGELOG.md)、[安全报告](SECURITY.md)、[Apache 2.0](LICENSE) |

管理后台的源码位于 `web/`，CLI 位于 `crates/cli/`，服务端安装脚本位于 `deploy/server/`。原作者署名及第三方许可见 [NOTICE](NOTICE) 和 [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)。

## English quickstart

Orbit is a self-hosted platform for personal and team projects on a VPS. Manage deployments, domains, logs, backups and resource usage from a single dashboard. The server targets **Ubuntu 24.04 x86_64**. To set up a fresh instance, follow the [installation guide](docs/install.md#install-in-english) and use the server installer at [`/server`](https://orbit.oopc.cc/server). If you already have access to an Orbit instance, run these commands in your app directory.

```sh
curl -fsSL https://orbit.oopc.cc/install | sh
orbit --version
orbit login https://console.orbit.oopc.cc
orbit deploy .
```

Approve the terminal sign-in and open the preview URL printed by the CLI. Deploy to production with `orbit deploy . --prod` once the preview passes and the production environment is configured. Use your own console URL for a separate installation. See [deploying](docs/deploying.md#deploy-in-english) and the [agent plugin guide](plugins/orbit/README.md#install-in-english).
