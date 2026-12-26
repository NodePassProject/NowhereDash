export interface PlanNode {
  id: string;
  position: { x: number; y: number };
  data: {
    role: "portal" | "egress";
    endpointId: string;
    title: string;
    host: string;
    port: string;
    carrier: "tcp" | "udp";
    portalId?: string;
    instanceId?: string;
    state?: string;
  };
}
export interface PlanEdge {
  id: string;
  source: string;
  target: string;
}
export interface NetworkPlan {
  version: 1;
  id: string;
  name: string;
  nodes: PlanNode[];
  edges: PlanEdge[];
}
function validHost(raw: string): boolean {
  const host = raw.replace(/^\[|\]$/g, "");
  if (
    !host ||
    /[/@?#%<>\s\\]/.test(host) ||
    ["*", "0.0.0.0", "::"].includes(host)
  )
    return false;
  try {
    const u = new URL(`http://${host.includes(":") ? `[${host}]` : host}`);
    return !!u.hostname && !u.port && u.pathname === "/";
  } catch {
    return false;
  }
}
export function validatePlan(
  plan: NetworkPlan,
  endpointIds: string[],
): string[] {
  const errors: string[] = [];
  const portals = plan.nodes.filter((n) => n.data.role === "portal");
  if (portals.length !== 1)
    errors.push("请保留一个 Portal 入口。 / Exactly one Portal is required.");
  if (!plan.nodes.some((n) => n.data.role === "egress"))
    errors.push("请添加至少一个 Egress 出口。 / Add at least one Egress.");
  if (!plan.name.trim()) errors.push("请填写编排名称。 / Enter a plan name.");
  const ids = new Set<string>();
  for (const n of plan.nodes) {
    if (ids.has(n.id)) errors.push("节点 ID 重复。 / Duplicate node ID.");
    ids.add(n.id);
    if (!endpointIds.includes(n.data.endpointId))
      errors.push(`${n.data.title}: 运行节点不存在 / Server unavailable`);
    if (
      n.data.role === "portal" &&
      (!validHost(n.data.host) ||
        !Number.isInteger(Number(n.data.port)) ||
        Number(n.data.port) < 1 ||
        Number(n.data.port) > 65535)
    )
      errors.push(
        `${n.data.title}: 填写可达地址与有效端口 / Reachable host and valid port required`,
      );
    const incoming = plan.edges.filter((e) => e.target === n.id);
    if (n.data.role === "egress" && incoming.length !== 1)
      errors.push(
        `${n.data.title}: 需要一条来自 Portal 的连线 / Connect to the Portal`,
      );
  }
  const pairs = new Set<string>();
  for (const e of plan.edges) {
    const a = plan.nodes.find((n) => n.id === e.source),
      b = plan.nodes.find((n) => n.id === e.target);
    if (!a || !b || a.data.role !== "portal" || b.data.role !== "egress")
      errors.push(
        "仅支持 Portal → Egress 业务连线。 / Only Portal → Egress connections are supported.",
      );
    const pair = `${e.source}:${e.target}`;
    if (pairs.has(pair)) errors.push("存在重复连线。 / Duplicate connection.");
    pairs.add(pair);
  }
  return [...new Set(errors)];
}
// Whitelist draft fields. Credentials and certificate contents never enter local storage.
export function serializePlan(plan: NetworkPlan) {
  return JSON.stringify({
    version: 1,
    id: plan.id,
    name: plan.name,
    nodes: plan.nodes.map((n) => ({
      id: n.id,
      position: n.position,
      data: {
        role: n.data.role,
        endpointId: n.data.endpointId,
        title: n.data.title,
        host: n.data.host,
        port: n.data.port,
        carrier: n.data.carrier,
        portalId: n.data.portalId,
        instanceId: n.data.instanceId,
        state: n.data.state,
      },
    })),
    edges: plan.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
    })),
  });
}
