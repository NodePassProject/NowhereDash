import type { NetworkPlan, PlanNode } from "./network-plan";
import type { PortalTunnel } from "./types/portal";
import type { EgressInstance, EgressConfig } from "./managed-instances";

export interface DeploymentAPI {
  portals(): Promise<PortalTunnel[]>;
  request(path: string, init?: RequestInit): Promise<any>;
  service(portal: PortalTunnel): {
    tcpPort: string;
    udpPort: string;
    tcpFamily: string;
    udpFamily: string;
  };
  key(): string;
  node(id: string, data: Partial<PlanNode["data"]>): void;
  event(
    kind: "entry" | "pin" | "reused" | "exit" | "done",
    title?: string,
  ): void;
}
const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

// Provision sequentially and report each committed resource immediately. Stable
// plan-scoped names recover even a successful POST whose response was lost.
export async function deployNetworkPlan(
  plan: NetworkPlan,
  options: { pin: string; restart: boolean },
  api: DeploymentAPI,
) {
  if (options.pin && !/^[a-f0-9]{64}$/.test(options.pin))
    throw new Error("Invalid SHA-256 fingerprint");
  const entry = plan.nodes.find((n) => n.data.role === "portal");
  if (!entry) throw new Error("Portal entry missing");
  const unique = `${plan.name.trim().slice(0, 32)}-${plan.id.slice(0, 8)}`;
  const live = await api.portals();
  let portal = entry.data.portalId
    ? live.find((p) => String(p.id) === entry.data.portalId)
    : live.find(
        (p) =>
          p.name === `${unique}-Portal` &&
          String(p.endpointId) === entry.data.endpointId,
      );
  if (entry.data.portalId && !portal)
    throw new Error("Linked Portal no longer exists; select it again");
  if (!portal) {
    const body = await api.request(
      "/api/tunnels",
      json({
        endpointId: Number(entry.data.endpointId),
        name: `${unique}-Portal`,
        listenHost: "*",
        tcpPort: entry.data.carrier === "tcp" ? entry.data.port : "",
        udpPort: entry.data.carrier === "udp" ? entry.data.port : "",
        sharedKey: api.key(),
        morph: "1",
        grade: "core",
        cipher: "aes",
        tlsMode: "1",
        out: "egress",
        restart: options.restart,
        enableLogStore: true,
      }),
    );
    portal = body.tunnel;
    api.event("entry");
  }
  if (!portal) throw new Error("Missing Portal response");
  api.node(entry.id, {
    portalId: String(portal.id),
    instanceId: portal.instanceId || String(portal.id),
    state: "created",
  });
  if (!options.pin && portal.tlsMode !== "2") {
    api.event("pin");
    return { awaitingFingerprint: true };
  }
  const service = api.service(portal);
  const port = entry.data.carrier === "udp" ? service.udpPort : service.tcpPort;
  if (!port) throw new Error("Portal does not enable the selected carrier");
  if (!portal.sharedKey) throw new Error("Portal shared key is unavailable");
  await api.request(`/api/tunnels/${portal.id}/egress-outlet`, {
    method: "POST",
  });
  for (const n of plan.nodes.filter((n) => n.data.role === "egress")) {
    const body = await api.request(
      `/api/egresses?endpointId=${n.data.endpointId}`,
    );
    const list: EgressInstance[] = body.data || [];
    const exitName = `${unique}-${n.id.slice(0, 8)}`;
    const existing = list.find((r) =>
      n.data.instanceId ? r.id === n.data.instanceId : r.name === exitName,
    );
    const desired: EgressConfig = {
      portalHost: entry.data.host,
      portalPort: port,
      carrier: entry.data.carrier,
      family:
        entry.data.carrier === "udp" ? service.udpFamily : service.tcpFamily,
      sharedKey: portal.sharedKey,
      morph: portal.morph || "1",
      grade: portal.grade || "core",
      cipher: portal.cipher || "aes",
      pin: options.pin,
      sni: "",
      dial: "auto",
      dial4: "",
      dial6: "",
      rate: 0,
      etar: 0,
    };
    if (existing) {
      if (!existing.config)
        throw new Error(
          `${n.data.title}: existing Egress configuration cannot be read`,
        );
      const unchanged = (Object.keys(desired) as (keyof EgressConfig)[]).every(
        (k) => existing.config![k] === desired[k],
      );
      if (!unchanged || existing.restart !== options.restart)
        await api.request(
          `/api/egresses/${encodeURIComponent(existing.id)}`,
          json(
            {
              ...desired,
              endpointId: Number(n.data.endpointId),
              name: existing.name,
              restart: options.restart,
            },
            "PUT",
          ),
        );
      api.node(n.id, {
        instanceId: existing.id,
        state: "created",
        carrier: entry.data.carrier,
      });
      api.event("reused", n.data.title);
      continue;
    }
    api.node(n.id, { state: "creating" });
    const result = await api.request(
      "/api/egresses",
      json({
        ...desired,
        endpointId: Number(n.data.endpointId),
        name: exitName,
        restart: options.restart,
      }),
    );
    api.node(n.id, {
      instanceId: result.data.id,
      state: "created",
      carrier: entry.data.carrier,
    });
    api.event("exit", n.data.title);
  }
  api.event("done");
  return { awaitingFingerprint: false };
}
