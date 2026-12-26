import {
  Button,
  Chip,
  Modal,
  ModalBody,
  ModalContent,
  ModalHeader,
  Spinner,
  Tab,
  Tabs,
} from "@heroui/react";
import { Icon } from "@iconify/react/dist/offline";
import QRCode from "qrcode";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { absoluteSubscriptionUrl } from "@/lib/subscriptions-api";
import { buildClientImport, type ImportClient } from "@/lib/client-import";
import { copyToClipboard } from "@/lib/utils/clipboard";

export type AnywhereImportKind = "subscription" | "vector";
type Platform = "ios" | "android" | "windows" | "macos";
const CLIENTS: Record<ImportClient, { name: string; logo: string }> = {
  anywhere: { name: "Anywhere", logo: "/anywhere-app-icon.png" },
  v2rayn: { name: "v2rayN", logo: "/client-icons/v2rayn.png" },
  shadowrocket: {
    name: "Shadowrocket",
    logo: "/client-icons/shadowrocket.png",
  },
};
const PLATFORM_CLIENTS: Record<Platform, ImportClient[]> = {
  ios: ["anywhere", "shadowrocket"],
  android: ["anywhere"],
  windows: ["anywhere", "v2rayn"],
  macos: ["anywhere", "shadowrocket", "v2rayn"],
};
interface AnywhereImportModalProps {
  isOpen: boolean;
  importUrl: string;
  kind: AnywhereImportKind;
  headerAction?: ReactNode;
  bodyStart?: ReactNode;
  onOpenChange: (open: boolean) => void;
}
export default function AnywhereImportModal({
  isOpen,
  importUrl,
  kind,
  headerAction,
  bodyStart,
  onOpenChange,
}: AnywhereImportModalProps) {
  const { t, i18n } = useTranslation("subscriptions");
  const zh = i18n.language.startsWith("zh");
  const text = (cn: string, en: string) => (zh ? cn : en);
  const [platform, setPlatform] = useState<Platform>("ios");
  const [client, setClient] = useState<ImportClient>("anywhere");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrError, setQrError] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>();
  const normalizedImportUrl = useMemo(
    () => absoluteSubscriptionUrl(importUrl),
    [importUrl],
  );
  const clientImport = useMemo(
    () => buildClientImport(normalizedImportUrl, kind, client),
    [normalizedImportUrl, kind, client],
  );
  const app = CLIENTS[client];
  const isVector = kind === "vector";
  useEffect(() => {
    if (!isOpen) return;
    const ua = navigator.userAgent;
    setPlatform(
      /android/i.test(ua)
        ? "android"
        : /iPhone|iPad|iPod/i.test(ua) ||
            (/Mac/i.test(ua) && navigator.maxTouchPoints > 1)
          ? "ios"
          : /Mac/i.test(ua)
            ? "macos"
            : "windows",
    );
    setClient("anywhere");
  }, [isOpen]);
  useEffect(() => {
    setCopied(false);
    return () => clearTimeout(copyTimer.current);
  }, [importUrl, isOpen, client]);
  useEffect(() => {
    let active = true;
    setQrDataUrl("");
    setQrError(false);
    if (isOpen && clientImport.qrUrl) {
      QRCode.toDataURL(clientImport.qrUrl, {
        errorCorrectionLevel: "M",
        margin: 2,
        width: 400,
        color: { dark: "#111827", light: "#ffffff" },
      })
        .then((value) => {
          if (active) setQrDataUrl(value);
        })
        .catch(() => {
          if (active) setQrError(true);
        });
    }
    return () => {
      active = false;
    };
  }, [isOpen, clientImport.qrUrl]);
  async function copyUrl() {
    if (!clientImport.subscriptionUrl) return;
    await copyToClipboard(
      clientImport.subscriptionUrl,
      t(isVector ? "import.vectorToast.copied" : "import.toast.copied"),
    );
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 1600);
  }
  const hint =
    client === "v2rayn"
      ? t("import.clients.v2raynHint")
      : client === "shadowrocket"
        ? t("import.clients.shadowrocketHint")
        : text(
            "使用客户端扫码，或在当前设备上一键导入。",
            "Scan in the client or import on this device.",
          );
  return (
    <Modal
      isOpen={isOpen}
      placement="center"
      scrollBehavior="inside"
      size="3xl"
      onOpenChange={onOpenChange}
      classNames={{
        base: "max-h-[90dvh]",
        closeButton: "top-4 right-4",
        header: "shrink-0",
        body: "min-h-0",
      }}
    >
      <ModalContent>
        <ModalHeader className="flex items-center justify-between gap-3 border-b border-divider px-6 py-5 pr-14">
          <div>
            <h2 className="text-lg font-semibold">
              {t(isVector ? "import.vectorTitle" : "import.title")}
            </h2>
            <p className="mt-1 text-xs font-normal text-default-500">
              {text("选择设备与客户端", "Choose your device and client")}
            </p>
          </div>
          {headerAction}
        </ModalHeader>
        <ModalBody className="gap-5 bg-default-50/50 px-5 py-5 sm:px-6">
          <Tabs
            aria-label={text("设备类型", "Device type")}
            selectedKey={platform}
            onSelectionChange={(key) => {
              const next = String(key) as Platform;
              setPlatform(next);
              if (!PLATFORM_CLIENTS[next].includes(client))
                setClient("anywhere");
            }}
            fullWidth
            variant="light"
            classNames={{
              base: "w-full",
              tabList: "w-full rounded-xl bg-default-100 p-1",
              tab: "h-10 px-2",
              cursor: "rounded-lg bg-content1 shadow-small",
              tabContent: "group-data-[selected=true]:text-primary",
            }}
          >
            <Tab
              key="ios"
              title={
                <span className="flex items-center gap-2">
                  <Icon icon="lucide:smartphone" width={17} />
                  iOS
                </span>
              }
            />
            <Tab
              key="android"
              title={
                <span className="flex items-center gap-2">
                  <Icon icon="ri:android-fill" width={17} />
                  Android
                </span>
              }
            />
            <Tab
              key="windows"
              title={
                <span className="flex items-center gap-2">
                  <Icon icon="ri:windows-fill" width={17} />
                  Windows
                </span>
              }
            />
            <Tab
              key="macos"
              title={
                <span className="flex items-center gap-2">
                  <Icon icon="lucide:laptop" width={17} />
                  macOS
                </span>
              }
            />
          </Tabs>
          <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(0,1fr)_280px]">
            <div className="min-w-0 space-y-4">
              <div
                className="space-y-2.5"
                role="group"
                aria-label={t("import.clients.label")}
              >
                {PLATFORM_CLIENTS[platform].map((key) => {
                  const entry = CLIENTS[key];
                  const selected = client === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setClient(key)}
                      className={`flex w-full items-center gap-3 rounded-2xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${selected ? "border-primary/50 bg-primary-50/50 dark:bg-primary-900/15" : "border-divider bg-content1 hover:border-default-400"}`}
                    >
                      <img
                        src={entry.logo}
                        alt={`${entry.name} logo`}
                        className="size-12 shrink-0 rounded-xl bg-white object-contain"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">
                            {entry.name}
                          </span>
                          {key === "anywhere" && (
                            <Chip
                              size="sm"
                              color="primary"
                              variant="flat"
                              className="h-5 text-[10px]"
                            >
                              {text("推荐", "Recommended")}
                            </Chip>
                          )}
                        </span>
                        <span className="mt-1 block text-xs text-default-500">
                          {key === "v2rayn"
                            ? text("Nowhere 专用版本", "Nowhere edition")
                            : key === "shadowrocket"
                              ? "iOS / macOS"
                              : text("多平台客户端", "Multi-platform client")}
                        </span>
                      </span>
                      <span
                        className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${selected ? "border-primary bg-primary text-white" : "border-default-300"}`}
                      >
                        {selected && <Icon icon="lucide:check" width={13} />}
                      </span>
                    </button>
                  );
                })}
              </div>
              {bodyStart && (
                <div className="rounded-xl border border-divider bg-content1 p-3">
                  {bodyStart}
                </div>
              )}
              <div className="rounded-xl border border-divider bg-content1 p-4">
                <p className="text-xs leading-5 text-default-500">{hint}</p>
                {client === "v2rayn" && (
                  <a
                    className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary"
                    href="https://github.com/Mecozea/v2rayN/releases"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {text("获取 Nowhere 版 v2rayN", "Get v2rayN · Nowhere")}
                    <Icon icon="lucide:external-link" width={12} />
                  </a>
                )}
              </div>
            </div>
            <section
              className="flex min-w-0 flex-col items-center rounded-2xl border border-divider bg-content1 p-4"
              aria-label={text("导入操作", "Import actions")}
            >
              <div className="mb-3 flex items-center gap-2">
                <img
                  src={app.logo}
                  alt=""
                  className="size-6 rounded-md bg-white object-contain"
                />
                <h3 className="text-sm font-semibold">{app.name}</h3>
              </div>
              <div className="flex aspect-square w-full max-w-[240px] items-center justify-center overflow-hidden rounded-xl border border-default-200 bg-white p-2">
                {!normalizedImportUrl ? (
                  <p className="px-3 text-center text-xs text-default-600">
                    {t(
                      isVector
                        ? "import.vectorUnavailable"
                        : "import.unavailable",
                    )}
                  </p>
                ) : qrError ? (
                  <p className="px-3 text-center text-xs text-danger">
                    {t("import.qrError")}
                  </p>
                ) : qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={t(isVector ? "import.vectorQrAlt" : "import.qrAlt")}
                    className="size-full object-contain"
                  />
                ) : (
                  <Spinner size="sm" label={t("import.qrGenerating")} />
                )}
              </div>
              <p className="mt-3 text-center text-xs text-default-500">
                {t("import.clients.qrHint", { client: app.name })}
              </p>
              <div className="mt-4 flex w-full flex-col gap-2">
                {clientImport.importUrl && (
                  <Button
                    color="primary"
                    size="sm"
                    className="w-full"
                    isDisabled={!normalizedImportUrl}
                    startContent={<Icon icon="lucide:download" width={16} />}
                    onPress={() => {
                      if (clientImport.importUrl)
                        window.location.assign(clientImport.importUrl);
                    }}
                  >
                    {t("import.clients.action", { client: app.name })}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="flat"
                  className="w-full"
                  isDisabled={!normalizedImportUrl}
                  startContent={
                    <Icon
                      icon={copied ? "lucide:check" : "lucide:copy"}
                      width={16}
                    />
                  }
                  onPress={() => void copyUrl()}
                >
                  {copied
                    ? t("import.copied")
                    : t(
                        isVector
                          ? "import.copyVectorUrl"
                          : "import.copySubscriptionUrl",
                      )}
                </Button>
              </div>
            </section>
          </div>
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
