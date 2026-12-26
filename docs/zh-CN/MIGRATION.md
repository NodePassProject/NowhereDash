# 迁移与升级指南

[English](../en/MIGRATION.md) | 简体中文

NowhereDash 是一个通过 OpenCtrl 管理 Nowhere 的 Portal-only 面板。包含 NodePass 隧道、client/server 实例或服务组装记录的旧面板数据，与 NowhereDash 当前数据模型不兼容。

## Nowhere 3.6.2 / OpenCtrl 2.2.1

面板已适配最新 3.6.x 稳定版 **3.6.2**，配套 OpenCtrl 仍为 **2.2.1**。安装器保持直接升级，不做兼容性预检，保留备份、API 健康检查和失败回滚。

- 表单、实体、API、URL 解析、SSE 同步、订阅和 Vector 导出新增 `grade=core|full`、`cipher=aes|chacha`，默认 `morph=1&grade=core&cipher=aes`。显式选择完整保留；关闭 Morph 时不输出 grade/cipher。即使关闭 Morph，也会拒绝无效等级或算法，与原生运行时一致。
- 生成分享链接显式包含 `net`、`morph`，开启 Morph 时同时包含 `grade/cipher`，遵循 3.6.2 配置文档。客户端导入包装链接保持这些参数。
- Portal 备份升级为 **格式 6**，保存 grade/cipher；格式 2–5 仍可读取，缺失字段采用当前默认值，不自动替换已有密钥或显式设置。
- 3.6 的 UDP Socket Extension 在数据报中携带目标/源地址，同一个 SOCKS5 UDP association 可访问多个目标。UDP 格式与 3.5.x 不同，包括 Portal–Egress 链路；telemetry 同时统计地址与载荷字节，面板不扣除地址开销。
- 3.6.1 修复 Direct UDP 地址缓存；3.6.2 修复 GRO 尾段、TLS UDP flush、QUIC draining/Flow 清理、无效地址数据报、Linux accept 与 CLI 退出，无需新增面板参数。
- OpenCtrl API 和 IPC 累计计数字段不变，流量计费继续独立于日志。

```bash
sudo nowhere-ctl update --openctrl-version v2.2.1 --nowhere-version v3.6.2
```

Windows：`install.ps1 update nowhere -OpenCtrlVersion v2.2.1 -NowhereVersion v3.6.2 -Yes`。

