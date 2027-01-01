# Orbit 自动更新

服务端安装包包含更新脚本、`orbit-auto-update.service` 和 `orbit-auto-update.timer`。首次安装完成后自动启用计时器。后续安装或回滚会更新这些文件，并保留管理员对计时器的启用或停用状态。卸载 Orbit 会先停用计时器并停止更新任务，再删除更新器及其状态。

计时器每 15 分钟检查 ittking/orbit 的 Latest。它只考虑版本号更高的稳定服务端发行版。Orbit CLI 对版本专属的 SHA-256 文件进行签名验证，再核对安装包摘要。更新前后都检查三个 Orbit 服务及管理端 HTTPS。失败或中断时会隔离该版本，之后仍可检查更高版本。只有当保留的当前版本和上一版本与本次升级吻合时才尝试回滚。首次安装没有上一版本。

安装配置保存在 `/etc/orbit/server.env`。默认不设置官网和后台 origin，后台使用本机地址的 4747 端口；`ORBIT_APPS_DOMAIN` 会同步到 `ORBIT_BASE_DOMAIN`，也可以单独配置应用域。独立的官网和后台主机需要同时指定 `ORBIT_PUBLIC_ORIGIN`、`ORBIT_CONSOLE_ORIGIN` 和公共应用基准域。要取消已保存的独立 origin，请在重新运行安装器时显式将两个 origin 都设为空。

更新器默认直连本机路由器。有显式后台 origin 时，它用该域名和 443 端口进行 HTTPS 探测，并验证证书。自托管默认模式则探测本机 4747 端口；该探测允许自签证书，不带凭据，也不跟随重定向。只有路由器监听地址有特殊配置时，才需在 root 管理的 `/etc/orbit/auto-update.env` 中设置 `ORBIT_UPDATE_ROUTER_IP`。

```sh
sudo systemctl list-timers orbit-auto-update.timer
sudo journalctl -u orbit-auto-update.service -n 60
sudo systemctl start orbit-auto-update.service
```

手动回退前先停用计时器，并确认当前更新任务已结束，再运行 `sudo orbit upgrade --back`。回退只切换程序版本。排除故障后，如果要重试被隔离的版本，删除 `/var/lib/orbit-auto-update/blocked-版本号`，再启用计时器。

## 发布接口与本地验证

服务端发布包的 `auto-update/` 目录需要包含三个更新器文件，`deploy/server/pack.sh` 会打包它们。稳定版的 `orbit-latest.json` 至少包含 `version` 和布尔值 `servers`。服务端包的签名摘要中，文件名必须为 `orbit-server-版本号-linux-x86_64.tar.gz`。发布信任根变更时，同步更新 `deploy/release/release-key.pub` 和 `deploy/server/install.sh` 的公钥，下载签名校验将使用此公钥。发布私钥不应出现在这些文件中。

运行 `bash deploy/auto-update/test.sh` 可在临时目录里验证版本比较、HTTPS 探测参数、异常隔离和回滚。测试用替身模拟系统服务、CLI 和网络请求。
