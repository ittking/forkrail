# 发布 Linux x86_64 版本

1. 修改 `crates/cli/Cargo.toml` 中的版本号，例如从 `0.6.6` 升到 `0.6.7`。运行 `cargo metadata --format-version 1 >/dev/null` 更新锁文件，检查 `git diff Cargo.lock`。把源码、版本号和 Cargo.lock 一并合入 main。
2. 打开 [Forkrail server release](https://github.com/ittking/forkrail/actions/workflows/release.yml)，点击 **Run workflow**，选 **main** 和 **publish**。也可以运行下方命令。普通推送不会上线。
3. 查看 [Releases](https://github.com/ittking/forkrail/releases)。工作流先生成草稿，所有附件上传完成后才会设为 Latest。构建期间 main 有新提交会终止发布，请检查后重新运行。已有标签不会被覆盖。上传中断时先检查未发布的草稿，避免误发残缺版本。

```sh
gh workflow run release.yml -R ittking/forkrail --ref main -f mode=publish
```

`verify` 只运行更新逻辑测试和签名探测，`build` 编译并生成临时构建附件。只有 `publish` 发布新版。请勿手工创建没有签名附件的 Latest。

六个 Linux 程序和安装脚本来自 main。独立管理前端、基础文件系统、图片工具、工具清单及其许可说明固定使用 SHA-256 校验过的 v0.6.6 资产。升级这些依赖时请复核 `deploy/release/linux-x64.sh` 与第三方许可。此流程不生成 AWS、macOS、ARM 或 Windows 安装包。

production 环境仅允许 main 分支。环境密钥 FORKRAIL_RELEASE_KEY_PK8 保存 Base64 编码的 PKCS#8 发布私钥。构建任务只有读权限。签名任务使用固定摘要的 0.6.6 CLI，避免执行待发布的产物。保留 v0.6.6 附件。能修改 main 工作流的人员也可能使用发布密钥，请严格审查工作流变更。

## 服务器运维

在 Ubuntu 24.04 上将 update.sh 安装到 `/usr/local/sbin/forkrail-auto-update`，权限 0755，两个 unit 放在 `/etc/systemd/system/`。由 root 在 `/etc/forkrail/auto-update.env` 配置 DASHBOARD_HOST 和 ROUTER_IP，分别为管理域名和服务器本地监听 IP。执行 `systemctl daemon-reload` 和 `systemctl enable --now forkrail-auto-update.timer`。更新器独立于 Forkrail 安装包，修改更新器后单独部署。

每刻钟检查一次 Latest。仅升级到更高的正式版本。CLI 校验签名和包含版本号的摘要，再校验安装包。升级前后检查三个服务和管理页 HTTPS。异常后仅在新旧版本关系匹配时尝试回滚。异常或中断会保留 blocked 文件，后续更高版本仍可升级。

```sh
sudo systemctl list-timers forkrail-auto-update.timer
sudo journalctl -u forkrail-auto-update.service -n 60
sudo systemctl start forkrail-auto-update.service
```

手动回退前先执行 `sudo systemctl disable --now forkrail-auto-update.timer`，确认更新任务已结束，再执行 `sudo forkrail upgrade --back`。排除故障后，若要重试被隔离的版本，删除 `/var/lib/forkrail-auto-update/blocked-对应版本号` 文件。确认 Latest 已可用后再启用定时器。回滚仅涉及程序版本，不恢复业务数据库。
