import { apiFetch } from "./api-client";

export interface AgentCertificate {
  provider: string;
  domain?: string;
  certPath?: string;
  keyPath?: string;
  fingerprint?: string;
  notAfter?: string;
  ready: boolean;
  error?: string;
}
export interface AgentStatus {
  connectionMode: string;
  online: boolean;
  certificate: AgentCertificate;
  tasks: { type: string; id: string; action: string; error?: string }[] | null;
}
export async function agentStatus(
  endpointId: number | string,
): Promise<AgentStatus> {
  const response = await apiFetch(
    `/api/endpoints/${encodeURIComponent(endpointId)}/agent`,
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Cannot read Agent status");
  return data;
}
export async function agentTask(
  endpointId: number,
  action: "renew" | "update",
) {
  const response = await apiFetch(`/api/endpoints/${endpointId}/agent/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Cannot submit Agent task");
  return data.taskId as string;
}
