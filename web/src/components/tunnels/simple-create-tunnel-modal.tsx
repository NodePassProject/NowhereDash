import NodeCertificateSelect from "./node-certificate-select";
import {
  Button,
  Divider,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Select,
  SelectItem,
  Spinner,
  Switch,
  Tab,
  Tabs,
  Tooltip,
} from "@heroui/react";
import { Icon } from "@iconify/react/dist/offline";
import { addToast } from "@heroui/toast";
import { AnimatePresence, motion } from "framer-motion";
import {
  type ReactNode,
  type ReactElement,
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useManagement } from "@/components/providers/management-provider";

import { buildApiUrl } from "@/lib/utils";
import {
  portalServiceEndpoint,
  validateServiceEndpoint,
  validatePortalRouting,
} from "@/lib/portal-url";

interface EndpointSimple {
  id: string | number;
  name: string;
  hostname?: string;
  url?: string;
}

interface PeerMetadata {
  sid?: string | null;
  type?: string | null;
  alias?: string | null;
}

interface PortalForm {
  apiEndpoint: string;
  tunnelName: string;
  listenHost: string;
  tcpPort: string;
  udpPort: string;
  tcpFamily: string;
  udpFamily: string;
  morph: string;
  grade: string;
  cipher: string;
  sharedKey: string;
  network: string;
  tlsMode: string;
  certPath: string;
  keyPath: string;
  rate: string;
  etar: string;
  dial: string;
  dial4: string;
  dial6: string;
  dialMode: "single" | "dual";
  out: string;
  outMode: "direct" | "egress" | "socks";
  restart: boolean;
  enableLogStore: boolean;
  tagsText: string;
  peer: PeerMetadata | null;
}

interface SimpleCreateTunnelModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
  mode?: "create" | "edit";
  instanceId?: string;
}

const INITIAL_FORM: PortalForm = {
  apiEndpoint: "",
  tunnelName: "",
  listenHost: "",
  tcpPort: "",
  udpPort: "",
  tcpFamily: "any",
  udpFamily: "any",
  morph: "1",
  grade: "core",
  cipher: "aes",
  sharedKey: "",
  network: "mix",
  tlsMode: "1",
  certPath: "",
  keyPath: "",
  rate: "",
  etar: "",
  dial: "auto",
  dial4: "auto",
  dial6: "auto",
  dialMode: "single",
  out: "",
  outMode: "direct",
  restart: true,
  enableLogStore: true,
  tagsText: "",
  peer: null,
};

const tagsToText = (tags?: Record<string, string> | null) =>
  Object.entries(tags ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

const textToTags = (value: string) => {
  const tags: Record<string, string> = {};

  value.split("\n").forEach((line) => {
    const trimmed = line.trim();

    if (!trimmed) return;
    const separator = trimmed.indexOf("=");

    if (separator < 1) throw new Error(`Invalid tag: ${trimmed}`);
    tags[trimmed.slice(0, separator).trim()] = trimmed
      .slice(separator + 1)
      .trim();
  });

  return tags;
};

const randomSharedKey = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));

  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
};

const randomListenPort = () => {
  const [value] = crypto.getRandomValues(new Uint16Array(1));

  return String(1024 + (value % 64512));
};

interface FormFieldProps {
  children: ReactNode;
  label: ReactNode;
  className?: string;
  hint?: string;
  required?: boolean;
  inline?: boolean;
}

interface LabelWithHelpProps {
  label: string;
  help: string;
}

function LabelWithHelp({ label, help }: LabelWithHelpProps) {
  const [isHelpOpen, setIsHelpOpen] = useState(false);

  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <Tooltip
        closeDelay={0}
        content={help}
        delay={0}
        isOpen={isHelpOpen}
        placement="top"
      >
        <button
          aria-label={help}
          className="inline-flex cursor-help text-default-400"
          type="button"
          onBlur={() => setIsHelpOpen(false)}
          onFocus={() => setIsHelpOpen(true)}
          onPointerEnter={() => setIsHelpOpen(true)}
          onPointerLeave={() => setIsHelpOpen(false)}
        >
          <Icon icon="lucide:circle-help" width={13} />
        </button>
      </Tooltip>
    </span>
  );
}

