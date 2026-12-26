# 客户端导入

订阅和 Portal 节点导入弹窗可选择 Anywhere、v2rayN 或 Shadowrocket。

- **v2rayN**：需要[支持 Nowhere 的专用版本](https://github.com/Mecozea/v2rayN/releases)。订阅支持一键导入；单节点复制链接后从剪贴板导入，或扫描二维码。
- **Shadowrocket**：订阅链接添加 `target=shadowrocket`，成功响应返回 UTF-8 节点列表的标准 Base64。二维码使用 `sub://` 加订阅 URL 的 Base64，一键导入使用 `shadowrocket://add/sub://…`。单节点直接使用 `shadowrocket://add/nowhere://…`。
- **Anywhere**：保持原有明文订阅和导入方式。

服务端按 `type`、`target`、`client`、`flag` 的顺序选择首个非空参数（与 Avaulon 一致），仅 Shadowrocket 输出 Base64。权限、流量、过期判断和订阅响应头沿用原有规则。错误响应保持明文。

此对接不转换节点协议；实际可用协议取决于客户端版本。尚需在实际安装的客户端上验证扫码、更新订阅和连接。
