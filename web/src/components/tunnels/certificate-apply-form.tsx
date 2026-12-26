import { useEffect, useRef, useState } from "react";
import { Button, Input, Select, SelectItem } from "@heroui/react";
import { useTranslation } from "react-i18next";
import {
  certdRequest,
  type CertificateBinding,
  type CertdDeployment,
  type CertdPipeline,
} from "@/lib/certd-api";
import { agentTask, agentStatus } from "@/lib/agent-api";
import {
  certificateRequest,
  type CertificateInventory,
  type NodeCertificate,
} from "@/lib/node-certificates-api";

type Job = {
  provider: string;
  id: string;
  pipelineId?: number;
  started: number;
};
export default function CertificateApplyForm({
  endpointId,
  certbotAvailable,
  certbotDomain,
  onDeployed,
}: {
  endpointId: number;
  certbotAvailable: boolean;
  certbotDomain: string;
  onDeployed: (record: NodeCertificate) => void;
}) {
  const { i18n } = useTranslation();
  const text = (cn: string, en: string) =>
    i18n.language.startsWith("zh") ? cn : en;
  const [provider, setProvider] = useState("certd");
  const [create, setCreate] = useState(false);
  const [pipelines, setPipelines] = useState<CertdPipeline[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pipeline, setPipeline] = useState("");
  const [deployments, setDeployments] = useState<CertdDeployment[]>([]);
  const [step, setStep] = useState("");
  const [domains, setDomains] = useState("");
  const [accesses, setAccesses] = useState<{ id: number; name: string }[]>([]);
  const [access, setAccess] = useState("");
  const [certPath, setCertPath] = useState("/etc/nowhere/tls/fullchain.pem");
  const [keyPath, setKeyPath] = useState("/etc/nowhere/tls/privkey.pem");
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const active = useRef(true);
  const deployed = useRef(onDeployed);
  deployed.current = onDeployed;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (e) {
      if (active.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function load(nextPage = 1) {
    const [list, auth] = await Promise.all([
      certdRequest<{ records: CertdPipeline[]; total: number }>(
        `/pipelines?page=${nextPage}`,
      ),
      certdRequest<{ id: number; name: string }[]>("/ssh-accesses"),
    ]);
    if (!active.current) return;
    setPipelines(list.records || []);
    setTotal(list.total);
    setPage(nextPage);
    setAccesses(auth);
    setPipeline("");
    setDeployments([]);
    setStep("");
  }
  function choose(dep: CertdDeployment) {
    setStep(dep.stepId);
    setCertPath(dep.certPath);
    setKeyPath(dep.keyPath);
  }
  useEffect(() => {
    if (!job) return;
    let cancelled = false;
    let pending = false;
    async function poll() {
      if (pending || cancelled) return;
      pending = true;
      try {
        if (Date.now() - job!.started > 20 * 60 * 1000)
          throw new Error(
            text(
              "等待超时；任务可能仍在运行，请在证书管理中检查。",
              "Timed out; the task may still be running. Check certificate management.",
            ),
          );
        let record: NodeCertificate | undefined;
        if (job!.provider === "certbot") {
          const status = await agentStatus(endpointId);
          const result = status.tasks?.find(
            (t) => t.id === job!.id && t.type === "result",
          );
          if (result?.error) throw new Error(result.error);
          if (result) {
            const data = await certificateRequest<CertificateInventory>(
              `?endpointId=${endpointId}`,
            );
            record = data.records.find(
              (r) =>
                r.provider === "certbot" &&
                r.domain === certbotDomain &&
                r.verified &&
                (!r.notAfter || new Date(r.notAfter).getTime() > Date.now()),
            );
            if (!record)
              throw new Error(
                text(
                  "任务已结束，但未确认有效证书部署。请检查 Agent 状态。",
                  "Task completed without a confirmed valid certificate. Check the Agent.",
                ),
              );
          }
        } else {
          const result = await certificateRequest<{
            ready: boolean;
            status?: string;
            certificate?: NodeCertificate;
          }>("/certd/confirm", {
            endpointId,
            pipelineId: job!.pipelineId,
            historyId: Number(job!.id),
          });
          if (["error", "canceled", "failed"].includes(result.status || ""))
            throw new Error(
              text(
                "Certd 签发或部署失败，请检查流水线运行日志。",
                "Certd issuance or deployment failed. Check pipeline logs.",
              ),
            );
          if (result.ready) record = result.certificate;
        }
        if (!cancelled && record) {
          setJob(null);
          deployed.current(record);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
          setJob(null);
        }
      } finally {
        pending = false;
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [job, endpointId, certbotDomain]);
  const locked = busy || !!job;
  return (
    <div className="space-y-3">
      <Select
        label={text("签发方式", "Issuance provider")}
        selectedKeys={[provider]}
        isDisabled={locked}
        onChange={(e) => setProvider(e.target.value)}
      >
        <SelectItem key="certd">
          {text(
            "Certd · 签发并通过 SSH 部署",
            "Certd · issue and deploy over SSH",
          )}
        </SelectItem>
        <SelectItem key="certbot" isDisabled={!certbotAvailable}>
          {text(
            "Agent Certbot · 在服务器签发",
            "Agent Certbot · issue on the server",
          )}
        </SelectItem>
      </Select>
      {!certbotAvailable && (
        <p className="text-xs text-default-500">
          {text(
            "Agent Certbot 适用于安装时已选择 Certbot 并录入域名、邮箱的节点。其他节点可使用 Certd。",
            "Agent Certbot requires a node installed with Certbot, domain and email configured. Other nodes can use Certd.",
          )}
        </p>
      )}
      {provider === "certbot" ? (
        <div className="space-y-3">
          <Input
            label={text("签发域名", "Certificate domain")}
            value={certbotDomain}
            isReadOnly
          />
          <p className="text-xs leading-relaxed text-default-500">
            {text(
              "使用录入节点时设置的 ACME 邮箱。Agent 在服务器运行 Certbot，签发或续期后部署到受管目录，确认成功再自动回填。需域名解析到此服务器且公网 80 端口可达。",
              "Uses the node's configured ACME email. Agent runs Certbot, deploys to its managed directory, then fills confirmed paths. DNS must point here and public port 80 must be reachable.",
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={!create ? "flat" : "light"}
              isDisabled={locked}
              onPress={() => {
                setCreate(false);
                setStep("");
              }}
            >
              {text("使用已有流水线", "Existing pipeline")}
            </Button>
            <Button
              size="sm"
              variant={create ? "flat" : "light"}
              isDisabled={locked}
              onPress={() => {
                setCreate(true);
                setStep("");
              }}
            >
              {text("为新域名创建", "Create for a new domain")}
            </Button>
            <Button
              className="ml-auto"
              size="sm"
              variant="light"
              isLoading={busy}
              isDisabled={!!job}
              onPress={() => void run(() => load())}
            >
              {text("加载 Certd 配置", "Load Certd options")}
            </Button>
          </div>
          {total > 50 && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                isDisabled={locked || page <= 1}
                onPress={() => void run(() => load(page - 1))}
              >
                ←
              </Button>
              <span className="text-xs">
                {page}/{Math.ceil(total / 50)}
              </span>
              <Button
                size="sm"
                isDisabled={locked || page * 50 >= total}
                onPress={() => void run(() => load(page + 1))}
              >
                →
              </Button>
            </div>
          )}
          <Select
            label={
              create
                ? text(
                    "参考流水线 · 复用 DNS 授权",
                    "Reference pipeline · reuse DNS authorization",
                  )
                : text("签发与部署流水线", "Issuance and deployment pipeline")
            }
            selectedKeys={pipeline ? [pipeline] : []}
            isDisabled={locked}
            onChange={(e) => {
              const id = e.target.value;
              if (!id) return;
              void run(async () => {
                const detail = await certdRequest<{
                  deployments: CertdDeployment[];
                }>(`/pipelines/${id}`);
                if (!active.current) return;
                setPipeline(id);
                setDeployments(detail.deployments);
                setStep("");
                if (!create && detail.deployments.length === 1)
                  choose(detail.deployments[0]);
              });
            }}
          >
            {pipelines.map((p) => (
              <SelectItem
                key={String(p.id)}
              >{`#${p.id} ${p.title}`}</SelectItem>
            ))}
          </Select>
          {create ? (
            <>
              <Input
                label={text("证书域名", "Certificate domains")}
                placeholder="portal.example.com"
                value={domains}
                isDisabled={locked}
                onValueChange={setDomains}
              />
              <Select
                label={text(
                  "此服务器在 Certd 中的 SSH 授权",
                  "This server's SSH authorization in Certd",
                )}
                selectedKeys={access ? [access] : []}
                isDisabled={locked}
                onChange={(e) => setAccess(e.target.value)}
              >
                {accesses.map((a) => (
                  <SelectItem
                    key={String(a.id)}
                  >{`#${a.id} ${a.name}`}</SelectItem>
                ))}
              </Select>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label={text("部署证书路径", "Deploy certificate to")}
                  value={certPath}
                  isDisabled={locked}
                  onValueChange={setCertPath}
                />
                <Input
                  label={text("部署私钥路径", "Deploy private key to")}
                  value={keyPath}
                  isDisabled={locked}
                  onValueChange={setKeyPath}
                />
              </div>
              <p className="text-xs text-default-500">
                {text(
                  "复用参考流水线的 DNS 授权，新建签发与 PEM 部署步骤。请确认 SSH 授权对应当前服务器、运行用户可读取目录；已有同路径文件会被部署覆盖。",
                  "Reuses DNS authorization and creates issuance/PEM deployment steps. Verify SSH targets this server and paths are readable; deployment replaces existing files at these paths.",
                )}
              </p>
            </>
          ) : (
            <Select
              label={text(
                "此服务器的 SSH PEM 部署步骤",
                "SSH PEM deployment step for this server",
              )}
              selectedKeys={step ? [step] : []}
              isDisabled={locked}
              onChange={(e) => {
                const d = deployments.find((d) => d.stepId === e.target.value);
                if (d) choose(d);
              }}
            >
              {deployments.map((d) => (
                <SelectItem
                  key={d.stepId}
                  textValue={d.title}
                  description={`SSH #${d.accessId} · ${d.certPath}`}
                >
                  {d.title}
                </SelectItem>
              ))}
            </Select>
          )}
        </>
      )}
      {provider === "certd" && !create && (
        <Button
          size="sm"
          variant="light"
          isDisabled={locked || !pipeline || !step}
          onPress={() =>
            void run(async () => {
              await certdRequest("/bindings", "PUT", {
                endpointId,
                pipelineId: Number(pipeline),
                stepId: step,
              });
              const histories = await certdRequest<
                { id: number; status: string }[]
              >(`/pipelines/${pipeline}/history`);
              const success = histories.find((h) => h.status === "success");
              if (!success)
                throw new Error(
                  text(
                    "暂无成功的部署记录，请先申请并部署。",
                    "No successful deployment found. Issue and deploy first.",
                  ),
                );
              if (active.current) {
                setJob({
                  provider,
                  id: String(success.id),
                  pipelineId: Number(pipeline),
                  started: Date.now(),
                });
                setMessage(
                  text(
                    "正在核对已有部署与证书有效期。",
                    "Checking existing deployment and certificate validity.",
                  ),
                );
              }
            })
          }
        >
          {text(
            "读取此流水线已部署的证书",
            "Import this pipeline's deployed certificate",
          )}
        </Button>
      )}
      <Button
        color="primary"
        variant="flat"
        isLoading={locked}
        isDisabled={
          !endpointId ||
          (provider === "certd" &&
            (!pipeline ||
              (create
                ? !domains.trim() || !access || !certPath || !keyPath
                : !step)))
        }
        onPress={() =>
          void run(async () => {
            if (provider === "certbot") {
              const id = await agentTask(endpointId, "renew");
              if (active.current) setJob({ provider, id, started: Date.now() });
            } else {
              const binding = await certdRequest<CertificateBinding>(
                create ? "/pipelines" : "/bindings",
                create ? "POST" : "PUT",
                create
                  ? {
                      sourceId: Number(pipeline),
                      endpointId,
                      accessId: Number(access),
                      domains: domains.split(/[\s,，]+/).filter(Boolean),
                      certPath,
                      keyPath,
                      title: domains.trim(),
                    }
                  : { endpointId, pipelineId: Number(pipeline), stepId: step },
              );
              const result = await certdRequest<{ historyId: number }>(
                `/pipelines/${binding.pipelineId}/trigger`,
                "POST",
              );
              if (active.current)
                setJob({
                  provider,
                  id: String(result.historyId),
                  pipelineId: binding.pipelineId,
                  started: Date.now(),
                });
            }
            if (active.current)
              setMessage(
                text(
                  "已提交，正在等待签发与部署结果。成功后自动填入路径并保存证书记录。",
                  "Submitted. Waiting for issuance and deployment; paths and certificate record will be saved on success.",
                ),
              );
          })
        }
      >
        {text("申请并部署", "Issue and deploy")}
      </Button>
      {message && (
        <p role="status" className="text-xs text-primary">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
