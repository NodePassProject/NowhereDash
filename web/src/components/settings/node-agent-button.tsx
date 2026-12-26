import { useEffect, useState } from "react";
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalHeader,
} from "@heroui/react";
import { useTranslation } from "react-i18next";
import { agentStatus, agentTask, type AgentStatus } from "@/lib/agent-api";

export default function NodeAgentButton({
  endpointId,
}: {
  endpointId: number;
}) {
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () =>
      agentStatus(endpointId)
        .then((s) => {
          if (active) {
            setStatus(s);
            setError("");
          }
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    void refresh();
    const timer = open ? window.setInterval(refresh, 3000) : undefined;
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [endpointId, open]);
  const run = async (action: "renew" | "update") => {
    setBusy(true);
    setError("");
    try {
      await agentTask(endpointId, action);
      setStatus(await agentStatus(endpointId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if (status?.connectionMode !== "agent") return null;
  const pending = status.tasks?.some((t) => t.type === "task");
  return (
    <>
      <Button variant="flat" onPress={() => setOpen(true)}>
        {zh ? "Agent 管理" : "Manage Agent"}
      </Button>
      <Modal
        isOpen={open}
        onOpenChange={setOpen}
        scrollBehavior="inside"
        size="2xl"
      >
        <ModalContent>
          <ModalHeader>
            {zh ? "Agent 与节点维护" : "Agent and node maintenance"}
          </ModalHeader>
          <ModalBody className="space-y-3 pb-6">
            <p>
              {status.online
                ? zh
                  ? "Agent 已连接"
                  : "Agent connected"
                : zh
                  ? "Agent 离线"
                  : "Agent offline"}
            </p>
            {status.certificate.provider === "certbot" && (
              <div className="space-y-1 text-sm">
                <p>Certbot · {status.certificate.domain}</p>
                <p>
                  {status.certificate.ready
                    ? zh
                      ? "证书已部署"
                      : "Certificate deployed"
                    : zh
                      ? "证书尚未就绪"
                      : "Certificate not ready"}
                </p>
                {status.certificate.notAfter && (
                  <p>
                    {zh ? "到期时间：" : "Expires: "}
                    {new Date(status.certificate.notAfter).toLocaleString()}
                  </p>
                )}
                <p className="break-all font-mono text-xs">
                  {status.certificate.certPath}
                </p>
                <p className="break-all font-mono text-xs">
                  {status.certificate.keyPath}
                </p>
                {status.certificate.error && (
                  <p className="text-danger" role="alert">
                    {status.certificate.error}
                  </p>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {status.certificate.provider === "certbot" && (
                <Button
                  isDisabled={!status.online || busy || pending}
                  onPress={() => void run("renew")}
                >
                  {zh ? "检查续期并部署" : "Renew and deploy"}
                </Button>
              )}
              <Button
                color="primary"
                isDisabled={!status.online || busy || pending}
                onPress={() => void run("update")}
              >
                {zh ? "更新 OpenCtrl + Nowhere" : "Update OpenCtrl + Nowhere"}
              </Button>
            </div>
            <p className="text-xs text-default-500">
              {zh
                ? "更新沿用节点安装器的备份、健康检查与失败恢复；更新及证书生效可能短暂重启相关服务。"
                : "Updates use the installer backup, health check and recovery. Updates and certificate activation may briefly restart affected services."}
            </p>
            {error && (
              <p className="text-sm text-danger" role="alert">
                {error}
              </p>
            )}
            {status.tasks?.map((task) => (
              <div
                key={task.id}
                className="border-t border-divider pt-2 text-xs"
              >
                <span>
                  {task.action === "update"
                    ? zh
                      ? "节点更新"
                      : "Node update"
                    : zh
                      ? "证书续期"
                      : "Certificate renewal"}{" "}
                  ·{" "}
                  {task.type === "task"
                    ? zh
                      ? "执行中"
                      : "Running"
                    : task.error
                      ? zh
                        ? "失败"
                        : "Failed"
                      : zh
                        ? "完成"
                        : "Completed"}
                </span>
                {task.error && <p className="mt-1 text-danger">{task.error}</p>}
              </div>
            ))}
          </ModalBody>
        </ModalContent>
      </Modal>
    </>
  );
}
