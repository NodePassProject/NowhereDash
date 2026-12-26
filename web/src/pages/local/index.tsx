import { useCallback, useEffect, useState } from "react";
import { Button, Card, CardBody, Chip, Spinner, Input } from "@heroui/react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate } from "react-router-dom";
import { apiFetch } from "@/lib/api-client";
import { useManagement } from "@/components/providers/management-provider";
import SystemStatsCharts from "@/components/ui/system-stats-charts";
import NodeCertificatesButton from "@/components/settings/node-certificates-button";

interface LocalStatus {
  publicHost: string;
  id: number;
  name: string;
  status: string;
  os?: string;
  arch?: string;
  uptime?: number;
  instances: number;
  running: number;
  trafficTotal: number;
  lastCheck: string;
}
const bytes = (n: number) => {
  if (!n) return "0 B";
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${["B", "KB", "MB", "GB", "TB"][i]}`;
};

export default function LocalServerPage() {
  const { mode, loading } = useManagement();
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const navigate = useNavigate();
  const [data, setData] = useState<LocalStatus | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [publicHost, setPublicHost] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveHost = async () => {
    setSaving(true);
    try {
      const r = await apiFetch("/api/local/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          publicHost: (publicHost ?? data?.publicHost ?? "").trim(),
        }),
      });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error);
      await refresh();
      setPublicHost(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  const refresh = useCallback(async () => {
    const r = await apiFetch("/api/local/status");
    const result = await r.json();
    if (!r.ok) throw new Error(result.error || "Cannot read local server");
    setData(result);
    setError("");
  }, []);
  useEffect(() => {
    if (mode !== "local") return;
    let active = true;
    const load = () => {
      if (active)
        void refresh().catch((e) => {
          if (active) setError(e.message);
        });
    };
    load();
    const timer = window.setInterval(load, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [mode, refresh]);
  const check = async () => {
    setChecking(true);
    try {
      const r = await apiFetch("/api/local/reconnect", { method: "POST" });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  };
  if (loading) return <Spinner />;
  if (mode !== "local") return <Navigate replace to="/dashboard" />;
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-widest text-default-400">
            Nowhere · {zh ? "本机面板" : "Local control panel"}
          </p>
          <h1 className="text-2xl font-semibold">
            {zh ? "本机概览" : "Server overview"}
          </h1>
          <p className="mt-2 text-sm text-default-500">
            {zh
              ? "直接管理这台服务器上的实例、运行状态和证书。"
              : "Manage this server’s instances, runtime and certificates directly."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="flat"
            isLoading={checking}
            onPress={() => void check()}
          >
            {zh ? "检查本机连接" : "Check local connection"}
          </Button>
          {data && <NodeCertificatesButton endpointId={data.id} />}
          <Button color="primary" onPress={() => navigate("/tunnels")}>
            {zh ? "管理本机实例" : "Manage local instances"}
          </Button>
        </div>
      </header>
      {error && (
        <div
          className="rounded-lg border border-danger-200 bg-danger-50 p-4 text-sm text-danger"
          role="alert"
        >
          {error}
          <Button
            className="ml-3"
            size="sm"
            variant="light"
            onPress={() => void refresh().catch((e) => setError(e.message))}
          >
            {zh ? "重试" : "Retry"}
          </Button>
        </div>
      )}
      {!data && !error ? (
        <Spinner />
      ) : (
        data && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Card shadow="none" className="border border-divider">
                <CardBody className="gap-3 p-5">
                  <p className="text-sm text-default-500">
                    {zh ? "控制服务" : "Controller"}
                  </p>
                  <Chip
                    size="sm"
                    variant="flat"
                    color={data.status === "ONLINE" ? "success" : "warning"}
                  >
                    {data.status === "ONLINE"
                      ? zh
                        ? "已连接本机"
                        : "Local controller connected"
                      : zh
                        ? "本机服务离线"
                        : "Local controller offline"}
                  </Chip>
                  <p className="text-xs text-default-400">
                    {[data.os, data.arch].filter(Boolean).join(" · ") || "—"}
                  </p>
                </CardBody>
              </Card>
              {[
                {
                  label: zh ? "本机实例" : "Instances",
                  value: String(data.instances),
                },
                {
                  label: zh ? "运行中" : "Running",
                  value: String(data.running),
                },
                {
                  label: zh ? "实例流量" : "Instance traffic",
                  value: bytes(data.trafficTotal),
                },
              ].map((item) => (
                <Card
                  key={item.label}
                  shadow="none"
                  className="border border-divider"
                >
                  <CardBody className="gap-3 p-5">
                    <p className="text-sm text-default-500">{item.label}</p>
                    <p className="font-mono text-3xl font-medium tabular-nums">
                      {item.value}
                    </p>
                  </CardBody>
                </Card>
              ))}
            </div>
            {data.status !== "ONLINE" && (
              <p
                role="status"
                className="rounded-lg bg-warning-50 p-4 text-sm text-warning-700"
              >
                {zh
                  ? "请检查这台服务器上的 OpenCtrl 服务，恢复后点击“检查本机连接”。无需添加或配置远程节点。"
                  : "Check the OpenCtrl service on this server, then check the local connection again. No remote endpoint setup is required."}
              </p>
            )}
            <section aria-label={zh ? "本机实时监控" : "Local live monitoring"}>
              <h2 className="mb-3 text-lg font-medium">
                {zh ? "本机实时监控" : "Live server monitoring"}
              </h2>
              <SystemStatsCharts endpointId={data.id} endpointOS={data.os} />
            </section>
            <p className="text-xs text-default-400">
              {zh
                ? "实例运行日志和流量趋势可在对应实例的详情中查看。"
                : "Open an instance to inspect its runtime logs and traffic trends."}
            </p>
          </>
        )
      )}
      {data && (
        <Card shadow="none" className="border border-divider">
          <CardBody className="gap-3 p-5">
            <h2 className="font-medium">
              {zh ? "客户端连接地址" : "Client connection address"}
            </h2>
            <p className="text-sm text-default-500">
              {zh
                ? "用于导出的 Vector 与订阅链接。填写客户端可访问的域名或 IP，不会更改本机控制服务的监听地址。"
                : "Used by exported Vector and subscription links. Set a domain or IP reachable by clients; the local controller stays on loopback."}
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <Input
                className="min-w-48 flex-1"
                aria-label={zh ? "客户端连接地址" : "Client connection address"}
                value={publicHost ?? data.publicHost ?? ""}
                onValueChange={setPublicHost}
              />
              <Button
                variant="flat"
                isLoading={saving}
                onPress={() => void saveHost()}
              >
                {zh ? "保存地址" : "Save address"}
              </Button>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  );
}
