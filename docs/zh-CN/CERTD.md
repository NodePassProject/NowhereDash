# Certd 证书管理

## 配置连接

在“系统设置 → SSL 证书”中保存 Certd 地址、Key ID 和 Key Secret，然后测试连接。

使用 Certd **user 范围**的 OpenKey：只允许开放接口的 `open` 范围只能获取证书，不能管理、触发流水线。接口采用 Certd 官方的 `x-certd-token` 签名协议。配置保存在现有系统配置表，无需新增表；Secret 不通过配置查询接口返回。修改地址或 Key ID 时必须重新填写 Secret；切换 Certd 实例前先解除旧绑定。

## 绑定已有流水线

1. 添加节点后，进入节点详情，点击“SSL 证书”；也可在系统设置中选择目标节点。
2. 加载并选择已有 Certd 流水线。
3. 对 `uploadCertToHost` 类型的 PEM 部署任务，自动读取证书路径、私钥路径和 SSH 授权 ID。多个部署任务需选择与节点对应的一项。
4. 不支持的插件、自定义脚本、动态路径可改为手动填写绝对路径。
5. 保存绑定，运行流水线，再查询证书与执行结果。

路径是**节点程序可见的文件路径**。Docker 宿主机的部署路径与容器挂载路径不一致时，使用手动填写，将绑定设置为容器内路径。绑定本身不证明文件已部署、SSH 主机正确或文件可读。

支持查询证书 SAN、有效期、剩余完整天数及最近执行状态。天数按实际 PEM 证书解析，到期不足一天显示 0，已过期显示负数。普通查询不返回私钥；显式“下载 PEM + 私钥”操作返回含 `fullchain.pem`、`privkey.pem` 的 ZIP。

## 输入域名创建流水线

第一版复用一条工作正常的参考流水线中的 DNS 申请配置，不依赖 Certd Plus 模板接口。

参考流水线需要：

- 恰好一个 `CertApply` 证书申请步骤，使用 `dns` 验证及已保存的 DNS 授权。
- 至少一个 `uploadCertToHost` 部署步骤，其证书引用指向该申请步骤的 `cert` 输出。
- 不包含依赖旧域名的非空 `domainsVerifyPlan`。

操作步骤：

1. 选择“输入域名创建”，加载并选择参考流水线。
2. 填写名称、域名，加载并选择目标节点的 SSH 授权（或输入其 ID）。该 SSH 授权必须预先存在于 Certd。
3. 填写目标证书和私钥路径，点击“创建并绑定”。
4. 点击“运行流水线”执行首次申请、部署；稍后查询结果。

新流水线仅包含申请和 SSH PEM 部署步骤，重新指定域名、SSH 授权与文件路径，不复制参考流水线的其他部署任务、脚本或通知。默认每天 03:00（Certd 调度器时区）运行检查，关闭强制续签，复用参考申请配置的续期窗口（未设置时为 20 天）。参考 DNS 授权必须拥有新域名所需的权限。

## Portal 使用

创建或编辑 Portal，选择 `tls=2` 后，可从当前节点的 Certd 绑定中填入证书和私钥路径。也保留手动输入。

此版本不自动重启或重载 Portal。请在 Certd 部署任务中按节点程序的实际能力配置重载；自动创建的流水线不会复制原有脚本，需要在 Certd 中补充。证书签发成功与目标节点实际使用新证书是两个独立状态，需核对运行结果和文件可见性。

## 面板 API

以下接口都需要 NowhereDash 登录令牌，前缀 `/api/certd`：

| 方法与路径 | 用途 |
| --- | --- |
| `GET /config`、`PUT /config` | 查询和保存连接配置 |
| `POST /test` | 检查连接与流水线读取权限 |
| `GET /pipelines?page=1` | 分页查询流水线，每页 50 条 |
| `GET /pipelines/:id` | 查询流水线名称及可识别的部署任务 |
| `GET /ssh-accesses` | 查询 SSH 授权的 ID、名称，不返回凭据 |
| `POST /pipelines` | 从参考 DNS 申请配置创建流水线并绑定节点 |
| `POST /pipelines/:id/trigger` | 提交执行，返回 historyId；不代表执行成功 |
| `GET /pipelines/:id/history` | 查询最近执行记录 |
| `GET /pipelines/:id/certificate` | 查询证书元数据，不触发自动申请 |
| `GET /pipelines/:id/download` | 显式下载 PEM 和私钥 ZIP |
| `GET /bindings?endpointId=1`、`PUT /bindings` | 查询、保存节点证书绑定 |
| `DELETE /bindings/:endpointId/:pipelineId` | 解除绑定；不删除 Certd 流水线或节点文件 |

创建流水线请求示例：

```json
{
  "sourceId": 12,
  "endpointId": 1,
  "accessId": 5,
  "domains": ["portal.example.com"],
  "title": "Portal certificate",
  "certPath": "/etc/nowhere/tls/fullchain.pem",
  "keyPath": "/etc/nowhere/tls/privkey.pem"
}
```