function FormField({
  children,
  label,
  className = "",
  hint,
  required = false,
  inline = false,
}: FormFieldProps) {
  const isControl =
    isValidElement(children) &&
    (children.type === Input || children.type === Select);
  const control = isControl
    ? cloneElement(
        children as ReactElement<{
          label: ReactNode;
          labelPlacement: "inside";
          isRequired: boolean;
        }>,
        { label, labelPlacement: "inside", isRequired: required },
      )
    : children;
  return (
    <div className={`min-w-0 space-y-1 ${className}`}>
      {isControl ? (
        control
      ) : (
        <div
          className={`h-14 rounded-xl bg-default-100 px-3 py-1.5 ${inline ? "flex items-center justify-between gap-3" : ""}`}
        >
          <div
            className={`${inline ? "" : "mb-1"} flex items-center gap-1 text-xs leading-3 text-default-600`}
          >
            <span>{label}</span>
            {required && (
              <span aria-hidden="true" className="text-danger">
                *
              </span>
            )}
          </div>
          {children}
        </div>
      )}
      {hint && (
        <p className="px-1 text-xs leading-4 text-default-400">{hint}</p>
      )}
    </div>
  );
}

export default function SimpleCreateTunnelModal({
  isOpen,
  onOpenChange,
  onSaved,
  mode = "create",
  instanceId,
}: SimpleCreateTunnelModalProps) {
  const { i18n } = useTranslation();
  const { mode: managementMode, localEndpointId } = useManagement();
  const zh = i18n.language.startsWith("zh");
  const [endpoints, setEndpoints] = useState<EndpointSimple[]>([]);
  const [form, setForm] = useState<PortalForm>(INITIAL_FORM);
  const [realTunnelId, setRealTunnelId] = useState("");
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [showSharedKey, setShowSharedKey] = useState(false);
  const [legacyRouting, setLegacyRouting] = useState(false);

  const copy = useMemo(
    () =>
      zh
        ? {
            create: managementMode === "local" ? "创建实例" : "创建隧道",
            edit: managementMode === "local" ? "编辑实例" : "编辑隧道",
            endpoint: "节点",
            name: "名称",
            namePlaceholder: "例如：新加坡入口",
            listenHost: "监听地址",
            listenHostHint: "留空表示同时监听 IPv4 与 IPv6 通配地址",
            listenPort: "监听端口",
            randomPort: "随机生成监听端口",
            sharedKey: "共享密钥",
            generate: "生成密钥",
            network: "监听载体",
            tcpPort: "TCP 端口",
            udpPort: "UDP 端口",
            family: "地址族",
            anyFamily: "IPv4 / IPv6",
            automatic: "自动",
            morph: "Morph",
            morphHint:
              "3.6 默认 Core + AES，两端须使用相同等级和算法；关闭时不输出 grade/cipher。",
            grade: "Morph 等级",
            cipher: "Morph 算法",
            tls: "TLS 模式",
            cert: "证书路径",
            key: "私钥路径",
            optional: "可选配置",
            dial: "出口地址",
            rate: "入口限速 (Mbps)",
            etar: "出口限速 (Mbps)",
            out: "出口",
            direct: "直连",
            egress: "远程 Egress",
            socks: "SOCKS5 上游",
            dialMode: "源地址绑定",
            singleDial: "单一地址",
            dualDial: "按 IPv4 / IPv6 分别绑定",
            disabled: "关闭",
            enabled: "启用",
            sni: "SNI",
            pin: "证书指纹 (SHA-256)",
            tlsMemory: "模式1：自签名证书",
            tlsFiles: "模式 2：自定义证书",
            showSharedKey: "显示共享密钥",
            hideSharedKey: "隐藏共享密钥",
            metadata: "Metadata 标签",
            metadataHint: "每行一个 key=value；OpenCtrl peer 信息会原样保留",
            cancel: "取消",
            save: "保存",
            saving: "保存中",
            required: "请填写节点、名称、监听端口和共享密钥",
            invalid: "隧道参数无效",
            success: mode === "edit" ? "隧道已更新" : "隧道已创建",
            failure: "保存隧道失败",
          }
        : {
            create: "Create Tunnel",
            edit: "Edit Tunnel",
            endpoint: "Node",
            name: "Name",
            namePlaceholder: "e.g. Singapore gateway",
            listenHost: "Listen host",
            listenHostHint:
              "Leave empty to bind IPv4 and IPv6 wildcard sockets",
            listenPort: "Listen port",
            randomPort: "Generate a random listen port",
            sharedKey: "Shared key",
            generate: "Generate key",
            network: "Listener carriers",
            tcpPort: "TCP port",
            udpPort: "UDP port",
            family: "Address family",
            anyFamily: "IPv4 / IPv6",
            automatic: "Auto",
            morph: "Morph",
            morphHint:
              "3.6 defaults to Core + AES. Both peers must use the same grade and cipher. Disabled Morph omits grade/cipher.",
            grade: "Morph grade",
            cipher: "Morph cipher",
            tls: "TLS mode",
            cert: "Certificate path",
            key: "Private key path",
            optional: "Optional Configuration",
            dial: "Outbound address",
            rate: "Ingress rate (Mbps)",
            etar: "Egress rate (Mbps)",
            out: "Exit",
            direct: "Direct",
            egress: "Remote Egress",
            socks: "SOCKS5 upstream",
            dialMode: "Source binding",
            singleDial: "Single address",
            dualDial: "Separate IPv4 / IPv6",
            disabled: "Off",
            enabled: "On",
            sni: "SNI",
            pin: "Certificate pin (SHA-256)",
            tlsMemory: "Mode 1: Self-signed certificate",
            tlsFiles: "Mode 2: Custom certificate",
            showSharedKey: "Show shared key",
            hideSharedKey: "Hide shared key",
            metadata: "Metadata tags",
            metadataHint:
              "One key=value per line; OpenCtrl peer metadata is preserved",
            cancel: "Cancel",
            save: "Save",
            saving: "Saving",
            required: "Node, name, listen port, and shared key are required",
            invalid: "Invalid Tunnel configuration",
            success: mode === "edit" ? "Tunnel updated" : "Tunnel created",
            failure: "Failed to save Tunnel",
          },
    [mode, zh, managementMode],
  );

  const update = useCallback(
    <K extends keyof PortalForm>(key: K, value: PortalForm[K]) => {
      setForm((current) => ({ ...current, [key]: value }));
    },
    [],
  );

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    const { signal } = controller;

    const load = async () => {
      setLoading(true);
      setAdvancedOpen(false);
      setShowSharedKey(false);
      setLegacyRouting(false);
      setForm(INITIAL_FORM);
      setRealTunnelId("");
      setFormError("");

      try {
        let endpointData: EndpointSimple[] = [];
        if (managementMode !== "local") {
          const endpointResponse = await fetch(
            buildApiUrl("/api/endpoints/simple?excludeFailed=true"),
            { signal },
          );

          if (!endpointResponse.ok) throw new Error("Failed to load nodes");
          endpointData = (await endpointResponse.json()) as EndpointSimple[];
        }

        if (signal.aborted) return;

        setEndpoints(endpointData);

        if (mode === "edit" && instanceId) {
          const response = await fetch(
            buildApiUrl(`/api/tunnels/${instanceId}/details`),
            { signal },
          );
          const body = await response.json();

          if (signal.aborted) return;

          if (!response.ok)
            throw new Error(body.error || "Failed to load Tunnel");
          const tunnel = body.tunnel ?? body;
          const listener = portalServiceEndpoint(tunnel);

          setLegacyRouting(
            Boolean(
              (tunnel.next && tunnel.next !== "none") ||
                (tunnel.socks && tunnel.socks !== "none"),
            ),
          );

          setRealTunnelId(String(tunnel.id ?? instanceId));
          setForm({
            apiEndpoint: String(tunnel.endpointId ?? body.endpoint?.id ?? ""),
            tunnelName: tunnel.name ?? "",
            listenHost: listener.host,
            tcpPort: listener.tcpPort,
            udpPort: listener.udpPort,
            tcpFamily: listener.tcpFamily,
            udpFamily: listener.udpFamily,
            morph: String(tunnel.morph ?? "1"),
            grade: tunnel.grade ?? "core",
            cipher: tunnel.cipher ?? "aes",
            sharedKey: tunnel.sharedKey ?? "",
            network: !listener.tcpPort
              ? "udp"
              : !listener.udpPort
                ? "tcp"
                : "mix",
            tlsMode: String(tunnel.tlsMode ?? "1"),
            certPath: tunnel.certPath ?? "",
            keyPath: tunnel.keyPath ?? "",
            rate: String(tunnel.rate ?? 0),
            etar: String(tunnel.etar ?? 0),
            dial: tunnel.dial ?? "auto",
            dial4: tunnel.dial4 ?? "auto",
            dial6: tunnel.dial6 ?? "auto",
            dialMode: tunnel.dial4 || tunnel.dial6 ? "dual" : "single",
            out:
              tunnel.out && !["direct", "egress"].includes(tunnel.out)
                ? tunnel.out
                : "",
            outMode:
              (tunnel.next && tunnel.next !== "none") ||
              (tunnel.socks && tunnel.socks !== "none")
                ? "socks"
                : tunnel.out === "egress"
                  ? "egress"
                  : tunnel.out && tunnel.out !== "direct"
                    ? "socks"
                    : "direct",
            restart: tunnel.restart ?? true,
            enableLogStore:
              tunnel.enableLogStore ?? tunnel.enable_log_store ?? true,
            tagsText: tagsToText(tunnel.tags),
            peer: tunnel.peer ?? null,
          });
        } else {
          const port = randomListenPort();

          setForm({
            ...INITIAL_FORM,
            apiEndpoint:
              managementMode === "local"
                ? String(localEndpointId)
                : endpointData.length
                  ? String(endpointData[0].id)
                  : "",
            tcpPort: port,
            udpPort: port,
            sharedKey: randomSharedKey(),
          });
        }
      } catch (error) {
        if (signal.aborted) return;
        addToast({
          title: copy.failure,
          description: error instanceof Error ? error.message : copy.failure,
          color: "danger",
        });
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    };

    void load();

    return () => controller.abort();
  }, [copy.failure, instanceId, isOpen, mode, managementMode, localEndpointId]);

  const validate = () => {
    if (
      !form.apiEndpoint ||
      !form.tunnelName.trim() ||
      (form.network !== "udp" && !form.tcpPort) ||
      (form.network !== "tcp" && !form.udpPort) ||
      !form.sharedKey
    ) {
      throw new Error(copy.required);
    }

    validateServiceEndpoint({
      host: form.listenHost.trim() || "*",
      tcpPort: form.network === "udp" ? "" : form.tcpPort,
      udpPort: form.network === "tcp" ? "" : form.udpPort,
      tcpFamily: form.tcpFamily,
      udpFamily: form.udpFamily,
    });

    if (form.tlsMode === "2" && (!form.certPath.trim() || !form.keyPath.trim()))
      throw new Error(copy.invalid);

    const rate = Number(form.rate || 0);
    const etar = Number(form.etar || 0);

    if (
      ![rate, etar].every(
        (value) => Number.isInteger(value) && value >= 0 && value <= 2147483647,
      )
    )
      throw new Error(copy.invalid);
    validatePortalRouting({
      morph: form.morph,
      grade: form.grade,
      cipher: form.cipher,
      sharedKey: form.sharedKey,
      tcpPort: form.network === "udp" ? "" : form.tcpPort,
      udpPort: form.network === "tcp" ? "" : form.udpPort,
      out: form.outMode === "socks" ? form.out.trim() : form.outMode,
      dial:
        form.outMode !== "egress" && form.dialMode === "single"
          ? form.dial.trim() || "auto"
          : undefined,
      dial4:
        form.outMode !== "egress" && form.dialMode === "dual"
          ? form.dial4.trim() || "auto"
          : undefined,
      dial6:
        form.outMode !== "egress" && form.dialMode === "dual"
          ? form.dial6.trim() || "auto"
          : undefined,
    });
    if (form.outMode === "socks" && !form.out.trim())
      throw new Error(copy.invalid);
  };

  const submit = async () => {
    if (loading || submitting || (mode === "edit" && !realTunnelId)) return;
    try {
      setFormError("");
      validate();
      const tags = textToTags(form.tagsText);

      setSubmitting(true);

      const response = await fetch(
        buildApiUrl(
          mode === "edit"
            ? `/api/tunnels/${realTunnelId || instanceId}`
            : "/api/tunnels",
        ),
        {
          method: mode === "edit" ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(managementMode === "local"
              ? {}
              : { endpointId: Number(form.apiEndpoint) }),
            name: form.tunnelName.trim(),
            listenHost: form.listenHost.trim(),
            tcpPort: form.network === "udp" ? "" : form.tcpPort,
            udpPort: form.network === "tcp" ? "" : form.udpPort,
            tcpFamily: form.tcpFamily,
            udpFamily: form.udpFamily,
            morph: form.morph,
            grade: form.grade,
            cipher: form.cipher,
            sharedKey: form.sharedKey,
            tlsMode: form.tlsMode,
            certPath: form.tlsMode === "2" ? form.certPath.trim() : "",
            keyPath: form.tlsMode === "2" ? form.keyPath.trim() : "",
            rate: form.rate !== "" ? Number(form.rate) : undefined,
            etar: form.etar !== "" ? Number(form.etar) : undefined,
            out: form.outMode === "socks" ? form.out.trim() : form.outMode,
            dial:
              form.outMode !== "egress" && form.dialMode === "single"
                ? form.dial.trim() || "auto"
                : undefined,
            dial4:
              form.outMode !== "egress" && form.dialMode === "dual"
                ? form.dial4.trim() || "auto"
                : undefined,
            dial6:
              form.outMode !== "egress" && form.dialMode === "dual"
                ? form.dial6.trim() || "auto"
                : undefined,
            restart: form.restart,
            enableLogStore: form.enableLogStore,
            tags,
            peer: form.peer,
          }),
        },
      );
      const body = await response.json();

      if (!response.ok || body.success === false)
        throw new Error(body.error || body.message || copy.failure);

      addToast({ title: copy.success, color: "success" });
      onOpenChange(false);
      onSaved?.();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : copy.failure);
      addToast({
        title: copy.failure,
        description: error instanceof Error ? error.message : copy.failure,
        color: "danger",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      placement="center"
      scrollBehavior="inside"
      size="3xl"
      classNames={{
        base: "max-h-[90dvh]",
        header: "shrink-0 border-b border-divider px-6 py-4",
        body: "px-6",
        footer: "shrink-0 border-t border-divider px-6 py-4",
      }}
      onOpenChange={(open) => {
        if (!submitting) onOpenChange(open);
      }}
    >
      <ModalContent>
        {(onClose) => (
          <>
            <ModalHeader className="flex items-center gap-2">
              <Icon
                className="shrink-0 text-primary"
                icon="lucide:radio-tower"
                width={19}
              />
              <span className="text-base font-semibold">
                {mode === "edit" ? copy.edit : copy.create}
              </span>
            </ModalHeader>
            <ModalBody className="gap-5 py-5">
              {formError && (
                <p role="alert" className="text-sm text-danger">
                  {formError}
                </p>
              )}
              {legacyRouting && (
                <p className="text-sm text-warning" role="alert">
                  {i18n.language.startsWith("zh")
                    ? "此实例包含旧 next/socks 路由。请明确选择新的出口，next 需要迁移为 Egress 拓扑。"
                    : "This instance contains legacy next/socks routing. Select its new outbound route explicitly; next requires an Egress topology."}
                </p>
              )}
              {loading ? (
                <div className="flex min-h-48 items-center justify-center">
                  <Spinner />
                </div>
              ) : (
                <>
                  <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {managementMode !== "local" && (
                      <FormField required label={copy.endpoint}>
                        <Select
                          isRequired
                          aria-label={copy.endpoint}
                          isDisabled={mode === "edit"}
                          selectedKeys={
                            form.apiEndpoint
                              ? new Set([form.apiEndpoint])
                              : new Set()
                          }
                          onSelectionChange={(keys) => {
                            const nextEndpoint = String(
                              Array.from(keys)[0] ?? "",
                            );
                            if (nextEndpoint !== form.apiEndpoint) {
                              update("certPath", "");
                              update("keyPath", "");
                            }
                            update("apiEndpoint", nextEndpoint);
                          }}
                        >
                          {endpoints.map((endpoint) => (
                            <SelectItem
                              key={String(endpoint.id)}
                              textValue={endpoint.name}
                            >
                              <div className="flex min-w-0 flex-col">
                                <span className="truncate">
                                  {endpoint.name}
                                </span>
                                {(endpoint.hostname || endpoint.url) && (
                                  <span className="truncate text-xs text-default-400">
                                    {endpoint.hostname || endpoint.url}
                                  </span>
                                )}
                              </div>
                            </SelectItem>
                          ))}
                        </Select>
                      </FormField>
                    )}

                    <FormField required label={copy.name}>
                      <Input
                        isRequired
                        aria-label={copy.name}
                        placeholder={copy.namePlaceholder}
                        value={form.tunnelName}
                        onValueChange={(value) => update("tunnelName", value)}
                      />
                    </FormField>

                    <FormField
                      label={
                        <LabelWithHelp
                          help={copy.listenHostHint}
                          label={copy.listenHost}
                        />
                      }
                    >
                      <Input
                        aria-label={copy.listenHost}
                        placeholder="*"
                        value={form.listenHost}
                        onValueChange={(value) => update("listenHost", value)}
                      />
                    </FormField>

                    <FormField label={copy.network}>
                      <Tabs
                        fullWidth
                        aria-label={copy.network}
                        classNames={{ tabList: "h-7 p-0", tab: "h-6" }}
                        color="primary"
                        selectedKey={form.network}
                        size="sm"
                        onSelectionChange={(key) =>
                          update("network", String(key))
                        }
                      >
                        <Tab key="mix" title="Mix" />
                        <Tab key="tcp" title="TCP" />
                        <Tab key="udp" title="UDP" />
                      </Tabs>
                    </FormField>

                    {(["tcp", "udp"] as const).map((carrier) => {
                      const disabled =
                        form.network !== "mix" && form.network !== carrier;
                      const portKey = `${carrier}Port` as const;
                      const familyKey = `${carrier}Family` as const;
                      const familyLabel = `${carrier.toUpperCase()} ${copy.family}`;

                      return (
                        <div key={carrier} className="min-w-0 space-y-2">
                          <FormField label={copy[portKey]} required={!disabled}>
                            <Input
                              aria-label={copy[portKey]}
                              endContent={
                                <Tooltip content={copy.randomPort}>
                                  <Button
                                    isIconOnly
                                    aria-label={`${carrier.toUpperCase()} ${copy.randomPort}`}
                                    isDisabled={disabled}
                                    size="sm"
                                    variant="light"
                                    onPress={() =>
                                      update(portKey, randomListenPort())
                                    }
                                  >
                                    <Icon icon="lucide:dices" width={17} />
                                  </Button>
                                </Tooltip>
                              }
                              isDisabled={disabled}
                              isRequired={!disabled}
                              max={65535}
                              min={1}
                              type="number"
                              value={form[portKey]}
                              onValueChange={(value) => update(portKey, value)}
                            />
                          </FormField>
                          <Select
                            aria-label={familyLabel}
                            isDisabled={disabled}
                            label={familyLabel}
                            selectedKeys={new Set([form[familyKey]])}
                            onSelectionChange={(keys) =>
                              update(
                                familyKey,
                                String(Array.from(keys)[0] ?? "any"),
                              )
                            }
                          >
                            <SelectItem key="any">{copy.anyFamily}</SelectItem>
                            <SelectItem key="4">IPv4</SelectItem>
                            <SelectItem key="6">IPv6</SelectItem>
                          </Select>
                        </div>
                      );
                    })}

                    <FormField label={copy.tls}>
                      <Select
                        aria-label={copy.tls}
                        selectedKeys={new Set([form.tlsMode])}
                        onSelectionChange={(keys) =>
                          update("tlsMode", String(Array.from(keys)[0] ?? "1"))
                        }
                      >
                        <SelectItem key="1">{copy.tlsMemory}</SelectItem>
                        <SelectItem key="2">{copy.tlsFiles}</SelectItem>
                      </Select>
                    </FormField>

                    <FormField
                      inline
                      label={
                        <LabelWithHelp
                          help={copy.morphHint}
                          label={copy.morph}
                        />
                      }
                    >
                      <div className="flex h-7 items-center px-1">
                        <Switch
                          aria-label={copy.morph}
                          classNames={{ label: "text-xs text-default-600" }}
                          isSelected={form.morph === "1"}
                          onValueChange={(enabled) =>
                            update("morph", enabled ? "1" : "0")
                          }
                        >
                          {form.morph === "1" ? copy.enabled : copy.disabled}
                        </Switch>
                      </div>
                    </FormField>

                    {form.morph === "1" && (
                      <>
                        <FormField label={copy.grade}>
                          <Select
                            aria-label={copy.grade}
                            selectedKeys={new Set([form.grade])}
                            onSelectionChange={(keys) =>
                              update(
                                "grade",
                                String(Array.from(keys)[0] ?? "core"),
                              )
                            }
                          >
                            <SelectItem key="core">Core</SelectItem>
                            <SelectItem key="full">Full</SelectItem>
                          </Select>
                        </FormField>
                        <FormField label={copy.cipher}>
                          <Select
                            aria-label={copy.cipher}
                            selectedKeys={new Set([form.cipher])}
                            onSelectionChange={(keys) =>
                              update(
                                "cipher",
                                String(Array.from(keys)[0] ?? "aes"),
                              )
                            }
                          >
                            <SelectItem key="aes">AES-128-CTR</SelectItem>
                            <SelectItem key="chacha">ChaCha20-IETF</SelectItem>
                          </Select>
                        </FormField>
                      </>
                    )}
                    {form.tlsMode === "2" && (
                      <section
                        className="min-w-0 space-y-4 rounded-2xl border border-divider p-4 sm:col-span-2"
                        aria-label={
                          zh ? "TLS 证书配置" : "TLS certificate configuration"
                        }
                      >
                        <div className="flex items-center gap-2">
                          <Icon
                            icon="lucide:shield-check"
                            width={18}
                            className="text-primary"
                          />
                          <h3 className="text-sm font-semibold">
                            {zh ? "TLS 证书" : "TLS certificate"}
                          </h3>
                          <span className="ml-auto text-xs text-default-400">
                            tls=2
                          </span>
                        </div>
                        <NodeCertificateSelect
                          key={form.apiEndpoint}
                          endpointId={form.apiEndpoint}
                          certPath={form.certPath}
                          keyPath={form.keyPath}
                          onSelect={(binding) => {
                            update("certPath", binding.certPath);
                            update("keyPath", binding.keyPath);
                          }}
                        />
                      </section>
                    )}

                    <FormField label={copy.out}>
                      <Select
                        aria-label={copy.out}
                        selectedKeys={new Set([form.outMode])}
                        onSelectionChange={(keys) =>
                          update(
                            "outMode",
                            String(
                              Array.from(keys)[0] ?? "direct",
                            ) as PortalForm["outMode"],
                          )
                        }
                      >
                        <SelectItem key="direct">{copy.direct}</SelectItem>
                        <SelectItem key="egress">{copy.egress}</SelectItem>
                        <SelectItem key="socks">{copy.socks}</SelectItem>
                      </Select>
                    </FormField>
                    <FormField
                      required
                      label={copy.sharedKey}
                    >
                      <Input
                        isRequired
                        aria-label={copy.sharedKey}
                        endContent={
                          <div className="flex shrink-0 items-center gap-1">
                            <Tooltip
                              content={
                                showSharedKey
                                  ? copy.hideSharedKey
                                  : copy.showSharedKey
                              }
                            >
                              <Button
                                isIconOnly
                                aria-label={
                                  showSharedKey
                                    ? copy.hideSharedKey
                                    : copy.showSharedKey
                                }
                                size="sm"
                                variant="light"
                                onPress={() =>
                                  setShowSharedKey((value) => !value)
                                }
                              >
                                <Icon
                                  icon={
                                    showSharedKey
                                      ? "lucide:eye-off"
                                      : "lucide:eye"
                                  }
                                  width={17}
                                />
                              </Button>
                            </Tooltip>
                            <Tooltip content={copy.generate}>
                              <Button
                                isIconOnly
                                aria-label={copy.generate}
                                size="sm"
                                variant="light"
                                onPress={() =>
                                  update("sharedKey", randomSharedKey())
                                }
                              >
                                <Icon icon="lucide:dices" width={17} />
                              </Button>
                            </Tooltip>
                          </div>
                        }
                        type={showSharedKey ? "text" : "password"}
                        value={form.sharedKey}
                        onValueChange={(value) => update("sharedKey", value)}
                      />
                    </FormField>

                    {form.outMode === "socks" && (
                      <FormField required label={copy.socks}>
                        <Input
                          isRequired
                          aria-label={copy.socks}
                          placeholder="user:password@proxy.example:1080"
                          value={form.out}
                          onValueChange={(value) => update("out", value)}
                        />
                      </FormField>
                    )}
                  </section>

                  <div className="relative">
                    <Divider />
                    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-background px-4 dark:bg-[#18181B]">
                      <button
                        aria-controls="portal-optional-configuration"
                        aria-expanded={advancedOpen}
                        className="flex items-center gap-2 whitespace-nowrap text-sm text-default-600 transition-colors hover:text-default-800"
                        type="button"
                        onClick={() => setAdvancedOpen((value) => !value)}
                      >
                        {copy.optional}
                        <Icon
                          className={`transition-transform duration-200 ${
                            advancedOpen ? "" : "rotate-180"
                          }`}
                          icon="lucide:chevron-down"
                          width={13}
                        />
                      </button>
                    </div>
                  </div>

                  <AnimatePresence initial={false}>
                    {advancedOpen && (
                      <motion.div
                        animate={{ height: "auto", opacity: 1 }}
                        className="shrink-0 overflow-hidden"
                        exit={{ height: 0, opacity: 0 }}
                        id="portal-optional-configuration"
                        initial={{ height: 0, opacity: 0 }}
                        transition={{
                          duration: 0.3,
                          ease: "easeInOut",
                          height: { duration: 0.3, ease: "easeInOut" },
                        }}
                      >
                        <section className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <Input
                            aria-label={copy.rate}
                            label={copy.rate}
                            min={0}
                            placeholder="0"
                            type="number"
                            value={form.rate}
                            onValueChange={(value) => update("rate", value)}
                          />
                          <Input
                            aria-label={copy.etar}
                            label={copy.etar}
                            min={0}
                            placeholder="0"
                            type="number"
                            value={form.etar}
                            onValueChange={(value) => update("etar", value)}
                          />
                        </section>

                        {form.outMode !== "egress" && (
                          <section className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <Select
                              aria-label={copy.dialMode}
                              label={copy.dialMode}
                              selectedKeys={new Set([form.dialMode])}
                              onSelectionChange={(keys) =>
                                update(
                                  "dialMode",
                                  String(
                                    Array.from(keys)[0] ?? "single",
                                  ) as PortalForm["dialMode"],
                                )
                              }
                            >
                              <SelectItem key="single">
                                {copy.singleDial}
                              </SelectItem>
                              <SelectItem key="dual">
                                {copy.dualDial}
                              </SelectItem>
                            </Select>
                            {form.dialMode === "single" ? (
                              <Input
                                aria-label={copy.dial}
                                label={copy.dial}
                                placeholder="auto"
                                value={form.dial}
                                onValueChange={(value) => update("dial", value)}
                              />
                            ) : (
                              <>
                                <Input
                                  aria-label="dial4"
                                  label="IPv4"
                                  placeholder="auto"
                                  value={form.dial4}
                                  onValueChange={(value) =>
                                    update("dial4", value)
                                  }
                                />
                                <Input
                                  aria-label="dial6"
                                  label="IPv6"
                                  placeholder="auto"
                                  value={form.dial6}
                                  onValueChange={(value) =>
                                    update("dial6", value)
                                  }
                                />
                              </>
                            )}
                          </section>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              )}
            </ModalBody>
            <ModalFooter>
              <Button isDisabled={submitting} variant="light" onPress={onClose}>
                {copy.cancel}
              </Button>
              <Button
                color="primary"
                isDisabled={loading}
                isLoading={submitting}
                startContent={
                  !submitting && <Icon icon="lucide:save" width={17} />
                }
                onPress={submit}
              >
                {submitting ? copy.saving : copy.save}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}
