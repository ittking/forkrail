# 变更记录 / Changelog

[GitHub Releases](https://github.com/ittking/orbit/releases)列出已发布的版本及其资产。

## 1.2.1

- New apps can automatically provision and bind separate built-in PostgreSQL databases for production and preview.
- Failed provisioning removes the databases created during that attempt and reports the error in the dashboard.

## 1.2.0

- Add workspace avatar uploads and customizable workspace avatars.
- Add workspace GitHub configuration with multiple token and App connections, repository import, and source detection.

## 1.1.3

- Add workspaces with email verification, scoped CLI, API and MCP access, GitHub token connections and source detection.
- Add app and workspace statistics, monitoring and confirmed removal of apps and their dedicated resources.
- Focus on self-hosted VPS installations and remove cloud deployment and credit accounting.
- Configure the administrator email and [SMTP settings](web/docs/workspace-mail.md) before enabling workspace login.

## 1.0.0

OOPC Orbit 的首个独立版本，面向 Ubuntu 24.04 x86_64。

- 独立发行 `orbit` CLI 和服务器安装包。安装入口为官网下的 [`/install`](https://orbit.oopc.cc/install) 和 [`/server`](https://orbit.oopc.cc/server)。
- 官网、管理后台和项目应用分别使用 `orbit.oopc.cc`、`console.orbit.oopc.cc` 和 `apps.oopc.cc` 下的地址。
- CLI 与代理工具使用 Orbit 自己的登录入口。管理后台提供简体中文和英文界面。
- 首次安装从新实例开始。请重新授权 CLI 和所需的 GitHub 集成，并重新部署业务。

### English

First standalone OOPC Orbit release for Ubuntu 24.04 x86_64. Use the Orbit server and CLI installers, a separate console origin, and a dedicated application domain. Start with a fresh instance and sign in again. In-place upgrades from the upstream product and importing its data are outside the 1.0.0 release scope.
