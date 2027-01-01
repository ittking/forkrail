# 安装 Orbit

Orbit 1.0.0 的服务端和 CLI 首发均面向 **Ubuntu 24.04 x86_64**。从空白实例开始安装。若只需加入已有实例，直接[安装 CLI](#get-the-cli)并登录即可。

## 安装前准备

- 准备一台 Ubuntu 24.04 x86_64 服务器或虚拟机，具有管理员权限和可达的网络。新安装至少需要 1 GB 内存及 `/var/lib` 下 5 GB 可用空间。建议准备 2 GB 内存和 10 GB 可用空间，以便构建和保留版本。当前安装器检查 TCP 的 80、443、4747 和 4748 没有被无关服务占用。按部署拓扑对外开放 HTTP 和 HTTPS，只向必要的网络开放管理和存储端口。使用 Orbit 内置 DNS 做证书验证时，按[服务器运维](server.md)配置 DNS 委派与端口。
- 确认使用 [ittking/orbit 的 Orbit 发布资产](https://github.com/ittking/orbit/releases)，并确认该版本包含 Ubuntu x86_64 对应的安装包。不要用旧产品的安装包、账户数据或服务目录作为新实例的基础。
- 提前确定官网、后台及应用的 DNS 和 TLS 终止位置。为自建实例更换成自己有权管理的域名。

## 域名与配置

| 配置 | OOPC Orbit 值 | 用途 |
| --- | --- | --- |
| `ORBIT_PUBLIC_ORIGIN` | `https://orbit.oopc.cc` | 官网、公开文档和安装入口 |
| `ORBIT_CONSOLE_ORIGIN` | `https://console.orbit.oopc.cc` | 管理后台、CLI 登录授权及管理回调 |
| `ORBIT_APPS_DOMAIN` | `apps.oopc.cc` | 应用基准域，不带协议或路径 |
| `ORBIT_BASE_DOMAIN` | `apps.oopc.cc` | 与 `ORBIT_APPS_DOMAIN` 保持相同 |

## 安装服务器

在目标服务器执行。以下为 OOPC 官方域名配置示例，自建实例应替换成自己的值。

```sh
curl -fsSL https://orbit.oopc.cc/server |
  sudo env ORBIT_APPS_DOMAIN=apps.oopc.cc \
    ORBIT_BASE_DOMAIN=apps.oopc.cc \
    ORBIT_PUBLIC_ORIGIN=https://orbit.oopc.cc \
    ORBIT_CONSOLE_ORIGIN=https://console.orbit.oopc.cc sh
```

安装器会保存域名和来源地址，并将应用基准域同时写入 `ORBIT_APPS_DOMAIN` 与 `ORBIT_BASE_DOMAIN`。投用前可用下面的命令仅查看这四项非敏感设置，再按照[首次登录与验证](server.md#first-sign-in)检查 TLS、后台登录和应用访问。

```sh
sudo grep -E '^ORBIT_(APPS_DOMAIN|BASE_DOMAIN|PUBLIC_ORIGIN|CONSOLE_ORIGIN)=' /etc/orbit/server.env
```

<a id="get-the-cli"></a>

## 安装 CLI

在运行命令的 Ubuntu 24.04 x86_64 环境安装。安装后如找不到 `orbit`，请按安装器提示检查 `PATH`。

```sh
curl -fsSL https://orbit.oopc.cc/install | sh
orbit --version
orbit login https://console.orbit.oopc.cc
orbit whoami
```

终端会要求你在管理后台确认授权。无图形界面的终端可用 `orbit login --no-browser https://console.orbit.oopc.cc`，按照提示在可信设备打开授权地址。自建实例使用它自己的管理后台地址。

<a id="upgrading"></a>

## 更新与卸载

仅使用 Orbit 自己的签名版本。日常检查和回退边界见[服务器运维](server.md#maintenance)。首次安装没有上一份 Orbit 版本可回退。卸载会删除实例数据，操作前请备份，并确认正在管理正确的主机。

## Install in English

Orbit 1.0.0 supports Ubuntu 24.04 x86_64 for both the server and the CLI. Start with a fresh host and install via [`/server`](https://orbit.oopc.cc/server). The command above sets `ORBIT_PUBLIC_ORIGIN`, `ORBIT_CONSOLE_ORIGIN` and `ORBIT_APPS_DOMAIN`. Set `ORBIT_BASE_DOMAIN` to the same domain as `ORBIT_APPS_DOMAIN`. Substitute domains you control for a separate instance, and verify routing and TLS before going live.

Install the client with `curl -fsSL https://orbit.oopc.cc/install | sh`. Then run `orbit login https://console.orbit.oopc.cc`, or use your instance's console URL. Approve the terminal and run `orbit whoami` before [deploying](deploying.md#deploy-in-english).
