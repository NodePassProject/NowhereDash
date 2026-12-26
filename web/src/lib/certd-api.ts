import { apiFetch } from "./api-client";

export interface CertificateBinding {
  endpointId: number;
  pipelineId: number;
  title: string;
  stepId: string;
  certPath: string;
  keyPath: string;
}
export interface CertdCertificate {
  domains: string[];
  notBefore: string;
  notAfter: string;
  remainingDays: number;
  expired: boolean;
}
export interface CertdDeployment {
  stepId: string;
  title: string;
  accessId: number | string;
  certPath: string;
  keyPath: string;
}
export interface CertdPipeline {
  id: number;
  title: string;
  status: string;
}
export async function certdRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await apiFetch(`/api/certd${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if (!response.ok || !result.success)
    throw new Error(result.error || "Certd request failed");
  return result.data as T;
}
