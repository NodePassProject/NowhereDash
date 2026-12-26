# Egress 创建与管理（Nowhere 3.6.x）

本文独立描述当前 Egress，不沿用旧版 next、socks 或 Portal 创建参数。依据官方 [Egress 配置](https://github.com/NodePassProject/Nowhere/blob/main/docs/configuration.md#egress-url) 与 [部署说明](https://github.com/NodePassProject/Nowhere/blob/main/docs/egress.md)。

在主列表顶部选择“创建 Egress”，或通过“URL 创建”导入 `egress://`。已有 Egress 直接在主列表按类型筛选、编辑和启停。选中的服务器负责运行 Egress；表单里的 Portal 地址是它要连接的目标，二者可以是不同服务器。本机面板直接管理本机 OpenCtrl 中的 Egress，无需选择服务器。

Egress 通过所选载体连接 Portal，并在自身服务器访问业务目标。Portal 必须使用 `out=egress`，且对应监听已启用。共享密钥、Morph 开关以及启用时的 Grade/Cipher 必须匹配。

| 表单 | URL 参数 | 规则 |
| --- | --- | --- |
| Portal 地址、端口 | URL endpoint | 具体域名或 IP，端口 1–65535 |
| 连接载体 | `/tcp:PORT` 或 `/udp:PORT` | TLS 或 QUIC，只选一种 |
| 连接地址族 | `tcp4/tcp6/udp4/udp6` | 可选，默认双栈 |
| 共享密钥 | URL KEY | 32 位小写十六进制，须与 Portal 相同 |
| 证书指纹 | `pin` | 可选；自签证书使用经可信渠道核对的 SHA-256 指纹 |
| 服务器名称 | `sni` | 可选，默认 Portal 主机名 |
| Morph | `morph/grade/cipher` | 默认启用、Core、AES；关闭时不输出 grade/cipher |
| 目标源地址 | `dial` 或 `dial4/dial6` | 两种形式互斥；只绑定访问业务目标的连接 |
| 上传、下载限速 | `rate/etar` | 0–2147483647 Mbps，0 表示不限速 |

Egress 不使用 `tls/crt/key/out/in/next/socks`。面板使用显式载体路径，避免与 Portal 的简写端口含义混淆。留空指纹时保留 CA 与主机名验证；没有关闭验证的开关。

Egress 由独立 API 管理 OpenCtrl 实例，在主列表与 Portal 统一展示，通过类型区分，不加入 Portal 订阅。可创建、编辑、启停、重启和删除；编辑已停止的实例后仍保持停止。界面展示的是进程状态，不宣称已成功注册。无法解析的旧配置会保留管理入口但禁止编辑。

已在隔离的 Nowhere 3.6.2 实例验证 TLS Egress 创建、列表隔离、启停、重启、仅修改名称后保持停止，以及 Vector → Portal → Egress 的 TCP 业务转发；测试实例已清理。QUIC 业务转发尚未进行真实链路验证。

## 已有 Nowhere 的安装

正常 `install` 会检测面板托管目录和 PATH 中可运行的 Nowhere 3.x，跳过重复下载。也可显式指定：

```bash
sudo bash install.sh install nowhere --nowhere-binary /absolute/path/nowhere --yes
```

外部二进制会暂存为面板服务使用的独立副本，原二进制、原命令入口和原 Nowhere 服务不被替换；卸载只清理面板拥有的命令链接。已在托管目录的二进制保持原文件。

显式 `update` 仍执行版本下载、摘要校验和回滚流程，仅更新面板托管副本。指定版本不匹配时按指定版本下载；同时显式指定二进制和不匹配版本会报错。不可运行或低于 3.x 的显式二进制不会被采用。
