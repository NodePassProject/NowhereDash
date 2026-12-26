import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Chip,
  Spinner,
  Tooltip,
} from "@heroui/react";
import { Icon } from "@iconify/react/dist/offline";
import { useTranslation } from "react-i18next";
import { readJSON } from "@/lib/managed-instances";
import { maskAddress } from "@/lib/utils";
import { useSettings } from "@/components/providers/settings-provider";
interface Portal {
  id: number;
  name: string;
  endpointId: number;
  endpointName: string;
  instanceId: string;
  status: string;
  address: string;
}
interface Exit {
  id: string;
  name: string;
  endpointId: number;
  endpointName: string;
  status: string;
  host: string;
  portalAddress: string;
  carrier: string;
  compatible: boolean;
  match: string;
}
interface Topology {
  portal: Portal;
  outlet: string;
  outletAddress?: string;
  egresses: Exit[];
  unavailableEndpoints: string[];
  ambiguous: number;
}
export default function NetworkTopologyCard({
  tunnelId,
}: {
  tunnelId: string | number;
}) {
  const { i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const t = (a: string, b: string) => (zh ? a : b);
  const { settings } = useSettings();
  const [data, setData] = useState<Topology | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((r) => r + 1), []);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setBusy(true);
    setError("");
    readJSON(`/api/tunnels/${encodeURIComponent(tunnelId)}/topology`, {
      signal: controller.signal,
    })
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [tunnelId, revision]);
  useEffect(() => {
    setData(null);
  }, [tunnelId]);
  useEffect(() => {
    const timer = window.setInterval(refresh, 30000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  const status = (s: string) =>
    s === "running"
      ? t("运行中", "Running")
      : s === "stopped"
        ? t("已停止", "Stopped")
        : s === "offline"
          ? t("离线", "Offline")
          : s === "error"
            ? t("异常", "Error")
            : s;
  return (
    <Card className="p-2">
      <CardHeader className="flex items-center justify-between gap-3 px-4">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">
            {t("网络拓扑", "Network topology")}
          </h2>
          {data?.outlet === "egress" && (
            <Chip size="sm" variant="flat">
              {data.egresses.length} Egress
            </Chip>
          )}
        </div>
        <Tooltip content={t("刷新拓扑", "Refresh topology")}>
          <Button
            isIconOnly
            size="sm"
            variant="light"
            isLoading={busy}
            aria-label={t("刷新拓扑", "Refresh topology")}
            onPress={refresh}
          >
            {!busy && <Icon icon="lucide:refresh-cw" width={16} />}
          </Button>
        </Tooltip>
      </CardHeader>
      <CardBody className="gap-3 px-4 pb-4 pt-1">
        {error && (
          <p role="alert" className="text-sm text-warning">
            {error}
          </p>
        )}
        {!data && busy && (
          <div className="flex min-h-36 items-center justify-center">
            <Spinner size="sm" />
          </div>
        )}
        {data && (
          <>
            <div className="overflow-x-auto">
              <TopologyFlow
                data={data}
                privacy={settings.isPrivacyMode}
                zh={zh}
                status={status}
              />
            </div>
            {data.unavailableEndpoints.length > 0 && (
              <p role="status" className="text-xs text-warning">
                {t("部分节点暂时无法读取：", "Some servers are unavailable: ")}
                {data.unavailableEndpoints.join("、")}
              </p>
            )}
            {data.ambiguous > 0 && (
              <p className="text-xs text-warning">
                {t(
                  "存在无法确定归属的 Egress（密钥和端口被多个 Portal 共用）。",
                  "Some Egress associations are ambiguous because multiple Portals share the key and port.",
                )}
              </p>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}

function TopologyFlow({
  data,
  privacy,
  zh,
  status,
}: {
  data: Topology;
  privacy: boolean;
  zh: boolean;
  status: (s: string) => string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const exits = data.outlet === "egress" ? data.egresses : [];
  const count = Math.max(exits.length, 1);
  const height = Math.max(160, count * 56 + 48);
  const gap = 12;
  const lane = Math.min(42, (height - 48 - gap * (count - 1)) / count);
  const total = count * lane;
  const start = (height - total) / 2;
  const exitStart = (height - total - gap * (count - 1)) / 2;
  const xs = [20, 300, 650, 1010];
  const colors = ["#818cf8", "#86c99b", "#f2cc75", "#f19ca7"];
  const truncate = (s: string, max = 30) =>
    s.length > max ? s.slice(0, max - 1) + "…" : s;
  const address = (s: string) => maskAddress(s, privacy);
  const ribbon = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    h: number,
  ) => {
    const mid = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mid} ${y1} ${mid} ${y2} ${x2} ${y2} L ${x2} ${y2 + h} C ${mid} ${y2 + h} ${mid} ${y1 + h} ${x1} ${y1 + h} Z`;
  };
  const outlet =
    data.outlet === "egress"
      ? zh
        ? "未发现关联 Egress"
        : "No associated Egress"
      : data.outlet === "socks"
        ? "SOCKS5"
        : zh
          ? "直连"
          : "Direct";
  const headings = [
    zh ? "客户端" : "Client",
    "Portal",
    data.outlet === "egress" ? "Egress" : zh ? "出口" : "Exit",
    zh ? "目标服务" : "Target",
  ];
  return (
    <svg
      viewBox={`0 0 1200 ${height}`}
      className="min-w-[880px] w-full"
      role="img"
      aria-label={
        zh
          ? "客户端经 Portal 分流到各出口后访问目标服务"
          : "Client through Portal and exits to target"
      }
    >
      <defs>
        {[0, 1, 2].map((i) => (
          <linearGradient
            id={`topology-${data.portal.id}-${i}`}
            key={i}
            x1="0"
            x2="1"
            y1="0"
            y2="0"
          >
            <stop offset="0%" stopColor={colors[i]} stopOpacity="0.28" />
            <stop offset="100%" stopColor={colors[i + 1]} stopOpacity="0.28" />
          </linearGradient>
        ))}
      </defs>
      {headings.map((label, i) => (
        <text
          key={label}
          x={xs[i]}
          y={20}
          className="fill-default-400 text-[11px]"
        >
          {label}
        </text>
      ))}
      <path
        d={ribbon(xs[0] + 10, start, xs[1], start, total)}
        fill={`url(#topology-${data.portal.id}-0)`}
      />
      {Array.from({ length: count }, (_, i) => {
        const y = exitStart + i * (lane + gap);
        const sourceY = start + i * lane;
        const exit = exits[i];
        const name = exit?.name || outlet;
        const detail = exit
          ? `${exit.endpointName} · ${address(exit.host || exit.portalAddress)}`
          : address(data.outletAddress || "");
        const faded = hovered !== null && hovered !== i;
        return (
          <g
            key={exit ? `${exit.endpointId}:${exit.id}` : "outlet"}
            opacity={faded ? 0.22 : 1}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
          >
            <title>
              {name}
              {exit
                ? ` · ${status(exit.status)}\n${detail}\n${exit.carrier === "tcp" ? "TLS / TCP" : "QUIC / UDP"}${!exit.compatible ? (zh ? " · Morph 配置不匹配" : " · Morph mismatch") : ""}`
                : ""}
            </title>
            <path
              d={ribbon(xs[1] + 10, sourceY, xs[2], y, lane)}
              fill={`url(#topology-${data.portal.id}-1)`}
            />
            <path
              d={ribbon(xs[2] + 10, y, xs[3], sourceY, lane)}
              fill={`url(#topology-${data.portal.id}-2)`}
            />
            <rect x={xs[2]} y={y} width={10} height={lane} fill={colors[2]} />
            <text
              x={xs[2] + 16}
              y={y + 17}
              className="fill-foreground text-[12px] font-medium"
            >
              {truncate(name, 31)}
            </text>
            <text
              x={xs[2] + 16}
              y={y + 33}
              className="fill-default-400 text-[10px]"
            >
              {truncate(detail, 44)}
            </text>
            {exit && (
              <circle
                cx={xs[2] - 8}
                cy={y + lane / 2}
                r={3}
                className={
                  exit.status === "running"
                    ? "fill-success"
                    : exit.status === "error"
                      ? "fill-danger"
                      : "fill-default-400"
                }
              />
            )}
          </g>
        );
      })}
      {[0, 1, 3].map((i) => (
        <rect
          key={i}
          x={xs[i]}
          y={start}
          width={10}
          height={total}
          fill={colors[i]}
        />
      ))}
      <text
        x={xs[0] + 17}
        y={height / 2 - 4}
        className="fill-foreground text-[12px] font-medium"
      >
        Vector
      </text>
      <text
        x={xs[1] + 17}
        y={height / 2 - 12}
        className="fill-foreground text-[12px] font-medium"
      >
        {truncate(data.portal.name, 32)}
      </text>
      <text
        x={xs[1] + 17}
        y={height / 2 + 6}
        className="fill-default-400 text-[10px]"
      >
        {truncate(data.portal.endpointName, 35)}
      </text>
      <text
        x={xs[1] + 17}
        y={height / 2 + 22}
        className="fill-default-400 text-[10px]"
      >
        {address(data.portal.address) ||
          (zh ? "地址待上报" : "Address pending")}
      </text>
      <text
        x={xs[3] + 17}
        y={height / 2 - 4}
        className="fill-foreground text-[12px] font-medium"
      >
        {zh ? "目标服务" : "Target"}
      </text>
      <text
        x={xs[3] + 17}
        y={height / 2 + 14}
        className="fill-default-400 text-[10px]"
      >
        TCP / UDP
      </text>
    </svg>
  );
}
