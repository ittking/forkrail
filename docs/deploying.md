# 部署应用到 Orbit

本指南使用 Orbit 1.0.0 CLI 和已就绪的服务器。服务器安装与域名设置见[安装指南](install.md)。如果你没有管理权限，请向实例管理员获取正确的后台入口和项目权限。

## 登录并创建预览

在包含应用源码的目录运行以下命令。多应用仓库可以传入实际应用路径。提前检查依赖锁文件、构建命令和必要的环境变量。

```sh
orbit login https://console.orbit.oopc.cc
orbit whoami
orbit deploy .
```

默认创建预览。成功后打开 CLI 输出的预览 URL，核对页面和 API。到后台查看部署详情或用 `orbit ls PROJECT` 查找部署 ID。命令中的 `PROJECT` 和 `ID` 请换成实际项目名与部署 ID。

把密钥放到后台的项目环境变量中，并按预览或生产环境分别配置。不要提交明文密钥，也不要上传包含凭证的源码文件。环境变量改动通常需要重新部署才能用于运行中的应用。

## 生产发布与回滚

```sh
orbit deploy . --prod
orbit ls PROJECT
```

如果要复用一个已就绪的预览，可运行 `orbit promote ID`。预览和生产环境变量不一致时，请运行 `orbit redeploy ID --prod`，以生产配置重新部署。

已经有上一份生产部署时，可用 `orbit rollback PROJECT` 恢复上一份部署；也可用 `orbit rollback PROJECT --to ID` 指向可回滚的生产部署。回滚后检查生产 URL。部署回滚不会回退数据库或外部状态。

## 日志和故障排查

```sh
orbit inspect ID --logs
orbit logs PROJECT --since 1h --status 5xx
orbit logs PROJECT --app --since 1h
```

构建失败时先看安装依赖和构建输出。应用报错时先确定部署、路径和时间范围，再用 `orbit logs PROJECT --request REQUEST_ID` 定位问题。分享日志时应移除密钥、请求凭证和用户数据。

## 项目域名与 GitHub

项目的默认生产地址使用应用基准域，例如 `shop.apps.oopc.cc`。如需自定义域名，可在后台添加域名，或运行 `orbit domains add shop.example.com PROJECT`。请以后台或 CLI 返回的 DNS 记录为准。核对 DNS 和证书后再切换流量。若是独立自建实例，管理后台及应用地址会不同。

若实例已配置 GitHub App，可在项目设置中关联仓库，配置对应分支的部署流程。关联前确认 App 归属和所需的仓库权限。对于框架配置或 `vercel.json`，请核对当前 Orbit 所支持的配置项，再以预览验证。

## Deploy in English

Sign in with `orbit login https://console.orbit.oopc.cc` (or your instance's console URL). Run `orbit deploy .` from the app directory to create a preview. Verify it and configure production environment variables before running `orbit deploy . --prod`. Use `orbit inspect ID --logs` for build logs and `orbit logs PROJECT` for request logs. Use `orbit rollback PROJECT` only when the project has a previous production deployment. For custom domains, use the DNS records shown by Orbit for that exact hostname.
