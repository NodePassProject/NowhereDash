# Agent、端点连接与 Certbot

## 录入端点和生成脚本

“节点管理 → 节点脚本 → 引导添加”可以选择连接方向；“添加 API 节点”也提供进入脚本生成器的入口。

| 连接方式 | 管理通道 | 可选业务证书来源 |
| --- | --- | --- |
| Dash 主动连接 OpenCtrl | 原有 HTTP API、SSE | Certd、手动证书路径 |
| Agent 主动连接 Dash | 已认证的 WebSocket 连接，转发本地 OpenCtrl API 和 SSE | Certbot、Certd、手动证书路径 |

Agent 安装目前支持 Linux systemd。OpenCtrl 固定监听 `127.0.0.1` HTTP，管理端口不需要对公网开放。Agent 连接远程 Dash 时要求 HTTPS；本地联调允许使用回环 HTTP 加 SSH 反向转发。

选择 Certbot 后，在表单填写证书域名和 ACME 联系邮箱。生成的脚本携带 `--connection-mode agent`、`--certificate-provider certbot`、`--certificate-domain`、`--acme-email`。邮箱和域名由登录后的注册令牌绑定，安装回调不能替换这些选项。

脚本负责安装 Agent、自动检查并安装 Certbot（apt/dnf/yum）、写入 root 可读配置、执行首次证书申请和部署、安装 systemd 服务。首次签发失败仍保留管理连接，可在“Agent 管理”中重试。选择其他证书来源不会安装 Certbot。

## 两种独立的证书来源

Certd 保留既有签发、续期、SSH 部署与节点绑定流程。选择 Agent 连接方式也可以继续使用 Certd；SSH 部署是否可达仍取决于网络环境。此实现不把 Certd 私钥经 Agent 分发，也不复制 Certd 的全局 OpenKey 到节点。

Certbot 在节点本地运行，使用独立的 ACME 账户和证书谱系，不经过 Certd。Agent 不把 ACME 私钥或证书私钥发回 Dash。一个受管证书只由一个来源管理。

Certbot 第一版使用 standalone HTTP-01：域名需解析到节点，公网 80 端口可达且签发时可绑定。不支持通配符、自动停止其他 Web 服务或 DNS 插件；需要这些能力时继续使用 Certd。执行生成脚本会通过 `--agree-tos` 接受 ACME 服务条款，表单会说明这一点。

## Nowhere 的 tls=2

OpenCtrl 管理接口 TLS 与 Portal 业务 TLS 独立。Agent 模式使用回环 HTTP 管理接口，不会因此将 Portal 设为明文。

Certbot 的谱系名为 `nowheredash-<域名>`。签发和续期材料位于 `/etc/letsencrypt/live/nowheredash-<域名>/`。Agent 校验证书与私钥匹配、SAN 覆盖域名及有效时间，然后将证书对写入新的版本目录，设置运行组权限，通过一次符号链接切换激活。

Nowhere 使用的稳定路径是：

```text
/etc/nowhere/agent-tls/<域名>/current/fullchain.pem
/etc/nowhere/agent-tls/<域名>/current/privkey.pem
```

创建或编辑 Portal 时选择 `tls=2`，可直接通过 Certd 或节点已配置的 Agent Certbot 申请并部署，成功后自动填入路径；也可选择按服务器保存的历史证书记录，或手动记录已有路径。详见 [TLS 证书申请与清单](TLS-CERTIFICATES.md)。Agent 未确认受管证书就绪或证书已到期时，服务端拒绝使用受管路径创建、更新 Portal。

状态中的“已部署”表示证书对已校验并落盘；续期会检查相关实例重启后的运行状态，不代表已经验证公网 TLS 握手。容器路径映射和外部握手验证尚未自动化。

## 续期与节点更新

Agent 每 12 小时检查一次 Certbot 续期；也可在节点详情的“Agent 管理”中手动触发。证书未变化不会重复部署或重启。只重启使用该证书路径且原先处于运行状态的 Portal，保持停止的实例停止。激活失败时尝试切回旧版本并恢复原先运行的实例，失败原因回报到 Dash。

“更新 OpenCtrl + Nowhere”通过固定维护任务执行本地安装器，沿用安装器的发布摘要校验、备份、健康检查和失败恢复。目前更新目标为两个组件一起更新，不提供独立 Nowhere 更新或自动更新日程。

安装脚本在 `/etc/nowhere-agent/install.sh` 保留当前安装器，Agent 的固定更新入口为 `/opt/nowhere-agent/update-node`，不接受下发任意 shell 命令、执行路径或参数。更新日志保存在 `/var/lib/nowhere-agent/update.log`（root 可读）。

同一节点维护任务串行执行，任务收据和结果保存在 `/var/lib/nowhere-agent/tasks.json`。管理连接重连后回传结果，不重新执行已完成任务；进程在任务中途退出时，结果标为需要检查，不自动重放更新。任务历史目前保留最近 200 项。

## 凭据和恢复

注册回调一次性返回独立 Agent 凭据，服务器只保存摘要；节点配置位于 `/etc/nowhere-agent/config.json`（0600）。WebSocket 使用 Authorization 请求头，不把令牌放在 URL。OpenCtrl API Key 仍保留在现有端点模型中，供管理请求使用。

