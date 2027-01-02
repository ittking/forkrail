# Orbit 工作空间本地预览

在 web 目录执行 `npm run dev:vps`，打开[登录页](http://127.0.0.1:3041/sign-in)。首次登录使用发件邮箱收取验证码，登录后自行创建空间。默认邀请注册。官网与文档在 [3042 端口](http://127.0.0.1:3042/docs)。

## 数据边界

- 页面使用 `/w/{spaceId}/dashboard` 和 `/w/{spaceId}/projects/{id}`。空间 ID 为服务端生成的 UUID，改名不影响地址。CLI 和 API 继续使用空间 slug。最近访问的空间只用于导航。每个请求均从登录会话查找账号，并按路径或请求携带的空间地址校验成员关系。
- 空间资源以空间 ID 分区。应用使用不可变的内部 ID。应用显示名称可在不同空间重复。部署详情还要检查该部署所属的应用。
- 账号资料与登录设备归本人。通知偏好、阅读与归档状态按用户和空间分开。空间动态只保留操作类别、时间、操作人和关联应用，不记录请求体、环境变量值或令牌。
- 实例管理员在单独的系统管理区域查看整机数据、备份与更新。加入工作空间或成为空间所有者不会获得实例权限。原有实例级服务函数仍归实例管理员使用。
- 账号的成员资格可跨多个空间。当前空间的权限变更在下一次接口请求生效，前台标签页在获得焦点及每 30 秒刷新成员资格。

## 选择数据源

本地预览启动 Rust 的 local-console、SQLite 存储、控制服务、邮件通知和两个 Vite 进程，只监听回环地址。3043 是私有存储服务端口，3044 是本机日志与监控服务端口。每 15 秒采集一次整机指标，首次启动需等待两次采样。macOS 的可用内存按空闲页与非活跃页估算，磁盘统计使用数据目录所在卷。本地健康检查仅覆盖存储读取和磁盘空间。工作空间从空库开始，不生成示例应用或展示验证码。重启后保留数据。

- 本机需要 Node 24 或更新版本、Rust 和已缓存的 Cargo 依赖。启动脚本离线编译 Rust 服务。
- 使用 `~/.config/orbit-local/smtp.json` 保存[SMTP 配置](workspace-mail.md)，字段名使用 ORBIT_SPACE_SMTP_ 前缀，各字段使用字符串。文件权限 0600，目录权限 0700。仅 Rust 通知模块使用授权码。初始管理员取 ORBIT_SPACE_SMTP_FROM。
- 数据目录为 `~/.config/orbit-local/store`。保留同目录下的密钥及上一级的 dashboard.key。停止时使用 Ctrl+C。不要将这些文件加入仓库。
- 本机不启动 Linux 构建沙箱、应用运行器或路由证书进程。相关操作可能报服务不可用，模拟数据只供隔离测试使用。邀请中的回环链接只能在同一台电脑使用。

原生模式依赖 VPS 的本机服务。保持 `ORBIT_DATA` 未设置。在路由服务的 `/etc/orbit/router-more.env` 中，`ORBIT_SPACES=1` 启用工作空间，`ORBIT_ADMIN_EMAIL` 指定初始实例管理员。默认仅管理员可创建空间，其他账号通过邀请加入。`ORBIT_SPACE_CREATE=open` 和 `ORBIT_REGISTRATION=open` 分别放开创建和注册。邮件配置见[工作空间邮件](workspace-mail.md)。

| 模块 | 原生行为与限制 |
| --- | --- |
| 应用和部署 | 创建应用时分配原生 ID。ZIP 最大 16 MiB。上传、切换生产版本和回滚分别授权。仅允许删除无依赖的空应用。 |
| 域名和网络 | TXT 校验、路由绑定与解绑、策略草稿、发布、缓存失效。生产切换成功后若默认域名绑定失败，可在域名页重试。路由和证书分别展示。 |
| 构建与变量 | 运行设置写入控制服务。变量列表不返回值。 |
| 存储 | PostgreSQL、Edge Config 和私有文件按应用管理。管理界面单文件上传 4 KiB，下载 1 MiB。超时后保留待核对的资源记录，避免重复执行。创建应用时可自动创建并绑定内置 PostgreSQL，默认按生产和预览分别建库。本地预览不启动 PostgreSQL 实例，只模拟内置数据库的创建、连接和环境变量绑定。 |
| 监控和分析 | 查询当前空间应用的指标、日志元数据和流量分析。整机监控仍属于系统管理。 |
| 自动化 | 定时任务、工作流、队列、部署钩子及通知 Webhook 按应用授权。部署钩子地址含密钥，应作为凭据保存。 |
| GitHub Token | 在「设置 → 当前空间 → GitHub 连接」添加个人访问令牌，建议仅授予所选仓库 Contents 读取权限。每个连接最多选择 40 个仓库。无需 GitHub App 或公网回调。凭据由服务端按空间和连接加密。首次添加前可指定稳定的 ORBIT_GITHUB_TOKEN_KEY，默认使用本地存储密钥派生。更换加密密钥后需重新录入令牌。 |
| 添加仓库 | 在已有令牌卡片上选择「添加仓库」。选择仓库后保存，无需再次输入令牌。只有保存该令牌的用户可以扩大授权，未记录保存人的旧连接由空间所有者管理。新增仓库不改变已有关联或停用状态。 |
| 源码检测 | 在「新建应用 → 从 GitHub 导入」、关联应用或编辑代码源时，自动识别部署目录、框架及构建设置。Token 方式使用本地 Orbit CLI 读取代码归档，GitHub App 方式使用控制服务读取文件清单。检测不运行仓库脚本。选择子目录时需核实跨目录依赖。检测成功不保证构建成功。 |
| Token 自动部署 | 在应用的「代码源」选择生产分支、目录和检查间隔。默认关闭，开启时以当前提交为起点，可选 1、5、15、30、60 分钟。服务端运行时自动检查，间隔越短，GitHub API 用量越大。仅新提交触发自动部署，现有提交可手动部署。安装包沿用上传限制，压缩后不超过 16 MiB。 |
| GitHub App | 默认关闭。路由服务和控制服务分别通过 router-more.env 和 server-more.env 启用 ORBIT_WORKSPACE_GIT=1。登记控制台的 `/auth/github/callback`。实例管理员通过服务器端 `orbit git setup` 配置 GitHub App。空间所有者或管理员在「设置 → 当前空间 → GitHub 连接」验证账号，选择其具备管理权限的仓库。每个空间可添加多个安装，每个安装可关联多个应用。在「应用设置 → 代码源」选择已授权仓库、生产分支和部署目录。签名推送的入口为 POST /api/github/workspaces/{slug}/{projectId}，按应用接收，不会向多个应用广播。 |

## 开发者访问

在工作空间的“开发者访问”页签发令牌。默认只读，写令牌仍受成员角色限制。令牌有效期 30 天，完整值仅在创建时显示。撤销、成员离开或角色改变后，旧令牌失效。恢复角色或重新加入空间也不会恢复旧令牌。

在独立终端通过密钥管理器注入 `ORBIT_WORKSPACE_TOKEN`。以下示例假设工作空间地址为 oopc，并从仓库根目录执行。远程控制台必须使用 HTTPS。

```sh
export ORBIT_WORKSPACE=oopc
export ORBIT_WORKSPACE_ORIGIN=http://127.0.0.1:3041
target/debug/orbit workspace whoami
target/debug/orbit workspace projects
target/debug/orbit workspace deployments "$PROJECT_ID"
target/debug/orbit workspace call config --op list --id "$PROJECT_ID"
target/debug/orbit workspace mcp
```

`PROJECT_ID` 取自应用列表。工作空间环境变量缺少任一项时，CLI 拒绝运行实例命令。MCP 客户端使用相同环境和 `orbit workspace mcp` 命令，通过标准输入输出调用只读工具。

- API 使用 `POST /api/v1/workspaces/{slug}` 和 `Authorization: Bearer <token>`。JSON 请求体最大 8192 字节，例如 `{"action":"projects"}`。ZIP 请求使用 `application/zip` 和 `X-Orbit-Project`。
- MCP 使用 `POST /mcp/workspaces/{slug}` 和相同的认证方式。支持应用、部署、指标、日志、域名、定时任务及工作流查询。
- 两个接口均不接受浏览器会话替代令牌。成员、令牌和仓库授权管理仅对具备相应权限的网页登录用户开放。工作空间模式拒绝旧版全局 API、MCP 和 OAuth 路由。

## 本地回归

以下命令依赖已缓存的 Rust 依赖、已安装的 web 依赖和支持 TypeScript 类型擦除的 Node。在仓库根目录执行。

```sh
cargo build --offline --locked -j2 -p orbit-cli --bin orbit
cargo build --offline --locked -p orbit-cli --bin orbit
(cd web && node --experimental-strip-types scripts/check-source.mjs)
(cd web && npm run typecheck && npm test && npm run build)
(cd web && ORBIT_TEST_CLI=../target/debug/orbit node scripts/check-workspaces.mjs)
RUST_MIN_STACK=16777216 ORBIT_TEST_HTTP=1 cargo test --offline --locked -j2 -p orbit-control --test workspaces -- --ignored
```

样例回归单独启动临时进程。原生回归使用回环端口、临时 SQLite、Rust 控制服务和编译后的控制台及 CLI。它验证同名应用、运行设置、环境变量脱敏、Edge Config、授权、角色变更、令牌撤销与 MCP 隔离。测试控制服务仅开放指定本地动作。Linux 构建运行时、真实 DNS 和证书、PostgreSQL 实例、GitHub、SMTP 与外部回调仍需独立环境联调。

## 系统管理页面回归

在仓库根目录执行 `cargo build --offline --locked -p orbit-server --example local-console` 后进入 web 目录。执行 `node scripts/check-instance-pages.mjs --dev` 测试 Vite 开发模式。执行 `npm run build && node scripts/check-instance-pages.mjs` 测试编译后的服务端渲染。测试只使用临时存储、随机本地端口和测试账号，不读取日常预览的 SMTP 设置，也不会投递邮件。它检查中英文页面、普通成员访问限制以及构建并发设置读写。测试完成后清除临时目录。

本地预览可保存并发限制，但未启动 Linux 构建器。备份和更新页提供本地操作说明，Git 集成读取本地配置状态。代理和 CLI 页按当前管理员的成员资格链接到工作空间授权页。
