import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  CardBody,
  Tabs,
  Tab,
  Chip,
  Input,
  Select,
  SelectItem,
  Switch,
  Textarea,
} from "@heroui/react";
import { Icon } from "@iconify/react/dist/offline";
import { addToast } from "@heroui/toast";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useTheme } from "next-themes";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  useReactFlow,
  useNodesState,
  useEdgesState,
  addEdge,
  type Node,
  type NodeProps,
  type Connection,
  type Edge,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./network.css";
import { useManagement } from "@/components/providers/management-provider";
import { loadPortals, readJSON } from "@/lib/managed-instances";
import { portalServiceEndpoint } from "@/lib/portal-url";
import {
  serializePlan,
  validatePlan,
  type NetworkPlan,
  type PlanNode,
} from "@/lib/network-plan";
import type { PortalTunnel } from "@/lib/types/portal";
import { deployNetworkPlan } from "@/lib/network-deploy";

type FlowNode = Node<PlanNode["data"], "network">;
type Server = {
  id: number;
  name: string;
  hostname?: string;
  publicHost?: string;
  url?: string;
};
const STORAGE = "nowheredash-network-draft-v1";
function fresh(): NetworkPlan {
  return {
    version: 1,
    id: crypto.randomUUID(),
    name: "",
    nodes: [],
    edges: [],
  };
}
function restore(): NetworkPlan {
  try {
    const d = JSON.parse(localStorage.getItem(STORAGE) || "null");
    if (
      d?.version === 1 &&
      typeof d.id === "string" &&
      typeof d.name === "string" &&
      Array.isArray(d.nodes) &&
      Array.isArray(d.edges) &&
      d.nodes.every(
        (n: PlanNode) =>
          n?.data &&
          ["portal", "egress"].includes(n.data.role) &&
          n.position &&
          Number.isFinite(n.position.x) &&
          Number.isFinite(n.position.y),
      )
    )
      return d;
  } catch {}
  return fresh();
}
function NetworkNode({ data, selected }: NodeProps<FlowNode>) {
  const portal = data.role === "portal";
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  return (
    <div className="network-node">
      {!portal && <Handle type="target" position={Position.Left} />}
      <Card
        shadow="none"
        className={`border ${selected ? "border-primary" : "border-default-200"} bg-content1`}
      >
        <CardBody className="gap-3 p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <Icon
                icon={portal ? "lucide:radio-tower" : "lucide:route"}
                width={18}
                className="shrink-0 text-default-500"
              />
              <span className="truncate text-sm font-medium">{data.title}</span>
            </div>
            <Chip
              size="sm"
              variant="flat"
              color={portal ? "primary" : "success"}
            >
              {portal ? "Portal" : "Egress"}
            </Chip>
          </div>
          <p className="truncate text-xs text-default-500">
            {portal
              ? `${data.host || "—"}:${data.port || "—"}`
              : data.carrier === "tcp"
                ? "TLS / TCP"
                : "QUIC / UDP"}
          </p>
          <div className="flex items-center justify-between text-xs text-default-400">
            <span>
              {data.instanceId
                ? zh
                  ? "已创建"
                  : "Created"
                : data.state === "creating"
                  ? zh
                    ? "创建中"
                    : "Creating"
                  : zh
                    ? "草稿"
                    : "Draft"}
            </span>
            {data.instanceId && (
              <span className="font-mono">#{data.instanceId}</span>
            )}
          </div>
        </CardBody>
      </Card>
      {portal && <Handle type="source" position={Position.Right} />}
    </div>
  );
}
const nodeTypes = { network: NetworkNode };
export default function NetworkPage() {
  return (
    <ReactFlowProvider>
      <NetworkEditor />
    </ReactFlowProvider>
  );
}
function NetworkEditor() {
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const t = (a: string, b: string) => (zh ? a : b);
  const { mode, localEndpointId } = useManagement();
  const { resolvedTheme } = useTheme();
  const navigate = useNavigate();
  const [draft] = useState(restore);
  const [planId, setPlanId] = useState(draft.id);
  const [name, setName] = useState(draft.name);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(
    draft.nodes.map((n) => ({ ...n, type: "network" })),
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(draft.edges);
  const [servers, setServers] = useState<Server[]>([]);
  const [portals, setPortals] = useState<PortalTunnel[]>([]);
  const [selected, setSelected] = useState("");
  const [role, setRole] = useState<"portal" | "egress">("portal");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [checks, setChecks] = useState<string[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [pin, setPin] = useState("");
  const [restart, setRestart] = useState(true);
  const [review, setReview] = useState(false);
  const [saved, setSaved] = useState(false);
  const flow = useReactFlow<FlowNode>();
  const plan: NetworkPlan = useMemo(
    () => ({ version: 1, id: planId, name, nodes, edges }),
    [planId, name, nodes, edges],
  );
  const chosen = nodes.find((n) => n.id === selected);
  const entry = nodes.find((n) => n.data.role === "portal");
  const hasCreated = nodes.some((n) => n.data.instanceId);
  const endpointIds = servers.map((s) => String(s.id));
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const list: Server[] =
          mode === "local"
            ? await readJSON("/api/local/status").then((s) => [
                { id: localEndpointId, name: s.name, hostname: s.publicHost },
              ])
            : await readJSON("/api/endpoints/simple");
        const p = await loadPortals();
        if (active) {
          setServers(list);
          setPortals(p);
          setLoadError("");
        }
      } catch (e) {
        if (active) setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [mode, localEndpointId]);
  useEffect(() => {
    setSaved(false);
    setReview(false);
  }, [nodes, edges, name, pin, restart]);
  const patch = (id: string, value: Partial<PlanNode["data"]>) =>
    setNodes((old) => {
      const entryChange = old.find((n) => n.id === id)?.data.role === "portal";
      return old.map((n) =>
        n.id === id
          ? { ...n, data: { ...n.data, ...value } }
          : entryChange && value.carrier && n.data.role === "egress"
            ? { ...n, data: { ...n.data, carrier: value.carrier } }
            : n,
      );
    });
  const addServer = useCallback(
    (server: Server, position?: { x: number; y: number }) => {
      if (busy) return;
      if (role === "portal" && nodes.some((n) => n.data.role === "portal")) {
        addToast({
          title: t(
            "已有入口，请添加出口",
            "An entry already exists; add exits",
          ),
          color: "warning",
        });
        return;
      }
      const id = crypto.randomUUID();
      setNodes((old) => [
        ...old,
        {
          id,
          type: "network",
          position: position || {
            x: role === "portal" ? 120 : 550,
            y: 100 + old.filter((n) => n.data.role === role).length * 220,
          },
          data: {
            role,
            endpointId: String(server.id),
            title: server.name,
            host: server.publicHost || server.hostname || "",
            port: "2000",
            carrier:
              nodes.find((n) => n.data.role === "portal")?.data.carrier ||
              "udp",
          },
        },
      ]);
      setSelected(id);
    },
    [busy, hasCreated, role, nodes, setNodes, zh],
  );
  const isValidConnection = (c: Connection | Edge) =>
    nodes.find((n) => n.id === c.source)?.data.role === "portal" &&
    nodes.find((n) => n.id === c.target)?.data.role === "egress" &&
    !nodes.find((n) => n.id === c.target)?.data.instanceId &&
    !edges.some((e) => e.target === c.target);
  function template() {
    if (busy || hasCreated) return;
    const [a, b, c] = servers;
    if (!a || !b || !c) return;
    const p = crypto.randomUUID(),
      x = crypto.randomUUID(),
      y = crypto.randomUUID();
    setName(name || t("一进两出", "One entry · two exits"));
    setNodes([
      {
        id: p,
        type: "network",
        position: { x: 100, y: 220 },
        data: {
          role: "portal",
          endpointId: String(a.id),
          title: a.name,
          host: a.publicHost || a.hostname || "",
          port: "2000",
          carrier: "udp",
        },
      },
      {
        id: x,
        type: "network",
        position: { x: 540, y: 80 },
        data: {
          role: "egress",
          endpointId: String(b.id),
          title: b.name,
          host: "",
          port: "",
          carrier: "udp",
        },
      },
      {
        id: y,
        type: "network",
        position: { x: 540, y: 360 },
        data: {
          role: "egress",
          endpointId: String(c.id),
          title: c.name,
          host: "",
          port: "",
          carrier: "udp",
        },
      },
    ]);
    setEdges([
      { id: `${p}-${x}`, source: p, target: x },
      { id: `${p}-${y}`, source: p, target: y },
    ]);
    setSelected(p);
    setTimeout(() => flow.fitView({ padding: 0.25, maxZoom: 1 }), 50);
  }
  function choosePortal(id: string) {
    const p = portals.find((p) => String(p.id) === id);
    if (!p || !entry) return;
    const s = portalServiceEndpoint(p);
    const carrier = s.udpPort ? "udp" : "tcp";
    const host = p.portalHost || s.host;
    patch(entry.id, {
      portalId: id,
      endpointId: String(p.endpointId),
      title: p.name,
      host: ["*", "0.0.0.0", "::", "[::]"].includes(host) ? "" : host,
      port: carrier === "udp" ? s.udpPort : s.tcpPort,
      carrier,
    });
    setPin("");
  }
  function validate() {
    const errors = validatePlan(plan, endpointIds);
    setChecks(errors);
    setReview(errors.length === 0);
    return errors.length === 0;
  }
  function save(next: NetworkPlan = plan) {
    try {
      localStorage.setItem(STORAGE, serializePlan(next));
      setSaved(true);
    } catch {
      addToast({
        title: t("无法保存草稿", "Could not save draft"),
        color: "danger",
      });
    }
  }
  async function deploy() {
    if (!validate() || !entry) return;
    if (pin && !/^[a-f0-9]{64}$/.test(pin)) {
      setChecks([
        t(
          "证书指纹应为 64 位小写十六进制",
          "Fingerprint must be 64 lowercase hex characters",
        ),
      ]);
      return;
    }
    setBusy(true);
    setReview(false);
    setLog([]);
    let current = nodes;
    const record = (id: string, value: Partial<PlanNode["data"]>) => {
      current = current.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, ...value } } : n,
      );
      setNodes(current);
      save({ ...plan, nodes: current });
    };
    const note = (v: string) => setLog((old) => [...old, v]);
    try {
      const result = await deployNetworkPlan(
        plan,
        { pin, restart },
        {
          portals: loadPortals,
          request: readJSON,
          service: portalServiceEndpoint,
          key: () =>
            Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
              b.toString(16).padStart(2, "0"),
            ).join(""),
          node: record,
          event: (kind, title) => {
            const messages = {
              entry: t("Portal 入口已创建", "Portal entry created"),
              pin: t(
                "入口使用自签证书：请填写经可信渠道确认的 SHA-256 指纹，再部署出口。入口已保留，不会重复创建。",
                "Supply the Portal’s trusted SHA-256 fingerprint, then deploy exits. The entry is retained and will be reused.",
              ),
              reused: `${title} · ${t("复用已创建的 Egress", "Reused Egress")}`,
              exit: `${title} · ${t("Egress 已创建", "Egress created")}`,
              done: t(
                "编排实例已全部创建。注册与连通性请在主列表和日志中核对。",
                "All instances created. Verify registration and connectivity in the main list and logs.",
              ),
            };
            note(messages[kind]);
          },
        },
      );
      if (!result.awaitingFingerprint)
        addToast({
          title: t("编排创建完成", "Network created"),
          color: "success",
        });
    } catch (e) {
      note(
        `${t("停止部署，已成功的实例保留；可再次检查后继续：", "Deployment stopped; completed instances are retained. Retry after checking: ")}${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="network-page mx-auto w-full max-w-[1700px] pb-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">
            {t("网络编排", "Network orchestration")}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="flat" onPress={() => navigate("/tunnels")}>
            {t("实例列表", "Instances")}
          </Button>
          <Button
            variant="flat"
            isDisabled={busy}
            startContent={<Icon icon="lucide:save" width={16} />}
            onPress={() => save()}
          >
            {saved ? t("已保存", "Saved") : t("保存草稿", "Save draft")}
          </Button>
          <Button
            color="primary"
            isDisabled={busy || loading}
            onPress={validate}
            startContent={<Icon icon="lucide:check" width={17} />}
          >
            {t("检查并部署", "Review & deploy")}
          </Button>
        </div>
      </header>
      {loadError && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {loadError}
        </p>
      )}
      <div className="network-workspace overflow-hidden rounded-2xl border border-divider bg-content1">
        <aside className="network-library border-r border-divider p-4">
          <div className="mb-6">
            <p className="network-heading">{t("编排名称", "PLAN NAME")}</p>
            <Input
              size="sm"
              aria-label={t("编排名称", "Plan name")}
              value={name}
              onValueChange={setName}
              isDisabled={busy || hasCreated}
              placeholder={t("例如：亚洲入口", "e.g. Asia entry")}
            />
          </div>
          <p className="network-heading">{t("添加角色", "ADD ROLE")}</p>
          <Tabs
            aria-label={t("添加角色", "Add role")}
            size="sm"
            fullWidth
            selectedKey={role}
            onSelectionChange={(key) =>
              setRole(String(key) as "portal" | "egress")
            }
            className="mb-4"
          >
            <Tab key="portal" title="Portal" />
            <Tab key="egress" title="Egress" />
          </Tabs>
          <div className="mb-3 flex items-center justify-between">
            <p className="network-heading !mb-0">{t("可用节点", "SERVERS")}</p>
            <span className="text-xs text-default-400">
              {servers.length.toString().padStart(2, "0")}
            </span>
          </div>
          <p className="mb-3 text-xs text-default-400">
            {t("拖入画布，或点击添加", "Drag to canvas, or click to add")}
          </p>
          <div className="space-y-2">
            {servers.map((s) => (
              <button
                key={s.id}
                type="button"
                draggable={!busy && !(role === "portal" && !!entry)}
                disabled={busy || (role === "portal" && !!entry)}
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    "application/nowhere-server",
                    String(s.id),
                  );
                  e.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => addServer(s)}
                className="group flex w-full items-center gap-3 rounded-xl bg-default-100 p-3 text-left transition hover:bg-default-200 disabled:opacity-40"
              >
                <Icon
                  icon="lucide:server"
                  className="text-default-400 group-hover:text-primary"
                  width={18}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">
                    {s.name}
                  </span>
                  <span className="mt-1 block truncate text-xs text-default-400">
                    {s.publicHost || s.hostname || `#${s.id}`}
                  </span>
                </span>
                <Icon
                  icon="lucide:plus"
                  width={13}
                  className="text-default-300"
                />
              </button>
            ))}
          </div>
          {!loading && !servers.length && (
            <Button
              className="mt-3"
              size="sm"
              onPress={() => navigate("/endpoints")}
            >
              {t("先添加节点", "Add servers first")}
            </Button>
          )}
          <div className="mt-8 border-t border-divider pt-4">
            <p className="network-heading">{t("快速开始", "QUICK START")}</p>
            <Button
              fullWidth
              size="sm"
              variant="flat"
              isDisabled={servers.length < 3 || busy || hasCreated}
              onPress={template}
            >
              {t("一进两出模板", "One entry · two exits")}
            </Button>
            <p className="mt-3 text-xs leading-relaxed text-default-400">
              {t(
                "模板使用前三个节点。画布连线表示业务流向。",
                "Template uses the first three servers. Edges show business traffic direction.",
              )}
            </p>
          </div>
        </aside>
        <div
          className="network-canvas relative"
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={(e) => {
            e.preventDefault();
            const s = servers.find(
              (s) =>
                String(s.id) ===
                e.dataTransfer.getData("application/nowhere-server"),
            );
            if (s)
              addServer(
                s,
                flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }),
              );
          }}
        >
          <div className="pointer-events-none absolute left-5 top-5 z-10 flex items-center gap-2 rounded-full border border-divider bg-content1/90 px-3 py-1.5 text-xs text-default-400">
            <span className="size-1.5 rounded-full bg-primary" />
            {t("业务流向", "TRAFFIC FLOW")}
            <Icon icon="lucide:arrow-right" width={12} />
            {nodes.length} {t("角色", "roles")}
          </div>
          <ReactFlow<FlowNode>
            nodes={nodes.map((n) => ({ ...n, deletable: !n.data.instanceId }))}
            edges={edges.map((e) => ({
              ...e,
              deletable: !nodes.find((n) => n.id === e.target)?.data.instanceId,
            }))}
            nodeTypes={nodeTypes}
            forceColorMode={resolvedTheme === "dark" ? "dark" : "light"}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={(c) => setEdges((old) => addEdge(c, old))}
            isValidConnection={isValidConnection}
            onNodeClick={(_, n) => setSelected(n.id)}
            onPaneClick={() => setSelected("")}
            nodesDraggable={!busy}
            nodesConnectable={!busy}
            edgesReconnectable={false}
            deleteKeyCode={busy ? null : ["Delete"]}
            defaultViewport={{ x: 40, y: 40, zoom: 1 }}
            minZoom={0.3}
            maxZoom={1.25}
            defaultEdgeOptions={{
              type: "smoothstep",
              animated: false,
              style: { stroke: "hsl(var(--heroui-primary))", strokeWidth: 1.5 },
              markerEnd: { type: MarkerType.ArrowClosed, color: "#3b82f6" },
            }}
          >
            <Background
              gap={22}
              size={1}
              color={resolvedTheme === "dark" ? "#34343a" : "#dce2ea"}
            />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              nodeColor={(n) =>
                n.data.role === "portal" ? "#3b82f6" : "#22c55e"
              }
            />
          </ReactFlow>
          {!nodes.length && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="max-w-72 text-center">
                <div className="mx-auto mb-5 flex size-16 items-center justify-center rounded-2xl border border-default-200 bg-content1 shadow-sm">
                  <Icon
                    icon="lucide:network"
                    width={28}
                    className="text-primary"
                  />
                </div>
                <p className="font-medium">
                  {t("从一个入口开始", "Start with an entry")}
                </p>
                <p className="mt-2 text-xs leading-6 text-default-400">
                  {t(
                    "选择角色，将左侧节点拖入画布，再从 Portal 右侧连接到 Egress 左侧。",
                    "Choose a role, drag in a server, then connect Portal’s right handle to Egress’s left handle.",
                  )}
                </p>
              </div>
            </div>
          )}
        </div>
        <aside className="network-inspector border-l border-divider p-5">
          <div className="mb-5 flex items-center justify-between">
            <p className="network-heading !mb-0">
              {t("节点配置", "INSPECTOR")}
            </p>
            <Chip size="sm" variant="flat">
              {chosen
                ? chosen.data.role === "portal"
                  ? "Portal"
                  : "Egress"
                : t("未选择", "No selection")}
            </Chip>
          </div>
          {chosen ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-medium">{chosen.data.title}</h2>
                <p className="mt-1 text-xs text-default-400">
                  {chosen.id.slice(0, 8)}
                </p>
              </div>
              <Select
                size="sm"
                label={t("运行节点", "Server")}
                selectedKeys={[chosen.data.endpointId]}
                isDisabled={
                  busy || !!chosen.data.instanceId || !!chosen.data.portalId
                }
                onChange={(e) => {
                  const s = servers.find(
                    (s) => String(s.id) === e.target.value,
                  );
                  if (s)
                    patch(chosen.id, {
                      endpointId: String(s.id),
                      title: s.name,
                      ...(chosen.data.role === "portal"
                        ? { host: s.publicHost || s.hostname || "" }
                        : {}),
                    });
                }}
              >
                {servers.map((s) => (
                  <SelectItem key={String(s.id)}>{s.name}</SelectItem>
                ))}
              </Select>
              {chosen.data.role === "portal" ? (
                <>
                  <Select
                    size="sm"
                    label={t("入口配置", "Entry configuration")}
                    selectedKeys={[chosen.data.portalId || "new"]}
                    isDisabled={busy || hasCreated}
                    onChange={(e) => {
                      if (e.target.value === "new")
                        patch(chosen.id, { portalId: undefined });
                      else choosePortal(e.target.value);
                    }}
                  >
                    {[
                      { id: "new", name: t("新建 Portal", "Create Portal") },
                      ...portals,
                    ].map((p) => (
                      <SelectItem key={String(p.id)}>{p.name}</SelectItem>
                    ))}
                  </Select>
                  <Input
                    size="sm"
                    label={t("出口可达的入口地址", "Reachable entry host")}
                    value={chosen.data.host}
                    isDisabled={busy || hasCreated}
                    onValueChange={(host) => patch(chosen.id, { host })}
                  />
                  <Input
                    size="sm"
                    label={t("端口", "Port")}
                    type="number"
                    value={chosen.data.port}
                    isDisabled={
                      busy || !!chosen.data.instanceId || !!chosen.data.portalId
                    }
                    onValueChange={(port) => patch(chosen.id, { port })}
                  />
                  <Select
                    size="sm"
                    label={t("连接载体", "Carrier")}
                    selectedKeys={[chosen.data.carrier]}
                    isDisabled={busy || hasCreated}
                    onChange={(e) => {
                      const carrier = e.target.value as "tcp" | "udp";
                      const p = portals.find(
                        (p) => String(p.id) === chosen.data.portalId,
                      );
                      patch(chosen.id, {
                        carrier,
                        ...(p
                          ? {
                              port:
                                carrier === "udp"
                                  ? portalServiceEndpoint(p).udpPort
                                  : portalServiceEndpoint(p).tcpPort,
                            }
                          : {}),
                      });
                    }}
                  >
                    <SelectItem key="tcp">TLS / TCP</SelectItem>
                    <SelectItem key="udp">QUIC / UDP</SelectItem>
                  </Select>
                  <p className="text-xs leading-5 text-default-400">
                    {t(
                      "新入口使用自签证书；创建入口后，填写可信指纹再创建出口。已有入口会自动启用 Egress 出口。",
                      "New entries use self-signed certificates. Create the entry, supply its trusted pin, then create exits. Existing entries enable the Egress outlet automatically.",
                    )}
                  </p>
                </>
              ) : (
                <div className="rounded-xl bg-success/5 p-4 text-xs leading-6 text-default-500">
                  {t(
                    "出口主动接入 Portal。地址、密钥与 Morph 从入口自动继承。",
                    "This exit connects back to Portal. Host, key and Morph settings are inherited from the entry.",
                  )}
                </div>
              )}
              {!chosen.data.instanceId && (
                <Button
                  fullWidth
                  color="danger"
                  variant="light"
                  isDisabled={busy}
                  onPress={() => {
                    setNodes((old) => old.filter((n) => n.id !== chosen.id));
                    setEdges((old) =>
                      old.filter(
                        (e) => e.source !== chosen.id && e.target !== chosen.id,
                      ),
                    );
                    setSelected("");
                  }}
                >
                  {t("移出画布", "Remove from canvas")}
                </Button>
              )}
            </div>
          ) : (
            <p className="text-xs leading-6 text-default-400">
              {t(
                "点击画布节点查看和编辑配置。",
                "Select a node to inspect its configuration.",
              )}
            </p>
          )}
          <div className="mt-6 space-y-4 border-t border-divider pt-5">
            <p className="network-heading">{t("部署设置", "DEPLOYMENT")}</p>
            <Textarea
              size="sm"
              label={t(
                "Portal 可信指纹（可选）",
                "Trusted Portal pin (optional)",
              )}
              minRows={2}
              value={pin}
              isDisabled={busy}
              onValueChange={(v) => setPin(v.trim().toLowerCase())}
              placeholder="SHA-256"
            />
            <p className="text-xs leading-5 text-default-400">
              {t(
                "自签证书必填。CA 证书留空时验证 CA 与主机名。",
                "Required for self-signed certificates. Empty uses CA and hostname verification.",
              )}
            </p>
            <Switch
              size="sm"
              isSelected={restart}
              isDisabled={busy}
              onValueChange={setRestart}
            >
              {t("自动重启实例", "Auto restart instances")}
            </Switch>
            <p className="text-xs leading-5 text-default-400">
              {t(
                "多个出口由 Portal 按 FIFO 选择，不设置权重。",
                "Portal selects registered exits using FIFO; no weights.",
              )}
            </p>
          </div>
        </aside>
      </div>
      <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-default-400">
        <span>
          {t(
            "拖拽移动 · 滚轮缩放 · 选中连线后 Delete 删除",
            "Drag to move · Scroll to zoom · Select edge + Delete to remove",
          )}
        </span>
        <Button
          size="sm"
          variant="light"
          isDisabled={busy}
          onPress={() => {
            const p = fresh();
            setPlanId(p.id);
            setName("");
            setNodes([]);
            setEdges([]);
            setSelected("");
            setChecks([]);
            setLog([]);
            setPin("");
            localStorage.removeItem(STORAGE);
          }}
        >
          {t("新建空白编排", "New blank plan")}
        </Button>
      </footer>
      {checks.length > 0 && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-warning/20 bg-warning/5 p-4 text-sm text-warning"
        >
          {checks.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {review && (
        <section className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary/20 bg-primary/5 p-5">
          <div>
            <h2 className="font-medium">{name}</h2>
            <p className="mt-1 text-xs text-default-500">
              {entry?.data.title} →{" "}
              {nodes
                .filter((n) => n.data.role === "egress")
                .map((n) => n.data.title)
                .join(" / ")}
            </p>
            <p className="mt-2 text-xs text-default-400">
              {t(
                "将创建入口及出口实例；已有 Portal 的出口会改为 Egress。",
                "Creates entry and exit instances; switches an existing Portal’s outlet to Egress.",
              )}
            </p>
          </div>
          <Button
            color="primary"
            isLoading={busy}
            onPress={() => void deploy()}
          >
            {entry?.data.portalId
              ? t("部署出口", "Deploy exits")
              : t("开始创建", "Create network")}
          </Button>
        </section>
      )}
      {log.length > 0 && (
        <section
          aria-live="polite"
          className="mt-4 space-y-2 rounded-2xl border border-divider bg-content1 p-5"
        >
          <h2 className="mb-3 text-sm font-medium">
            {t("部署记录", "Deployment log")}
          </h2>
          {log.map((v, i) => (
            <p key={i} className="text-xs leading-6 text-default-500">
              <span className="mr-3 font-mono text-primary">
                {String(i + 1).padStart(2, "0")}
              </span>
              {v}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}