删除端点会撤销之后的 Agent 连接；已建立连接会在下一次心跳校验时关闭。现有直连端点默认保持原模式。普通 JSON 端点导出不包含 Agent 凭据摘要，跨数据库恢复 Agent 端点需重新注册；要完整保留连接凭据应备份数据库。

Agent 模式的本地 OpenCtrl 地址、API 前缀和 API Key 由节点配置管理，不支持只在 Dash 单边修改或重置。

## 本地联调

前端 `http://127.0.0.1:15173`，后端 `http://127.0.0.1:14000`，使用独立 SQLite 测试库。远端测试 Agent 经仅绑定回环地址的 SSH 转发访问本地后端。

自动化覆盖：反向 API、SSE、认证拒绝、固定维护任务、证书与私钥匹配、有效期和域名检查、原子部署、实例筛选、安装脚本参数和 Certbot 依赖安装。

真实公网 ACME 签发需要用户录入受控域名和邮箱；未提供之前不会代填或向证书服务提交账户申请。

## 本机面板部署模式

面板部署模式与端点连接方式分开：

- `MANAGEMENT_MODE=fleet`（默认）：集中管理多个端点，每个端点选择 Dash 直连或 Agent 反向连接。
- `MANAGEMENT_MODE=local`：面板只管理同机的 OpenCtrl/Nowhere，无需反向 Agent，也不需要录入端点。

安装本机面板：

```bash
sudo bash install.sh install all --management-mode local --yes
```

安装器先安装仅监听回环地址的 OpenCtrl 和 Nowhere，再把本地 API 地址、前缀和 API Key 写入 Dash 受限配置文件。Dash 使用独立数据库，启动时自动创建本机端点；之后启动复用同一 ID，保留 Portal 关联。不会把已有集中管理数据库自动转换为本机模式，避免误操作原有远程端点。

已有本地 OpenCtrl 的手动部署可配置：

```text
MANAGEMENT_MODE=local
LOCAL_OPENCTRL_URL=http://127.0.0.1:10101
LOCAL_OPENCTRL_API_PATH=/api/v2
LOCAL_OPENCTRL_API_KEY_FILE=/path/readable/by/dash/local-api-key
LOCAL_PUBLIC_HOST=node.example.com
DB_DRIVER=sqlite
DB_PATH=/path/to/separate/local-dashboard.db
```

也可以通过 `LOCAL_OPENCTRL_API_KEY` 注入密钥。不要将密钥放入 URL。`LISTEN_HOST=127.0.0.1` 可用于只监听本地的面板测试；默认面板监听地址不变。

本机模式首页直接进入“本机实例”，另有独立的 `/local` 本机概览，提供控制器状态、实时主机监控、连接检查与证书入口。创建实例和 URL 导入不需要端点 ID，后端自动绑定本机控制器，并拒绝其他端点 ID；旧节点管理地址自动跳转本机概览。添加端点、批量导入端点、注册令牌、Agent 接入和删除本机端点均由后端禁止。

安装器以服务器公网地址初始化客户端连接地址，也可用 `--local-public-host` 指定，之后在本机概览修改。此地址用于 Vector 和订阅导出，不改变 OpenCtrl 的回环监听。本机模式当前使用手动证书路径或现有 Certd；面板本身保持非 root 运行，不通过 Web 请求任意执行本机维护命令。

## Release 构建与安装

Agent 从 `cmd/agent` 独立构建，`CGO_ENABLED=0`、`-trimpath -ldflags='-s -w'`，不嵌入前端，也无需在节点安装 Go、Node.js 或面板。与 Dash 使用同一版本标签发布。

GitHub Release 提供 `nowheredash-agent_Linux_x86_64.tar.gz`、`nowheredash-agent_Linux_arm64.tar.gz`、`nowheredash-agent_Linux_armv7hf.tar.gz`、`nowheredash-agent_Linux_armv6hf.tar.gz` 和 `checksums.txt`。面板的包继续使用 `nowheredash_Linux_*` 命名。

引导安装命令使用面板版本对应的安装脚本标签，并传入 `--dash-version v<面板版本>`。脚本读取该 GitHub Release，选择机器架构对应的 Agent 包，校验 GitHub SHA-256 digest 或 `checksums.txt`，提取 `nowheredash-agent`，写入 root-only 配置和 systemd 服务，再开机启动。Agent 包缺少校验信息时停止安装。配置中的注册凭据由 Dash 返回，不包含在公开 Release 中。

示例（完整命令由“添加节点”生成，包含短期注册令牌）：

```bash
curl -fsSL https://raw.githubusercontent.com/NodePassProject/NowhereDash/v1.1.0/scripts/install.sh -o /tmp/nowheredash-install.sh
sudo bash /tmp/nowheredash-install.sh install nowhere --yes \
  --connection-mode agent --dash-version v1.1.0 \
  --register-url https://dash.example.com/api/endpoints/register \
  --register-token '<面板生成的短期令牌>'
```

正式和预发布均只由 Git 标签触发发布，标签必须与 `web/package.json` 版本一致。不要移动已发布标签。Agent 目前不静默自更新；节点运行时维护与 Agent 二进制升级是不同操作，后者需显式替换并重启 Agent 服务。