上游依据：[3.6.0](https://github.com/NodePassProject/Nowhere/releases/tag/v3.6.0)、[3.6.1](https://github.com/NodePassProject/Nowhere/releases/tag/v3.6.1)、[3.6.2](https://github.com/NodePassProject/Nowhere/releases/tag/v3.6.2)、[配置文档](https://github.com/NodePassProject/Nowhere/blob/v3.6.2/docs/configuration.md)。

## 历史版本：Nowhere 3.3.0 / OpenCtrl 2.2.1

当前验证组合为 Nowhere **3.3.0** 与 OpenCtrl **2.2.1**。安装器默认将两个组件直接升级到最新稳定版，不再以旧实例或版本组合兼容性阻止升级，保留自动备份、API 健康检查和失败回滚。现有 3.x 密钥和受支持的 URL 参数继续有效，无需在下述 NW3 适配之外新增数据库字段或备份版本，telemetry IPC 结构保持不变。

- **TLS Egress：**`out=egress` 现在可从已启用的 TCP/TLS 或 UDP/QUIC 监听接收出口注册，允许纯 TCP Portal；仍禁止显式 `dial/dial4/dial6`，包括 `auto`。使用 TLS Egress 前将 Portal 和 Egress 都升级到 3.3+，出口显式指定 `egress://KEY@relay.example/tcp:2000`；Egress 的简写 `HOST:PORT` 仍表示 QUIC。
- **多个出口：**运行时通过统一 FIFO 注册表选择 TLS/QUIC Egress，Hydra 自动维护 TLS 备用连接池，不新增 Portal URL 参数。没有可用出口时在 Flow 建立期限内等待；选定后不会自动切换载体、迁移 Flow 或重试。
- **Morph TCP 兼容性：**先升级客户端至原生 Vector 3.1+ 或支持认证 Prelude 的第三方版本，再将 Portal 升级至 3.2+。3.2 起拒绝旧的未认证 Prelude。密钥、`morph=0|1`、ALPN `nw3` 和已有分享链接均不变。
- **Morph UDP Prelude：**3.3 的 Morph QUIC 客户端在每个 UDP socket 首次发送前额外发送一个 12 字节数据报。`NOW_MORPH_UDP_PRELUDE=fade|full8|low7` 默认 `fade`，与 TCP 的 `NOW_MORPH_TCP_PRELUDE` 分开配置。
- **运行环境：**默认握手超时改为从共享密钥派生的 3–30 秒，仍可用 `NOW_HANDSHAKE_TIMEOUT` 显式覆盖。无效的超时、缓冲区、队列及适用的 Prelude 配置可能阻止启动。删除已移除的 `NOW_UDP_DATA_BUF_SIZE`；可选 `NOW_EGRESS_TLS_POOL_MAX` 和 `NOW_PORTAL_TLS_IDLE_MAX` 均默认 128。这些是本地运行环境配置，不是 URL 或表单字段。
- **SSE 与计费：**OpenCtrl 仍为 2.2.1，继续使用相同的 `/api/v2` 和 IPC 累计计数，流量计费保持独立于日志、连接重试及 Prelude 策略。

升级兼容客户端并备份节点状态后执行：

```bash
sudo nowhere-ctl update --openctrl-version v2.2.1 --nowhere-version v3.3.0
```

Windows：`install.ps1 update nowhere -OpenCtrlVersion v2.2.1 -NowhereVersion v3.3.0 -Yes`。

上游依据：[3.1.0](https://github.com/NodePassProject/Nowhere/releases/tag/v3.1.0)、[3.2.0](https://github.com/NodePassProject/Nowhere/releases/tag/v3.2.0)、[3.3.0](https://github.com/NodePassProject/Nowhere/releases/tag/v3.3.0)、[3.3 配置文档](https://github.com/NodePassProject/Nowhere/blob/v3.3.0/docs/configuration.md)。

## 历史版本：Nowhere 3.0.1 / OpenCtrl 2.2.1

Nowhere 3 与所有 2.x 对端不兼容，包括关闭 Morph 的连接，必须同步升级所有对端。OpenCtrl 2.2+ 要求 Nowhere 3+，安装器会在停止服务前拒绝不匹配的版本组合。

- 共享密钥必须为 32 位小写十六进制。需要主动生成并向所有对端分发同一密钥，面板不会自动替换旧密钥。
- Portal 使用 `out=direct`、`out=egress` 或 `out=[USER:PASS@]HOST:PORT`。旧 `next` 路由需要迁移为 Egress 拓扑，出口 `socks` 改为 `out`。导入和导出会拒绝仍启用的旧路由，避免静默变成直连。
- `dial` 与 `dial4`/`dial6` 互斥。`out=egress` 必须启用 QUIC，并禁止显式源地址绑定，包括 `auto`。
- Morph 默认值为 `1`，ALPN 固定为 `nw3`。Portal 不再使用 `up/down/mux/sni/pin/log`；Vector 只选择一种传输协议，本地 SOCKS 监听参数改为 `in`。
- 订阅使用 `nowhere://KEY@HOST:PORT?net=tcp|udp&morph=1`，TCP 和 QUIC 分别输出链接。备份格式升级为 5，包含 `out/dial4/dial6`，旧备份仍须满足新版参数校验。
- TLS 默认验证 CA 和主机名，也可指定准确的 SHA-256 指纹。Vector 导出窗口支持填写可信指纹连接自签名证书。临时证书会随 Portal 重启更换，需要稳定指纹时使用固定的 `tls=2` 证书。
- OpenCtrl API 仍为 `/api/v2`，保留字段 `config` 为空，以命令 URL 为准。显式空 config 清除旧展开配置，缺失 config 则保留已存配置。
- OpenCtrl 2.2 默认每 **1 秒**推送 SSE metrics，并转发子进程原始 stdout/stderr，包括证书指纹。流量继续依赖 IPC 累计计数，与日志完全独立；进程已启动不代表 IPC 已就绪。
- Nowhere 3.0.1 的 `NOW_MORPH_TCP_PRELUDE` 默认 `fade`，还可通过本地环境选择 `full8` 或 `low7`。

安装器直接升级二进制，不再检查旧实例兼容性。保留已有配置和密钥，备份控制器状态并检查升级后的 API；健康检查失败时恢复原部署。

兼容配置可使用：

```bash
sudo nowhere-ctl update --openctrl-version v2.2.1 --nowhere-version v3.0.1
```

Windows：`install.ps1 update nowhere -OpenCtrlVersion v2.2.1 -NowhereVersion v3.0.1 -Yes`。

上游版本：[Nowhere v3.0.1](https://github.com/NodePassProject/Nowhere/releases/tag/v3.0.1)、[OpenCtrl v2.2.1](https://github.com/NodePassProject/OpenCtrl/releases/tag/v2.2.1)。

## 升级前准备

1. 在 NowhereDash 的数据导入/导出页面导出 Portal-only 备份（如当前版本提供该入口）。
2. 停止服务，并复制持久化数据目录。
3. 使用 SQLite 时，请备份完整 `db/` 目录，不要只复制 `database.db`，因为 WAL 模式可能把最近提交的数据保存在辅助文件中。
4. 使用 PostgreSQL 时，请通过常规 PostgreSQL 工具创建数据库 dump。
5. 如果 `.env` 由容器或安装脚本之外的方式管理，请一并保存。
6. 记录 OpenCtrl 端点 API URL 和 API Key。

## 升级 Docker 部署

```bash
docker compose pull
docker compose up -d
docker compose logs --tail=100 nowheredash
```

随后打开界面确认：

- 不会意外进入 Setup 模式。
- OpenCtrl 端点在线。
- Portal 列表、实时状态和日志正常更新。
- 订阅地址 `/sub/portal?token=...` 仍能正确输出内容。

## 升级二进制/systemd 部署

如果通过 `scripts/install.sh` 安装：

```bash
sudo nowheredash-ctl update
sudo nowheredash-ctl status
sudo nowheredash-ctl logs
```

也可以直接调用安装器：

```bash
sudo /tmp/nowheredash-install.sh update dash --non-interactive
```

手动二进制部署时，请先停止服务，替换 `nowheredash` 二进制，再重新启动。保留原工作目录、`.env`、`db/` 和 `logs/`。

## 历史版本：Nowhere 2.0.x 升级至 2.1.1 / OpenCtrl 2.1.0

节点升级入口是 `sudo nowhere-ctl update`，端点页面复制的升级命令也会运行安装器的 `update nowhere`。`openctrl` 是同一节点安装目标的别名；两种写法都会一起下载、校验和替换 OpenCtrl 与 Nowhere。未指定版本时使用各自最新稳定 Release，沿用已有监听地址、API Key、实例配置及元数据。

指定本次验证过的版本组合：

```bash
sudo nowhere-ctl update --openctrl-version v2.1.0 --nowhere-version v2.1.1
```

Windows 使用 `install.ps1 update nowhere -OpenCtrlVersion v2.1.0 -NowhereVersion v2.1.1 -Yes`。Bash 安装器增加 `jq` 以安全处理实例 JSON；Linux 自动安装，macOS 可先运行 `brew install jq`。

- OpenCtrl 2.1.0 改用 `nowhere.telemetry` IPC，要求支持该接口的 Nowhere（至少 2.0.1）。Nowhere 2.1.1 已不再输出 EVENT，须配合 OpenCtrl 2.1.0 或以上。安装器在停止旧服务前检查这两项版本约束。
- `log=event` 已移除，支持 `none/debug/info/warn/error`。表单、旧备份导入、Portal/Vector 链接导出会将旧值转换为 `info`；节点安装器通过实例 API 迁移保存的 Portal/Vector URL。修改 URL 会重启对应实例，迁移前已停止的实例会恢复为停止状态。失败时回滚二进制、服务配置和升级前保存的实例状态。
- `morph=0|1` 参数不变，但 2.1 的 Morph 与 2.0.x 不兼容。启用 Morph 的 Portal、Vector、原生 `next` 及第三方客户端必须同步升级；`morph=0` 不受该兼容性变化影响。
- 新增环境变量 `NOW_MORPH_TCP_PRELUDE=low7|full8`，默认 `low7`，仅影响主动 TCP 客户端。它不是 URL 参数，无需新增隧道表单字段。
- 删除环境变量 `NOW_REPORT_INTERVAL`，应从自定义服务配置中移除。`NOW_TELEMETRY_INTERVAL` 默认 `1s`；OpenCtrl 的 SSE 指标仍默认每 5 秒发送一次，状态及用户操作立即推送。
- TCP/UDP 独立端口、地址族、TLS、rate/etar、SOCKS、next、up/down、mux、sni/pin 的 URL 配置规则沿用 2.0。

流量统计读取 OpenCtrl SSE 的累计 `tcprx/tcptx/udprx/udptx`，与运行日志、日志落盘开关独立。合并推送或重连后仍应按累计差值记账，不能把每次快照再作为新增流量相加。OpenCtrl 2.1.0 保留跨实例进程重启的累计值，显式 reset 后从零继续累计；`mode`、`pool` 固定为零。

OpenCtrl 与它启动的 Nowhere 子进程必须共享用户、临时目录及进程命名空间。安装器中的父子进程满足这些条件；Linux 的 `PrivateTmp=true` 不妨碍它们相互通信。容器部署时应将两者放在同一容器中。TUI 采集器也须进入相同环境；普通宿主机或 sidecar 无法直接读取该 IPC。

证书 SHA-256 指纹改为 Nowhere 的 INFO 日志，但 **OpenCtrl 丢弃子进程 stdout/stderr，不会将指纹转发到 SSE**。面板实时日志来自 IPC 的运行事件、已完成访问及丢失通知。需要固定 pin 时，可使用 `tls=2` 的实际证书文件计算指纹；重新单独启动一个 `tls=1` 实例会生成不同证书，其指纹不能替代已有实例的指纹。

上游依据：[Nowhere 2.1.0](https://github.com/NodePassProject/Nowhere/releases/tag/v2.1.0)、[Nowhere 2.1.1](https://github.com/NodePassProject/Nowhere/releases/tag/v2.1.1)、[OpenCtrl 2.1.0 文档](https://github.com/NodePassProject/OpenCtrl/blob/v2.1.0/docs/master.md)。

## 从旧面板迁移

包含旧 tunnel/client/server/service 字段的导出文件不能直接导入 NowhereDash。建议按以下流程迁移：

1. 在每个节点安装或升级 Nowhere 与 OpenCtrl。
2. 将 OpenCtrl `/api/v2` 端点添加到 NowhereDash。
3. 将每个需要保留的业务重新创建为 Nowhere `portal://` 实例。
4. 校验生成的 `nowhere://` URL 与二维码。
5. 基于新的 Portal 列表重新创建订阅。
6. 确认流量和订阅拉取正常后，再停用旧面板。

## 数据库迁移

NowhereDash 支持 SQLite 和 PostgreSQL，数据库类型在 Setup 阶段选择。当前没有自动在线转换数据库的命令。

推荐流程：

1. 从旧实例导出 Portal-only 备份。
2. 部署一个新的 NowhereDash 实例。
3. 在 Setup 向导中选择目标数据库。
4. 导入 Portal-only 备份。
5. 重新创建或核对 OpenCtrl 端点和订阅。

生产环境迁移时，建议旧实例先停服保留，直到新实例通过登录、端点、Portal、订阅等检查。

## 回滚

只有在拥有升级前匹配备份时，回滚才是安全的。

- Docker：停止容器，恢复 `db/` 和 `.env`，固定到旧镜像 tag 后重新启动。
- systemd/二进制：停止服务，恢复旧二进制和数据备份后重新启动。
- PostgreSQL：将升级前 dump 恢复到干净数据库。

除非发布说明明确支持，不要让旧二进制连接较新的数据库。

## 排错

- 升级后进入 Setup：检查 `.env` 是否存在，且包含 `DB_DRIVER`。
- SQLite 数据缺失：恢复完整 `db/` 目录，包括备份时存在的 `database.db-wal` 和 `database.db-shm`。
- 端点离线：检查 OpenCtrl API URL、API Key、TLS 模式和防火墙规则。
- 订阅返回空内容：确认关联的 Portal 正在运行，且未超过到期时间或流量限制。

## 技术支持

- NowhereDash Issues: https://github.com/NodePassProject/NowhereDash/issues
- Nowhere Issues: https://github.com/NodePassProject/Nowhere/issues
- OpenCtrl Issues: https://github.com/NodePassProject/OpenCtrl/issues
