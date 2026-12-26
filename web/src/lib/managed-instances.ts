import type { PortalTunnel } from "@/lib/types/portal";
import { apiFetch } from "@/lib/api-client";

export interface EgressConfig {
  portalHost: string;
  portalPort: string;
  carrier: string;
  family: string;
  sharedKey: string;
  morph: string;
  grade: string;
  cipher: string;
  sni: string;
  pin: string;
  dial: string;
  dial4: string;
  dial6: string;
  rate: number;
  etar: number;
}
export interface EgressInstance {
  id: string;
  name: string;
  status: PortalTunnel["status"];
  restart: boolean;
  config?: EgressConfig;
  configError?: string;
  totalRx?: number;
  totalTx?: number;
}
// Shared display fields; each role keeps its own configuration and API paths.
export type ManagedInstance = Omit<PortalTunnel, "type"> & {
  type: "portal" | "egress";
  role?: "portal" | "egress";
  egress?: EgressInstance;
};
export async function readJSON(path: string, options?: RequestInit) {
  const response = await apiFetch(path, options);
  const body = await response.json();
  if (!response.ok || body.success === false)
    throw new Error(body.error || body.message || `HTTP ${response.status}`);
  return body;
}
export async function loadPortals(query = ""): Promise<PortalTunnel[]> {
  const rows: PortalTunnel[] = [];
  for (let page = 1; ; page++) {
    const data = await readJSON(
      `/api/tunnels?page=${page}&page_size=100${query}`,
    );
    rows.push(
      ...(data.data || []).filter((r: PortalTunnel) => r.type === "portal"),
    );
    if (page >= (data.total_pages || 1)) return rows;
  }
}
export function egressDisplay(
  row: EgressInstance,
  endpoint: { id: number | string; name: string },
): ManagedInstance {
  const c = row.config;
  return {
    type: "egress",
    role: "egress",
    egress: row,
    id: `egress:${endpoint.id}:${row.id}`,
    instanceId: row.id,
    endpointId: endpoint.id,
    endpointName: endpoint.name,
    name: row.name,
    status: row.status,
    listenHost: c?.portalHost || "",
    listenPort: c?.portalPort || "",
    tcpPort: c?.carrier === "tcp" ? c.portalPort : "",
    udpPort: c?.carrier === "udp" ? c.portalPort : "",
    tcpFamily: c?.family,
    udpFamily: c?.family,
    network: c?.carrier,
    morph: c?.morph,
    grade: c?.grade,
    cipher: c?.cipher,
    restart: row.restart,
    totalRx: row.totalRx,
    totalTx: row.totalTx,
  };
}
export function instanceActionPath(row: ManagedInstance, action = false) {
  return row.role === "egress"
    ? `/api/egresses/${encodeURIComponent(row.instanceId!)}${action ? "/action" : ""}?endpointId=${encodeURIComponent(row.endpointId)}`
    : `/api/tunnels/${row.id}${action ? "/action" : ""}`;
}
export function exportEgressURL(c: EgressConfig) {
  const host = c.portalHost.includes(":")
    ? `[${c.portalHost.replace(/^\[|\]$/g, "")}]`
    : c.portalHost;
  const q = new URLSearchParams({ morph: c.morph });
  if (c.morph !== "0") {
    q.set("grade", c.grade);
    q.set("cipher", c.cipher);
  }
  for (const k of ["sni", "pin", "dial", "dial4", "dial6"] as const)
    if (c[k]) q.set(k, c[k]);
  if (c.rate) q.set("rate", String(c.rate));
  if (c.etar) q.set("etar", String(c.etar));
  return `egress://${c.sharedKey}@${host}/${c.carrier}${c.family === "any" ? "" : c.family}:${c.portalPort}?${q}`;
}
