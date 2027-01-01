# 本地开发和预览

管理前端位于 web/，来自 forkrail/dashboard 的 57a57f1，独立许可和 NOTICE 保存在 web/。前后端变更一起提交到本仓库。建议在开发分支工作。使用 Node.js 24 或更新版本，在仓库根目录运行以下命令。

```sh
npm --prefix web ci
FORKRAIL_DATA=sample npm --prefix web run dev -- --host 127.0.0.1 --strictPort
```

打开 http://127.0.0.1:3040/ 。示例模式支持热更新，使用 Acme 数据，不加载香港服务器凭据。合并前运行 `npm --prefix web run typecheck` 和 `npm --prefix web test`。

# 标签发布 Linux x86_64 版本

1. 发布前修改 crates/cli/Cargo.toml 中的版本号，运行 `cargo metadata --format-version 1 >/dev/null` 更新 Cargo.lock 并检查差异。将版本号、锁文件和开发变更合入 main。
2. 确认 main 最新提交为待发布版本，推送同名稳定版标签。以下以 0.6.7 为例。单独推送 main 不发布。

```sh
git switch main
git pull --ff-only origin main
git tag -a v0.6.7 -m "Forkrail 0.6.7"
git push origin refs/tags/v0.6.7
```

3. 查看 [Actions](https://github.com/ittking/forkrail/actions)。标签任务调度 main 上的发布工作流。仅接受对应 main 最新提交、匹配 CLI 版本且高于 Latest 的 vX.Y.Z 标签。构建期间保持 main 不变。工作流测试前端、编译六个 Linux 程序、构建当前前端和图片工具、签名并上传草稿，完成后发布为 Latest。基础文件系统和工具清单取自校验过的 v0.6.6。目标为 Ubuntu 24.04 x86_64。
4. 标签仍然匹配时，可在检查并处理残缺草稿后用 `gh workflow run release.yml -R ittking/forkrail --ref main -f mode=publish -f tag=v0.6.7` 重试。不覆盖已有正式包。verify 用固定工具测试前端打包和签名，build 执行完整构建，两者都不发布。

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
