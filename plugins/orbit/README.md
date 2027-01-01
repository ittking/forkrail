# Orbit 插件 / Orbit plugin

通过 `orbit mcp` 在 Claude Code 或 Codex 中创建预览、查看构建和运行日志，以及执行经授权的生产发布或回滚。MCP 在代理进程可访问的本地环境中启动 CLI，并使用该 CLI 当前登录账号的权限。

## 安装和登录

首发 CLI 支持 **Ubuntu 24.04 x86_64**。请在能运行该 CLI、也能读取项目目录的环境中启动代理。只安装 MCP 或插件也需要 `orbit` 位于代理进程的 `PATH` 中。

```sh
curl -fsSL https://orbit.oopc.cc/install | sh
orbit --version
orbit login https://console.orbit.oopc.cc
orbit whoami
```

批准终端登录请求。其他 Orbit 实例请使用各自的后台地址。非交互环境可使用该实例授权的 `ORBIT_TOKEN`，并通过 `ORBIT_API` 指定后台。不要把令牌写入插件配置或仓库。

### Claude Code

在 Claude Code 会话中运行以下两条命令。

```text
/plugin marketplace add ittking/orbit
/plugin install orbit@orbit
```

### Codex

先注册仓库提供的插件目录，再打开 Codex 的 `/plugins` 安装 Orbit。

```sh
codex plugin marketplace add ittking/orbit
```

### 只接入 MCP

选择与所用客户端对应的命令即可。安装了 Orbit 插件时，无需重复注册同名 MCP 服务。

```sh
claude mcp add orbit -- orbit mcp
codex mcp add orbit -- orbit mcp
```

支持 MCP 标准输入输出的客户端也可以使用以下配置。

```json
{
  "mcpServers": {
    "orbit": { "command": "orbit", "args": ["mcp"] }
  }
}
```

## 使用

- 可用技能包括 `orbit-deploy`、`orbit-debug` 和 `orbit-config`。
- Claude Code 命令包括 `/orbit:deploy`、`/orbit:status`、`/orbit:logs` 和 `/orbit:rollback`。部署默认为预览。
- 如需让项目记住部署约定，可按需在项目目录运行 `orbit agent init --project NAME`。该命令会写入 `AGENTS.md`，并配置 `CLAUDE.md` 引用它。
- 自动化脚本可使用 `orbit --json inspect ID --wait 120` 等命令。日志和输出可能含业务信息，请在分享前检查并去敏。

## Install in English

Install the Orbit CLI on Ubuntu 24.04 x86_64 using [`/install`](https://orbit.oopc.cc/install). Run `orbit login https://console.orbit.oopc.cc` and confirm with `orbit whoami`. For Claude Code, add `ittking/orbit` with `/plugin marketplace add` and install `orbit@orbit`. For Codex, run `codex plugin marketplace add ittking/orbit` and install Orbit from `/plugins`. MCP-only clients can run `orbit mcp` over stdio. Previews are the default. Production changes require the user's explicit request.

[部署指南 / Deploying](../../docs/deploying.md)
