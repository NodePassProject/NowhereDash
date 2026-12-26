import { useEffect, useState } from "react";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Chip,
  Input,
  Select,
  SelectItem,
  Tab,
  Tabs,
} from "@heroui/react";
import { useTranslation } from "react-i18next";
import { apiGet } from "@/lib/api-client";
import {
  certdRequest,
  type CertificateBinding,
  type CertdCertificate,
  type CertdDeployment,
  type CertdPipeline,
} from "@/lib/certd-api";

type Node = { id: number; name: string; url: string };
type Config = { baseUrl: string; keyId: string; hasSecret: boolean };
type History = {
  id: number;
  status: string;
  createTime: string;
  endTime: string | null;
};

export default function CertdSettings({ endpointId }: { endpointId?: number }) {
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const text = (cn: string, en: string) => (zh ? cn : en);
  const [config, setConfig] = useState<Config>({
    baseUrl: "",
    keyId: "",
    hasSecret: false,
  });
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [nodes, setNodes] = useState<Node[]>([]);
  const [node, setNode] = useState(endpointId ? String(endpointId) : "");
  const [bindings, setBindings] = useState<CertificateBinding[]>([]);
  const [pipelines, setPipelines] = useState<CertdPipeline[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pipeline, setPipeline] = useState("");
  const [deployments, setDeployments] = useState<CertdDeployment[]>([]);
  const [step, setStep] = useState("");
  const [crt, setCrt] = useState("");
  const [key, setKey] = useState("");
  const [domains, setDomains] = useState("");
  const [accessId, setAccessId] = useState("");
  const [sshAccesses, setSshAccesses] = useState<
    { id: number; name: string }[]
  >([]);
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState("bind");
  const [certificates, setCertificates] = useState<
    Record<number, CertdCertificate>
  >({});
  const [histories, setHistories] = useState<Record<number, History[]>>({});

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function loadBindings() {
    setBindings(
      await certdRequest<CertificateBinding[]>(
        `/bindings${endpointId ? `?endpointId=${endpointId}` : ""}`,
      ),
    );
  }
  useEffect(() => {
    let active = true;
    Promise.all([
      certdRequest<Config>("/config"),
      certdRequest<CertificateBinding[]>(
        `/bindings${endpointId ? `?endpointId=${endpointId}` : ""}`,
      ),
      apiGet("/api/endpoints/simple").then(async (response) => {
        if (!response.ok) throw new Error("Cannot load nodes");
        return response.json() as Promise<Node[]>;
      }),
    ])
      .then(([cfg, rows, list]) => {
        if (!active) return;
        setConfig(cfg);
        setBindings(rows);
        setNodes(list);
      })
      .catch((e) => {
        if (active) setError(String(e.message));
      });
    return () => {
      active = false;
    };
  }, [endpointId]);
  async function loadPipelines(nextPage = 1) {
    const result = await certdRequest<{
      records: CertdPipeline[];
      total: number;
    }>(`/pipelines?page=${nextPage}`);
    setPipelines(result.records || []);
    setTotal(result.total);
    setPage(nextPage);
    setPipeline("");
    setDeployments([]);
    setStep("");
    setCrt("");
    setKey("");
  }
  async function selectPipeline(id: string) {
    const detail = await certdRequest<{ deployments: CertdDeployment[] }>(
      `/pipelines/${id}`,
    );
    setPipeline(id);
    setDeployments(detail.deployments);
    setStep("");
    setCrt("");
    setKey("");
    if (detail.deployments.length === 1)
      chooseDeployment(detail.deployments[0]);
  }
  function chooseDeployment(d: CertdDeployment) {
    setStep(d.stepId);
    setCrt(d.certPath);
    setKey(d.keyPath);
  }
  async function inspect(id: number) {
    const results = await Promise.allSettled([
      certdRequest<CertdCertificate>(`/pipelines/${id}/certificate`),
      certdRequest<History[]>(`/pipelines/${id}/history`),
    ]);
    const certificateResult = results[0];
    if (certificateResult.status === "fulfilled")
      setCertificates((old) => ({ ...old, [id]: certificateResult.value }));
    const historyResult = results[1];
    if (historyResult.status === "fulfilled")
      setHistories((old) => ({ ...old, [id]: historyResult.value }));
    const failures = results.filter((r) => r.status === "rejected");
    if (failures.length)
      throw new Error(
        failures
          .map((r) => (r.status === "rejected" ? r.reason.message : ""))
          .join("; "),
      );
  }
  async function saveBinding() {
    await certdRequest("/bindings", "PUT", {
      endpointId: Number(node),
      pipelineId: Number(pipeline),
      stepId: step,
      certPath: crt,
      keyPath: key,
    });
    await loadBindings();
    setMessage(
      text(
        "节点证书已绑定，部署情况请查询运行记录。",
        "Certificate bound. Check execution history for deployment status.",
      ),
    );
  }
  async function createPipeline() {
    const result = await certdRequest<CertificateBinding>(
      "/pipelines",
      "POST",
      {
        sourceId: Number(pipeline),
        endpointId: Number(node),
        accessId: Number(accessId),
        domains: domains.split(/[\s,，]+/).filter(Boolean),
        certPath: crt,
        keyPath: key,
        title,
      },
    );
    await loadBindings();
    setMessage(
      text(
        `流水线 #${result.pipelineId} 已创建并绑定。每日 03:00（Certd 时区）检查续期；请点击运行完成首次部署。`,
        `Pipeline #${result.pipelineId} created and bound. Daily renewal check at 03:00 (Certd timezone). Run it for the first deployment.`,
      ),
    );
  }
  return (
    <div className="space-y-5">
      {!endpointId && (
        <Card>
          <CardHeader className="flex-col items-start gap-1 px-6 pt-6">
            <h3 className="text-lg font-semibold">
              {text(
                "SSL 证书管理 · Certd",
                "SSL certificate management · Certd",
              )}
            </h3>
            <p className="text-sm text-default-500">
              {text(
                "连接私有 Certd，管理节点证书与申请部署流水线。",
                "Connect your Certd instance to manage node certificates and deployment pipelines.",
              )}
            </p>
          </CardHeader>
          <CardBody className="gap-4 p-6">
            <Input
              label={text("Certd 地址", "Certd URL")}
              placeholder="https://certd.example.com"
              value={config.baseUrl}
              onValueChange={(baseUrl) => setConfig({ ...config, baseUrl })}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Key ID"
                value={config.keyId}
                onValueChange={(keyId) => setConfig({ ...config, keyId })}
              />
              <Input
                autoComplete="new-password"
                label="Key Secret"
                type="password"
                value={secret}
                placeholder={
                  config.hasSecret
                    ? text("已保存，留空保留", "Saved; leave blank to retain")
                    : ""
                }
                onValueChange={setSecret}
              />
            </div>
            <p className="text-xs text-default-500">
              {text(
                "请使用 user 范围的 OpenKey。修改地址或 Key ID 时须重新输入 Secret。测试和流水线操作使用已保存配置。",
                "Use a user-scope OpenKey. Re-enter the secret when changing URL or Key ID. Operations use the saved configuration.",
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                color="primary"
                isDisabled={busy}
                onPress={() =>
                  void run(async () => {
                    setConfig(
                      await certdRequest<Config>("/config", "PUT", {
                        baseUrl: config.baseUrl,
                        keyId: config.keyId,
                        keySecret: secret,
                      }),
                    );
                    setSecret("");
                    setMessage(
                      text("Certd 配置已保存", "Certd configuration saved"),
                    );
                  })
                }
              >
                {text("保存配置", "Save configuration")}
              </Button>
              <Button
                variant="flat"
                isDisabled={busy || !config.hasSecret}
                onPress={() =>
                  void run(async () => {
                    await certdRequest("/test", "POST");
                    setMessage(
                      text(
                        "连接成功，流水线读取权限正常",
                        "Connected; pipeline read permission verified",
                      ),
                    );
                  })
                }
              >
                {text("测试连接", "Test connection")}
              </Button>
            </div>
          </CardBody>
        </Card>
      )}
      <Card>
        <CardHeader className="px-6 pt-6">
          <h3 className="text-lg font-semibold">
            {text("节点证书", "Node certificates")}
          </h3>
        </CardHeader>
        <CardBody className="gap-5 p-6">
          <p className="text-sm text-default-500">
            {text(
              "证书文件必须位于运行节点内；Docker 节点请使用容器内可见路径。绑定不代表部署成功，请核对 SSH 目标主机和执行结果。",
              "Files must be visible inside the node process/container. Binding does not verify deployment: check the SSH target and execution result.",
            )}
          </p>
          {bindings.length === 0 && (
            <p className="text-sm text-default-400">
              {text(
                "暂无证书绑定，可在下方添加。",
                "No certificate bindings. Add one below.",
              )}
            </p>
          )}
          {bindings.map((b) => {
            const cert = certificates[b.pipelineId];
            const history = histories[b.pipelineId]?.[0];
            return (
              <div
                key={`${b.endpointId}-${b.pipelineId}`}
                className="space-y-3 rounded-xl border border-divider p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {b.title}{" "}
                      <span className="text-default-400">#{b.pipelineId}</span>
                    </p>
                    <p className="text-xs text-default-500">
                      {nodes.find((n) => n.id === b.endpointId)?.name ||
                        `Node #${b.endpointId}`}
                    </p>
                  </div>
                  {cert && (
                    <Chip
                      color={
                        cert.expired
                          ? "danger"
                          : cert.remainingDays <= 30
                            ? "warning"
                            : "success"
                      }
                      variant="flat"
                    >
                      {cert.remainingDays} {text("天", "days")}
                    </Chip>
                  )}
                </div>
                <p className="break-all font-mono text-xs text-default-500">
                  {b.certPath}
                  <br />
                  {b.keyPath}
                </p>
                {cert && (
                  <p className="text-sm">
                    {cert.domains.join(", ")} · {text("到期", "Expires")}{" "}
                    {new Date(cert.notAfter).toLocaleString()}
                  </p>
                )}
                {history && (
                  <p className="text-xs text-default-500">
                    {text("最近执行", "Latest run")} #{history.id}:{" "}
                    {history.status} · {history.createTime}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="flat"
                    isDisabled={busy}
                    onPress={() => void run(() => inspect(b.pipelineId))}
                  >
                    {text(
                      "查询证书 / 运行结果",
                      "Check certificate / execution",
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="flat"
                    isDisabled={busy}
                    onPress={() =>
                      void run(async () => {
                        const response = await apiGet(
                          `/api/certd/pipelines/${b.pipelineId}/download`,
                        );
                        if (!response.ok) {
                          const result = await response.json();
                          throw new Error(result.error || "Download failed");
                        }
                        const url = URL.createObjectURL(await response.blob());
                        const link = document.createElement("a");
                        link.href = url;
                        link.download = `certd-${b.pipelineId}.zip`;
                        document.body.appendChild(link);
                        link.click();
                        link.remove();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      })
                    }
                  >
                    {text("下载 PEM + 私钥", "Download PEM + private key")}
                  </Button>
                  <Button
                    size="sm"
                    color="primary"
                    variant="flat"
                    isDisabled={busy}
                    onPress={() =>
                      void run(async () => {
                        const result = await certdRequest<{
                          historyId: number;
                        }>(`/pipelines/${b.pipelineId}/trigger`, "POST");
                        setMessage(
                          text(
                            `已提交执行 #${result.historyId}，请稍后查询运行结果。`,
                            `Execution #${result.historyId} submitted. Check the result shortly.`,
                          ),
                        );
                      })
                    }
                  >
                    {text("运行流水线", "Run pipeline")}
                  </Button>
                  <Button
                    size="sm"
                    color="danger"
                    variant="light"
                    isDisabled={busy}
                    onPress={() =>
                      void run(async () => {
                        await certdRequest(
                          `/bindings/${b.endpointId}/${b.pipelineId}`,
                          "DELETE",
                        );
                        await loadBindings();
                      })
                    }
                  >
                    {text("解除绑定", "Unbind")}
                  </Button>
                </div>
              </div>
            );
          })}
          <div className="border-t border-divider pt-4 space-y-4">
            <Tabs
              selectedKey={mode}
              onSelectionChange={(k) => setMode(String(k))}
              aria-label={text("证书添加方式", "Certificate setup mode")}
            >
              <Tab
                key="bind"
                title={text("绑定已有流水线", "Bind existing pipeline")}
              />
              <Tab
                key="create"
                title={text("输入域名创建", "Create by domain")}
              />
            </Tabs>
            {!endpointId && (
              <Select
                label={text("目标节点", "Target node")}
                selectedKeys={node ? [node] : []}
                onChange={(e) => setNode(e.target.value)}
              >
                {nodes.map((n) => (
                  <SelectItem key={String(n.id)}>{n.name}</SelectItem>
                ))}
              </Select>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="flat"
                isDisabled={busy}
                onPress={() => void run(() => loadPipelines())}
              >
                {text("加载流水线", "Load pipelines")}
              </Button>
              {total > 50 && (
                <>
                  <Button
                    size="sm"
                    isDisabled={busy || page <= 1}
                    onPress={() => void run(() => loadPipelines(page - 1))}
                  >
                    ←
                  </Button>
                  <span className="text-xs">
                    {page} / {Math.ceil(total / 50)}
                  </span>
                  <Button
                    size="sm"
                    isDisabled={busy || page * 50 >= total}
                    onPress={() => void run(() => loadPipelines(page + 1))}
                  >
                    →
                  </Button>
                </>
              )}
            </div>
            <Select
              label={
                mode === "create"
                  ? text(
                      "参考流水线（复用 DNS 授权）",
                      "Reference pipeline (reuse DNS authorization)",
                    )
                  : text("Certd 流水线", "Certd pipeline")
              }
              isDisabled={busy}
              selectedKeys={pipeline ? [pipeline] : []}
              onChange={(e) => {
                if (e.target.value)
                  void run(() => selectPipeline(e.target.value));
              }}
            >
              {pipelines.map((p) => (
                <SelectItem
                  key={String(p.id)}
                >{`#${p.id} ${p.title}`}</SelectItem>
              ))}
            </Select>
            {mode === "bind" && deployments.length > 0 && (
              <Select
                label={text(
                  "SSH PEM 部署任务（请确认目标主机）",
                  "SSH PEM deployment (verify target host)",
                )}
                selectedKeys={step ? [step] : []}
                onChange={(e) => {
                  const d = deployments.find(
                    (d) => d.stepId === e.target.value,
                  );
                  if (d) chooseDeployment(d);
                }}
              >
                {deployments.map((d) => (
                  <SelectItem
                    key={d.stepId}
                  >{`${d.title} · SSH #${d.accessId} · ${d.certPath}`}</SelectItem>
                ))}
              </Select>
            )}
            {mode === "bind" && (
              <Button
                size="sm"
                variant="light"
                isDisabled={busy}
                onPress={() => setStep("")}
              >
                {text("改为手动填写路径", "Enter paths manually")}
              </Button>
            )}
            {mode === "create" && (
              <>
                <p className="text-xs text-default-500">
                  {text(
                    "参考流水线需包含单个 CertApply 和 SSH 部署步骤，并使用可复用的 DNS 授权。新流水线只生成申请和 PEM 部署步骤，每日 03:00 检查续期，不复制脚本；首次运行及 Portal 重载须单独操作。",
                    "Reference needs one CertApply and an SSH deployment using reusable DNS authorization. Generates application and PEM deployment only, with a daily 03:00 renewal check. Scripts are not copied; run initially and configure Portal reload separately.",
                  )}
                </p>
                <Input
                  label={text("流水线名称", "Pipeline name")}
                  value={title}
                  onValueChange={setTitle}
                />
                <Input
                  label={text(
                    "域名（空格或逗号分隔）",
                    "Domains (space or comma separated)",
                  )}
                  placeholder="portal.example.com *.example.com"
                  value={domains}
                  onValueChange={setDomains}
                />
                <Button
                  size="sm"
                  variant="flat"
                  isDisabled={busy}
                  onPress={() =>
                    void run(async () => {
                      setSshAccesses(
                        await certdRequest<{ id: number; name: string }[]>(
                          "/ssh-accesses",
                        ),
                      );
                    })
                  }
                >
                  {text("加载 Certd SSH 授权", "Load Certd SSH authorizations")}
                </Button>
                {sshAccesses.length > 0 && (
                  <Select
                    label={text(
                      "选择目标节点的 SSH 授权",
                      "Select target node SSH authorization",
                    )}
                    selectedKeys={
                      sshAccesses.some((a) => String(a.id) === accessId)
                        ? [accessId]
                        : []
                    }
                    onChange={(e) => setAccessId(e.target.value)}
                  >
                    {sshAccesses.map((a) => (
                      <SelectItem
                        key={String(a.id)}
                      >{`#${a.id} ${a.name}`}</SelectItem>
                    ))}
                  </Select>
                )}
                <Input
                  label={text(
                    "Certd 中目标节点的 SSH 授权 ID",
                    "Target node SSH authorization ID in Certd",
                  )}
                  type="number"
                  min={1}
                  value={accessId}
                  onValueChange={setAccessId}
                />
              </>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label={text("节点证书路径", "Node certificate path")}
                placeholder="/etc/nowhere/tls/fullchain.pem"
                isReadOnly={mode === "bind" && !!step}
                value={crt}
                onValueChange={setCrt}
              />
              <Input
                label={text("节点私钥路径", "Node private key path")}
                placeholder="/etc/nowhere/tls/privkey.pem"
                isReadOnly={mode === "bind" && !!step}
                value={key}
                onValueChange={setKey}
              />
            </div>
            <Button
              color="primary"
              isLoading={busy}
              isDisabled={
                !node ||
                !pipeline ||
                !crt ||
                !key ||
                (mode === "create" &&
                  (!domains || !title || Number(accessId) <= 0))
              }
              onPress={() =>
                void run(mode === "bind" ? saveBinding : createPipeline)
              }
            >
              {mode === "bind"
                ? text("绑定到节点", "Bind to node")
                : text("创建并绑定", "Create and bind")}
            </Button>
          </div>
        </CardBody>
      </Card>
      {error && (
        <p
          role="alert"
          className="rounded-lg bg-danger-50 p-3 text-sm text-danger"
        >
          {error}
        </p>
      )}
      {message && (
        <p
          role="status"
          className="rounded-lg bg-success-50 p-3 text-sm text-success-700"
        >
          {message}
        </p>
      )}
    </div>
  );
}
