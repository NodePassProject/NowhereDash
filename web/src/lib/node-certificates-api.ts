import { apiFetch } from "./api-client";

export interface NodeCertificate {
  id: string;
  endpointId: number;
  provider: "manual" | "certd" | "certbot";
  title: string;
  domain?: string;
  certPath: string;
  keyPath: string;
  notAfter?: string;
  recordedAt: string;
  verified: boolean;
  pipelineId?: number;
}
export interface CertificateInventory {
  records: NodeCertificate[];
  certbotAvailable: boolean;
  certbotDomain: string;
}
export async function certificateRequest<T>(
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await apiFetch(`/api/certificates${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok || !result.success)
    throw new Error(result.error || "Certificate request failed");
  return result.data as T;
}
