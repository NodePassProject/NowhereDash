import { useEffect, useState } from "react";
import {
  Button,
  Chip,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalHeader,
  Select,
  SelectItem,
  Spinner,
  Switch,
  Tab,
  Tabs,
} from "@heroui/react";
import { Icon } from "@iconify/react/dist/offline";
import { useTranslation } from "react-i18next";
import { addToast } from "@heroui/toast";
import { useManagement } from "@/components/providers/management-provider";
import { ConfirmationModal } from "@/components/ui/confirmation-modal";
import { apiFetch } from "@/lib/api-client";
import type { PortalTunnel } from "@/lib/types/portal";
import { portalServiceEndpoint } from "@/lib/portal-url";

import type {
  EgressConfig as Config,
  EgressInstance as Egress,
} from "@/lib/managed-instances";
const DEFAULT: Config = {
  portalHost: "",
  portalPort: "",
  carrier: "udp",
  family: "any",
  sharedKey: "",
  morph: "1",
  grade: "core",
  cipher: "aes",
  sni: "",
  pin: "",
  dial: "auto",
  dial4: "",
  dial6: "",
  rate: 0,
  etar: 0,
};
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await apiFetch(`/api/egresses${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Egress request failed");
  return data.data as T;
}
export default function EgressManagerModal({
  isOpen,
  onOpenChange,
  initialMode,
  initialEgress,
  initialEndpointId,
  onSaved,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  initialMode: "list" | "form";
  initialEgress?: Egress;
  initialEndpointId?: string;
  onSaved?: () => void | Promise<void>;
}) {
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const text = (cn: string, en: string) => (zh ? cn : en);
  const { mode, localEndpointId } = useManagement();
  const local = mode === "local";
  const [endpoints, setEndpoints] = useState<{ id: number; name: string }[]>(
    [],
  );
  const [endpoint, setEndpoint] = useState("");
  const [view, setView] = useState(initialMode);
  const [rows, setRows] = useState<Egress[]>([]);
  const [config, setConfig] = useState<Config>(DEFAULT);
  const [name, setName] = useState("");
  const [restart, setRestart] = useState(true);
  const [editing, setEditing] = useState<Egress | null>(null);
  const [deleting, setDeleting] = useState<Egress | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [dialMode, setDialMode] = useState("single");
  const [portalMode, setPortalMode] = useState("manual");
  const [portals, setPortals] = useState<PortalTunnel[]>([]);
  const [portalId, setPortalId] = useState("");
  const [portalsLoading, setPortalsLoading] = useState(false);
  const [portalError, setPortalError] = useState("");
  const [revision, setRevision] = useState(0);
  const linkedPortal = portalMode === "existing" && !!portalId;
  const query = local ? "" : `?endpointId=${encodeURIComponent(endpoint)}`;
  const update = <K extends keyof Config>(key: K, value: Config[K]) =>
    setConfig((old) => ({ ...old, [key]: value }));
  function resetForm() {
    setPortalMode("manual");
    setPortalId("");
    setConfig({ ...DEFAULT });
    setName("");
    setRestart(true);
    setEditing(null);
    setShowKey(false);
    setAdvanced(false);
    setDialMode("single");
  }
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setView(initialMode);
    resetForm();
    if (initialEgress) edit(initialEgress);
    if (initialEndpointId) setEndpoint(initialEndpointId);
    setError("");
    setRows([]);
    if (local) setEndpoint(String(localEndpointId));
    else
      apiFetch("/api/endpoints/simple")
        .then(async (r) => {
          if (!r.ok)
            throw new Error(text("无法读取服务器", "Cannot load servers"));
          return r.json();
        })
        .then((list) => {
          if (active) {
            setEndpoints(list);
            setEndpoint((old) =>
              list.some(
                (e: { id: number }) =>
                  String(e.id) === (initialEndpointId || old),
              )
                ? initialEndpointId || old
                : String(list[0]?.id || ""),
            );
          }
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    return () => {
      active = false;
    };
  }, [
    isOpen,
    local,
    localEndpointId,
    initialMode,
    initialEgress,
    initialEndpointId,
  ]);
  useEffect(() => {
    if (!isOpen || !endpoint || view !== "list") return;
    let active = true;
    setLoading(true);
    setError("");
    setRows([]);
    request<Egress[]>(query)
      .then((data) => {
        if (active) setRows(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, endpoint, revision, view]);
  useEffect(() => {
    if (!isOpen || portalMode !== "existing") return;
    let active = true;
    setPortalsLoading(true);
    setPortalError("");
    void (async () => {
      try {
        const all: PortalTunnel[] = [];
        for (let page = 1; ; page++) {
          const response = await apiFetch(
            `/api/tunnels?page=${page}&page_size=100`,
          );
          const body = await response.json();
          if (!response.ok)
            throw new Error(
              body.error || text("无法读取 Portal", "Cannot load Portals"),
            );
          all.push(
            ...(body.data || []).filter(
              (p: PortalTunnel) => p.type === "portal",
            ),
          );
          if (page >= (body.total_pages || 1)) break;
        }
        if (active) setPortals(all);
      } catch (e) {
        if (active) setPortalError(e instanceof Error ? e.message : String(e));
      } finally {
        if (active) setPortalsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isOpen, portalMode]);
  async function fillPortal(id: string) {
    setPortalId(id);
    const portal = portals.find((p) => String(p.id) === id);
    if (!portal) return;
    const service = portalServiceEndpoint(portal);
    const carrier = service.udpPort ? "udp" : "tcp";
    const host = portal.portalHost || service.host;
    setConfig((old) => ({
      ...old,
      portalHost: ["*", "0.0.0.0", "::", "[::]"].includes(host) ? "" : host,
      portalPort: carrier === "udp" ? service.udpPort : service.tcpPort,
      carrier,
      family: carrier === "udp" ? service.udpFamily : service.tcpFamily,
      sharedKey: portal.sharedKey || "",
      morph: portal.morph ?? "1",
      grade: portal.grade || "core",
      cipher: portal.cipher || "aes",
      sni: "",
      pin: "",
    }));
    setName((old) => old || `${portal.name}-Egress`);
    setBusy(true);
    setPortalError("");
    try {
      const response = await apiFetch(
        `/api/tunnels/${encodeURIComponent(id)}/egress-outlet`,
        { method: "POST" },
      );
      const body = await response.json();
      if (!response.ok || body.success === false)
        throw new Error(
          body.error ||
            text("切换 Portal 出口失败", "Could not change Portal outlet"),
        );
      setPortals((old) =>
        old.map((p) => (String(p.id) === id ? { ...p, out: "egress" } : p)),
      );
      if (portal.out !== "egress")
        addToast({
          title: text(
            "Portal 出口已切换为 Egress",
            "Portal outlet changed to Egress",
          ),
          color: "success",
        });
    } catch (e) {
      setPortalError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function edit(row: Egress) {
    if (!row.config) return;
    setEditing(row);
    setConfig({ ...DEFAULT, ...row.config });
    setName(row.name);
    setRestart(row.restart);
    setDialMode(row.config.dial4 || row.config.dial6 ? "dual" : "single");
    setAdvanced(true);
    setShowKey(false);
    setView("form");
  }
  return (
    <>
      <Modal
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (!busy) onOpenChange(open);
        }}
        placement="center"
        scrollBehavior="inside"
        size="3xl"
        classNames={{ base: "max-h-[90dvh]" }}
      >
        <ModalContent>
          <ModalHeader className="border-b border-divider px-6 py-4">
            Egress {text("远程出口", "remote exit")}
          </ModalHeader>
          <ModalBody className="gap-4 px-6 py-5">
            {!local && (
              <Select
                label={text("运行 Egress 的服务器", "Server running Egress")}
                placeholder={text("选择服务器", "Select server")}
                selectedKeys={endpoint ? [endpoint] : []}
                isDisabled={busy || !!editing}
                onChange={(e) => {
                  setEndpoint(e.target.value);
                  resetForm();
                }}
              >
                {endpoints.map((e) => (
                  <SelectItem key={String(e.id)}>{e.name}</SelectItem>
                ))}
              </Select>
            )}
            {initialMode === "list" && (
              <Tabs
                aria-label="Egress"
                selectedKey={view}
                isDisabled={busy}
                onSelectionChange={(key) => {
                  setView(String(key) as "list" | "form");
                  setError("");
                }}
              >
                <Tab key="list" title={text("出口实例", "Instances")} />
                <Tab
                  key="form"
                  title={
                    editing
                      ? text("编辑 Egress", "Edit Egress")
                      : text("创建 Egress", "Create Egress")
                  }
                />
              </Tabs>
            )}
            {view === "list" ? (
              <div className="space-y-3">
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="light"
                    isLoading={loading}
                    onPress={() => setRevision((n) => n + 1)}
                  >
                    {text("刷新", "Refresh")}
                  </Button>
                  <Button
                    size="sm"
                    color="primary"
                    onPress={() => {
                      resetForm();
                      setView("form");
                    }}
                  >
                    {text("新建 Egress", "New Egress")}
                  </Button>
                </div>
                {loading ? (
                  <Spinner size="sm" />
                ) : rows.length === 0 ? (
                  <p className="py-10 text-center text-sm text-default-500">
                    {text(
                      "此服务器暂无 Egress 实例",
                      "No Egress instances on this server",
                    )}
                  </p>
                ) : (
                  rows.map((row) => (
                    <div
                      key={row.id}
                      className="space-y-3 rounded-xl border border-divider p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">
                          {row.name}{" "}
                          <span className="ml-2 font-mono text-xs text-default-400">
                            {row.id}
                          </span>
                        </span>
                        <Chip
                          size="sm"
                          variant="flat"
                          color={
                            row.status === "running"
                              ? "success"
                              : row.status === "error"
                                ? "danger"
                                : "default"
                          }
                        >
                          {row.status === "running"
                            ? text("进程运行中", "Process running")
                            : row.status === "stopped"
                              ? text("已停止", "Stopped")
                              : row.status}
                        </Chip>
                      </div>
                      {row.config && (
                        <p className="break-all font-mono text-xs text-default-500">
                          Portal · {row.config.portalHost} ·{" "}
                          {row.config.portalPort} ·{" "}
                          {row.config.carrier === "tcp"
                            ? "TLS / TCP"
                            : "QUIC / UDP"}
                        </p>
                      )}
                      {row.configError && (
                        <p className="text-xs text-warning">
                          {row.configError}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="flat"
                          isDisabled={busy || !row.config}
                          onPress={() => edit(row)}
                        >
                          {text("编辑", "Edit")}
                        </Button>
                        {[
                          row.status === "running" ? "stop" : "start",
                          "restart",
                        ].map((action) => (
                          <Button
                            key={action}
                            size="sm"
                            variant="flat"
                            isDisabled={
                              busy ||
                              (action === "restart" && row.status !== "running")
                            }
                            onPress={() =>
                              void run(async () => {
                                await request(
                                  `/${encodeURIComponent(row.id)}/action${query}`,
                                  "POST",
                                  { action },
                                );
                                setRevision((n) => n + 1);
                              })
                            }
                          >
                            {action === "start"
                              ? text("启动", "Start")
                              : action === "stop"
                                ? text("停止", "Stop")
                                : text("重启", "Restart")}
                          </Button>
                        ))}
                        <Button
                          size="sm"
                          color="danger"
                          variant="light"
                          isDisabled={busy}
                          onPress={() => setDeleting(row)}
                        >
                          {text("删除", "Delete")}
                        </Button>
                      </div>
                    </div>
                  ))
                )}
                <p className="text-xs text-default-400">
                  {text(
                    "进程运行状态不代表已完成 Portal 注册。",
                    "A running process does not confirm successful Portal registration.",
                  )}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <Tabs
                  aria-label={text("Portal 信息来源", "Portal source")}
                  selectedKey={portalMode}
                  isDisabled={busy}
                  onSelectionChange={(key) => {
                    setPortalMode(String(key));
                    setPortalId("");
                    setPortalError("");
                  }}
                >
                  <Tab key="manual" title={text("手动填写", "Manual")} />
                  <Tab
                    key="existing"
                    title={text("选择已有 Portal", "Existing Portal")}
                  />
                </Tabs>
                {portalMode === "existing" && (
                  <Select
                    label={text("选择 Portal", "Select Portal")}
                    placeholder={text(
                      "从管理列表选择",
                      "Choose from managed Portals",
                    )}
                    isLoading={portalsLoading}
                    isDisabled={busy}
                    selectedKeys={portalId ? [portalId] : []}
                    onChange={(e) => void fillPortal(e.target.value)}
                  >
                    {portals.map((p) => (
                      <SelectItem key={String(p.id)} textValue={p.name}>
                        {p.name} · {p.portalHost || p.listenHost}
                      </SelectItem>
                    ))}
                  </Select>
                )}
                {portalError && (
                  <p role="alert" className="text-sm text-warning">
                    {portalError}
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label={text("名称", "Name")}
                    value={name}
                    onValueChange={setName}
                    isDisabled={busy}
                  />
                  <Input
                    label={text("Portal 地址", "Portal host")}
                    placeholder="portal.example.com"
                    value={config.portalHost}
                    onValueChange={(v) => update("portalHost", v.trim())}
                    isDisabled={busy || linkedPortal}
                  />
                  <Select
                    label={text("连接载体", "Connection carrier")}
                    selectedKeys={[config.carrier]}
                    isDisabled={busy || linkedPortal}
                    onChange={(e) => {
                      const carrier = e.target.value;
                      const portal =
                        portalMode === "existing"
                          ? portals.find((p) => String(p.id) === portalId)
                          : undefined;
                      if (!portal) {
                        update("carrier", carrier);
                        return;
                      }
                      const service = portalServiceEndpoint(portal);
                      setConfig((old) => ({
                        ...old,
                        carrier,
                        portalPort:
                          carrier === "udp" ? service.udpPort : service.tcpPort,
                        family:
                          carrier === "udp"
                            ? service.udpFamily
                            : service.tcpFamily,
                      }));
                    }}
                  >
                    <SelectItem key="tcp">TLS / TCP</SelectItem>
                    <SelectItem key="udp">QUIC / UDP</SelectItem>
                  </Select>
                  <Input
                    label={text("Portal 端口", "Portal port")}
                    type="number"
                    min={1}
                    max={65535}
                    value={config.portalPort}
                    onValueChange={(v) => update("portalPort", v)}
                    isDisabled={busy || linkedPortal}
                  />
                  <Select
                    label={text("连接地址族", "Connection address family")}
                    selectedKeys={[config.family]}
                    isDisabled={busy || linkedPortal}
                    onChange={(e) => update("family", e.target.value)}
                  >
                    <SelectItem key="any">IPv4 / IPv6</SelectItem>
                    <SelectItem key="4">IPv4</SelectItem>
                    <SelectItem key="6">IPv6</SelectItem>
                  </Select>
                  <Input
                    label={text("Portal 共享密钥", "Portal shared key")}
                    type={showKey ? "text" : "password"}
                    autoComplete="off"
                    value={config.sharedKey}
                    onValueChange={(v) => update("sharedKey", v.trim())}
                    isDisabled={busy || linkedPortal}
                    endContent={
                      <Button
                        isIconOnly
                        size="sm"
                        variant="light"
                        aria-label={text("显示或隐藏密钥", "Show or hide key")}
                        onPress={() => setShowKey((v) => !v)}
                      >
                        <Icon icon="lucide:eye" width={16} />
                      </Button>
                    }
                  />
                  <div className="flex h-14 items-center justify-between rounded-xl bg-default-100 px-3">
                    <span className="text-xs text-default-600">Morph</span>
                    <Switch
                      size="sm"
                      aria-label="Morph"
                      isSelected={config.morph !== "0"}
                      isDisabled={busy || linkedPortal}
                      onValueChange={(v) => update("morph", v ? "1" : "0")}
                    />
                  </div>
                  <div className="flex h-14 items-center justify-between rounded-xl bg-default-100 px-3">
                    <span className="text-xs text-default-600">
                      {text("自动重启", "Auto restart")}
                    </span>
                    <Switch
                      size="sm"
                      aria-label={text("自动重启", "Auto restart")}
                      isSelected={restart}
                      isDisabled={busy}
                      onValueChange={setRestart}
                    />
                  </div>
                  {config.morph !== "0" && (
                    <>
                      <Select
                        label={text("Morph 等级", "Morph grade")}
                        selectedKeys={[config.grade]}
                        isDisabled={busy || linkedPortal}
                        onChange={(e) => update("grade", e.target.value)}
                      >
                        <SelectItem key="core">Core</SelectItem>
                        <SelectItem key="full">Full</SelectItem>
                      </Select>
                      <Select
                        label={text("Morph 算法", "Morph cipher")}
                        selectedKeys={[config.cipher]}
                        isDisabled={busy || linkedPortal}
                        onChange={(e) => update("cipher", e.target.value)}
                      >
                        <SelectItem key="aes">AES-128-CTR</SelectItem>
                        <SelectItem key="chacha">ChaCha20-IETF</SelectItem>
                      </Select>
                    </>
                  )}
                  <Input
                    className="sm:col-span-2"
                    label={text(
                      "Portal 证书指纹 · SHA-256",
                      "Portal certificate fingerprint · SHA-256",
                    )}
                    placeholder={text(
                      "自签证书填写可信指纹；留空验证 CA 与主机名",
                      "Use a trusted pin for self-signed certificates; empty verifies CA and hostname",
                    )}
                    value={config.pin}
                    isDisabled={busy}
                    onValueChange={(v) => update("pin", v.trim().toLowerCase())}
                  />
                </div>
                <p className="text-xs text-default-500">
                  {text(
                    "Egress 主动连接 Portal，Portal 需配置 out=egress；共享密钥与 Morph 设置须一致。",
                    "Egress connects to Portal, which must use out=egress. Shared key and Morph settings must match.",
                  )}
                </p>
                <Button
                  size="sm"
                  variant="light"
                  onPress={() => setAdvanced((v) => !v)}
                >
                  {text("可选配置", "Optional settings")}
                  <Icon
                    icon="lucide:chevron-down"
                    className={advanced ? "rotate-180" : ""}
                    width={14}
                  />
                </Button>
                {advanced && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      label="SNI"
                      placeholder={config.portalHost || "portal.example.com"}
                      value={config.sni}
                      isDisabled={busy}
                      onValueChange={(v) => update("sni", v.trim())}
                    />
                    <Select
                      label={text(
                        "目标源地址绑定方式",
                        "Target source binding",
                      )}
                      selectedKeys={[dialMode]}
                      isDisabled={busy}
                      onChange={(e) => setDialMode(e.target.value)}
                    >
                      <SelectItem key="single">
                        {text("单一地址", "Single address")}
                      </SelectItem>
                      <SelectItem key="dual">IPv4 / IPv6</SelectItem>
                    </Select>
                    {dialMode === "single" ? (
                      <Input
                        label={text("目标源地址", "Target source address")}
                        placeholder="auto"
                        value={config.dial}
                        isDisabled={busy}
                        onValueChange={(v) => update("dial", v.trim())}
                      />
                    ) : (
                      <>
                        <Input
                          label="IPv4"
                          placeholder="auto"
                          value={config.dial4}
                          isDisabled={busy}
                          onValueChange={(v) => update("dial4", v.trim())}
                        />
                        <Input
                          label="IPv6"
                          placeholder="auto"
                          value={config.dial6}
                          isDisabled={busy}
                          onValueChange={(v) => update("dial6", v.trim())}
                        />
                      </>
                    )}
                    <Input
                      label={text("上传限速 (Mbps)", "Upload limit (Mbps)")}
                      type="number"
                      min={0}
                      max={2147483647}
                      value={String(config.rate)}
                      isDisabled={busy}
                      onValueChange={(v) => update("rate", Number(v))}
                    />
                    <Input
                      label={text("下载限速 (Mbps)", "Download limit (Mbps)")}
                      type="number"
                      min={0}
                      max={2147483647}
                      value={String(config.etar)}
                      isDisabled={busy}
                      onValueChange={(v) => update("etar", Number(v))}
                    />
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  {editing && (
                    <Button
                      variant="light"
                      isDisabled={busy}
                      onPress={() => {
                        resetForm();
                        setView("list");
                      }}
                    >
                      {text("取消编辑", "Cancel edit")}
                    </Button>
                  )}
                  <Button
                    color="primary"
                    isLoading={busy}
                    isDisabled={
                      (portalMode === "existing" &&
                        (!portalId || !!portalError || portalsLoading)) ||
                      !endpoint ||
                      !name.trim() ||
                      !config.portalHost ||
                      !config.portalPort ||
                      !config.sharedKey
                    }
                    onPress={() =>
                      void run(async () => {
                        await request(
                          editing ? `/${encodeURIComponent(editing.id)}` : "",
                          editing ? "PUT" : "POST",
                          {
                            ...config,
                            ...(local ? {} : { endpointId: Number(endpoint) }),
                            name: name.trim(),
                            restart,
                            dial:
                              dialMode === "single"
                                ? config.dial || "auto"
                                : "",
                            dial4:
                              dialMode === "dual" ? config.dial4 || "auto" : "",
                            dial6:
                              dialMode === "dual" ? config.dial6 || "auto" : "",
                          },
                        );
                        addToast({
                          title: text("Egress 已保存", "Egress saved"),
                          color: "success",
                        });
                        await onSaved?.();
                        resetForm();
                        setRevision((n) => n + 1);
                        if (initialMode === "form") onOpenChange(false);
                        else setView("list");
                      })
                    }
                  >
                    {text("保存 Egress", "Save Egress")}
                  </Button>
                </div>
              </div>
            )}
            {error && (
              <p
                role="alert"
                className="rounded-xl bg-danger-50 p-3 text-sm text-danger"
              >
                {error}
              </p>
            )}
          </ModalBody>
        </ModalContent>
      </Modal>
      <ConfirmationModal
        isOpen={!!deleting}
        onClose={() => {
          if (!busy) setDeleting(null);
        }}
        title={text("删除 Egress", "Delete Egress")}
        message={text(
          `确定删除 ${deleting?.name || ""}？此操作会移除该服务器上的出口实例。`,
          `Delete ${deleting?.name || ""}? This removes the exit instance from its server.`,
        )}
        isLoading={busy}
        onConfirm={() =>
          void run(async () => {
            if (deleting)
              await request(
                `/${encodeURIComponent(deleting.id)}${query}`,
                "DELETE",
              );
            setDeleting(null);
            setRevision((n) => n + 1);
          })
        }
      />
    </>
  );
}
