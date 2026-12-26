import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Select,
  SelectItem,
  Tab,
  Tabs,
  Tooltip,
} from "@heroui/react";
import { addToast } from "@heroui/toast";
import { Icon } from "@iconify/react/dist/offline";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { apiFetch } from "@/lib/api-client";
import { getVersion } from "@/lib/version";

const GITHUB_PROXY_PRESETS = [
  "https://ghproxy.com/",
  "https://mirror.ghproxy.com/",
  "https://ghps.cc/",
  "https://gh.api.99988866.xyz/",
  "https://github.moeyy.xyz/",
  "https://gh-proxy.com/",
  "https://download.scholar.rr.nu/",
  "https://hub.gitmirror.com/",
] as const;

type TLSMode = "0" | "1" | "2";

interface GuidedInstallForm {
  connectionMode: "direct" | "agent";
  certificateProvider: "manual" | "certd" | "certbot";
  certificateDomain: string;
  acmeEmail: string;
  certPath: string;
  dashUrl: string;
  keyPath: string;
  listenHost: string;
  name: string;
  port: string;
  prefix: string;
  tlsMode: TLSMode;
}

interface GuidedAddModalProps {
  installScriptPath: string;
  installScriptUrl: string;
  isOpen: boolean;
  onCopyCommand: (command: string) => void;
  onOpenChange: (open: boolean) => void;
}

interface RegistrationTokenResponse {
  error?: string;
  expiresAt?: string;
  token?: string;
}

function createDefaultName() {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");

  return `Nowhere-${stamp}`;
}

function createDefaultForm(): GuidedInstallForm {
  return {
    connectionMode: "direct",
    certificateProvider: "certd",
    certificateDomain: "",
    acmeEmail: "",
    certPath: "",
    dashUrl: typeof window === "undefined" ? "" : window.location.origin,
    keyPath: "",
    listenHost: "",
    name: createDefaultName(),
    port: "10101",
    prefix: "api",
    tlsMode: "1",
  };
}

function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function applyGitHubProxy(url: string, proxy: string) {
  if (!proxy) return url;
  return `${proxy.replace(/\/+$/, "")}/${url}`;
}

function buildRegisterUrl(baseUrl: string) {
  const url = new URL(baseUrl.trim());

  url.hash = "";
  url.search = "";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/api/endpoints/register`;
  return url.toString();
}

export default function GuidedAddModal({
  installScriptPath,
  installScriptUrl,
  isOpen,
  onCopyCommand,
  onOpenChange,
}: GuidedAddModalProps) {
  const { t, i18n } = useTranslation("endpoints");
  const zh = i18n.language.startsWith("zh");
  const [form, setForm] =
    useState<Readonly<GuidedInstallForm>>(createDefaultForm);
  const [githubProxyChoice, setGithubProxyChoice] = useState("none");
  const [customGithubProxy, setCustomGithubProxy] = useState("");
  const [generatedCommand, setGeneratedCommand] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setForm(createDefaultForm());
    setGithubProxyChoice("none");
    setCustomGithubProxy("");
    setGeneratedCommand("");
    setExpiresAt("");
    setFormError("");
  }, [isOpen]);

  const invalidateCommand = () => {
    setFormError("");
    setGeneratedCommand("");
    setExpiresAt("");
  };

  const updateField = <K extends keyof GuidedInstallForm>(
    field: K,
    value: GuidedInstallForm[K],
  ) => {
    setForm((current) => ({ ...current, [field]: value }));
    invalidateCommand();
  };

  const selectedGithubProxy =
    githubProxyChoice === "none"
      ? ""
      : githubProxyChoice === "custom"
        ? customGithubProxy.trim()
        : githubProxyChoice;

  const validateForm = () => {
    if (!form.name.trim() || form.name.trim().length > 50) {
      return t("guidedAdd.validation.name");
    }
    if (
      form.listenHost.trim() &&
      !/^[A-Za-z0-9._:[\]-]+$/.test(form.listenHost.trim())
    ) {
      return t("guidedAdd.validation.listenHost");
    }
    const port = Number(form.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return t("guidedAdd.validation.port");
    }
    if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(form.prefix)) {
      return t("guidedAdd.validation.prefix");
    }
    if (
      form.connectionMode === "direct" &&
      form.tlsMode === "2" &&
      (!form.certPath || !form.keyPath)
    ) {
      return t("guidedAdd.validation.certificate");
    }
    if (form.certificateProvider === "certbot") {
      if (
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
          form.certificateDomain.trim(),
        ) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.acmeEmail.trim())
      ) {
        return zh
          ? "请填写有效的小写证书域名和 ACME 联系邮箱。"
          : "Enter a valid lowercase certificate domain and ACME contact email.";
      }
    }

    try {
      const dashUrl = new URL(form.dashUrl.trim());

      if (
        !["http:", "https:"].includes(dashUrl.protocol) ||
        dashUrl.username ||
        dashUrl.password
      ) {
        return t("guidedAdd.validation.dashUrl");
      }
      if (
        form.connectionMode === "agent" &&
        dashUrl.protocol === "http:" &&
        !["127.0.0.1", "localhost", "[::1]"].includes(dashUrl.hostname)
      ) {
        return zh
          ? "Agent 连接公网 Dash 需要 HTTPS；本地测试可使用 SSH 回环转发。"
          : "Agent connections require HTTPS; use a loopback SSH tunnel for local testing.";
      }
    } catch {
      return t("guidedAdd.validation.dashUrl");
    }

    if (selectedGithubProxy) {
      try {
        const proxyUrl = new URL(selectedGithubProxy);

        if (!["http:", "https:"].includes(proxyUrl.protocol)) {
          return t("guidedAdd.validation.githubProxy");
        }
      } catch {
        return t("guidedAdd.validation.githubProxy");
      }
    }

    return "";
  };

  const buildCommand = (token: string) => {
    const installerUrl = applyGitHubProxy(
      installScriptUrl,
      selectedGithubProxy,
    );
    const options: string[] = [
      `--dash-version ${shellQuote(`v${getVersion()}`)}`,
    ];

    if (form.connectionMode === "agent") {
      options.push(
        "--connection-mode 'agent'",
        "--openctrl-listen '127.0.0.1'",
      );
    } else if (form.listenHost.trim()) {
      options.push(`--openctrl-listen ${shellQuote(form.listenHost.trim())}`);
    }
    options.push(
      `--openctrl-port ${shellQuote(form.port)}`,
      `--openctrl-prefix ${shellQuote(form.prefix)}`,
      `--openctrl-tls ${shellQuote(form.connectionMode === "agent" ? "0" : form.tlsMode)}`,
    );
    options.push(
      `--certificate-provider ${shellQuote(form.certificateProvider)}`,
    );
    if (form.certificateProvider === "certbot") {
      options.push(
        `--certificate-domain ${shellQuote(form.certificateDomain.trim())}`,
        `--acme-email ${shellQuote(form.acmeEmail.trim())}`,
      );
    }

    if (form.connectionMode === "direct" && form.tlsMode === "2") {
      options.push(`--openctrl-cert ${shellQuote(form.certPath.trim())}`);
      options.push(`--openctrl-key ${shellQuote(form.keyPath.trim())}`);
    }
    if (selectedGithubProxy) {
      options.push(`--github-proxy ${shellQuote(selectedGithubProxy)}`);
    }
    options.push(
      `--register-url ${shellQuote(buildRegisterUrl(form.dashUrl.trim()))}`,
    );
    options.push(`--register-token ${shellQuote(token)}`);

    const optionLines = options
      .map(
        (option, index) =>
          `  ${option}${index === options.length - 1 ? "" : " \\"}`,
      )
      .join("\n");

    return [
      `curl -fsSL ${shellQuote(installerUrl)} -o ${shellQuote(installScriptPath)} &&`,
      `sudo bash ${shellQuote(installScriptPath)} install nowhere --yes \\`,
      optionLines,
    ].join("\n");
  };

  const handleGenerate = async () => {
    const validationError = validateForm();

    if (validationError) {
      setFormError(validationError);
      addToast({
        color: "warning",
        description: validationError,
        title: t("guidedAdd.validation.title"),
      });
      return;
    }

    setIsGenerating(true);
    setFormError("");
    try {
      const response = await apiFetch("/api/endpoints/registration-token", {
        body: JSON.stringify({
          name: form.name.trim(),
          connectionMode: form.connectionMode,
          certificate: {
            provider: form.certificateProvider,
            domain: form.certificateDomain.trim(),
            email: form.acmeEmail.trim(),
          },
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const data = (await response
        .json()
        .catch(() => ({}))) as RegistrationTokenResponse;

      if (!response.ok || !data.token || !data.expiresAt) {
        throw new Error(data.error || t("guidedAdd.generateFailedDesc"));
      }

      const command = buildCommand(data.token);

      setGeneratedCommand(command);
      setExpiresAt(data.expiresAt);
      onCopyCommand(command);
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : t("guidedAdd.generateFailedDesc"),
      );
      addToast({
        color: "danger",
        description:
          error instanceof Error
            ? error.message
            : t("guidedAdd.generateFailedDesc"),
        title: t("guidedAdd.generateFailed"),
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setGeneratedCommand("");
      setExpiresAt("");
    }
    onOpenChange(open);
  };

  return (
    <Modal
      isOpen={isOpen}
      placement="top-center"
      scrollBehavior="inside"
      size="3xl"
      onOpenChange={handleOpenChange}
    >
      <ModalContent>
        {(onClose) => (
          <>
            <ModalHeader className="flex items-center gap-2">
              <Icon
                className="text-primary"
                icon="lucide:list-checks"
                width={20}
              />
              {t("guidedAdd.title")}
            </ModalHeader>
            <ModalBody className="gap-4 pb-2">
              <section className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Select
                    label={zh ? "连接方式" : "Connection mode"}
                    selectedKeys={[form.connectionMode]}
                    disallowEmptySelection
                    onChange={(e) => {
                      const mode = e.target.value as "direct" | "agent";
                      setForm((current) => ({
                        ...current,
                        connectionMode: mode,
                        certificateProvider:
                          mode === "direct" &&
                          current.certificateProvider === "certbot"
                            ? "certd"
                            : current.certificateProvider,
                      }));
                      invalidateCommand();
                    }}
                  >
                    <SelectItem key="direct">
                      {zh ? "被动" : "Passive"}
                    </SelectItem>
                    <SelectItem key="agent">
                      {zh ? "主动" : "Active"}
                    </SelectItem>
                  </Select>
                  <Select
                    label={zh ? "证书来源" : "Certificate source"}
                    selectedKeys={[form.certificateProvider]}
                    disallowEmptySelection
                    onChange={(e) =>
                      updateField(
                        "certificateProvider",
                        e.target
                          .value as GuidedInstallForm["certificateProvider"],
                      )
                    }
                    items={[
                      {
                        key: "certd",
                        label: "Certd",
                      },
                      {
                        key: "manual",
                        label: zh ? "手动" : "Manual",
                      },
                      ...(form.connectionMode === "agent"
                        ? [
                            {
                              key: "certbot",
                              label: "Certbot",
                            },
                          ]
                        : []),
                    ]}
                  >
                    {(item) => (
                      <SelectItem key={item.key}>{item.label}</SelectItem>
                    )}
                  </Select>
                </div>
                {form.certificateProvider === "certbot" && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input
                      isRequired
                      label={zh ? "证书域名" : "Certificate domain"}
                      value={form.certificateDomain}
                      placeholder="portal.example.com"
                      onValueChange={(value) =>
                        updateField("certificateDomain", value)
                      }
                    />
                    <Input
                      isRequired
                      type="email"
                      label={zh ? "ACME 联系邮箱" : "ACME contact email"}
                      value={form.acmeEmail}
                      onValueChange={(value) => updateField("acmeEmail", value)}
                    />
                    <p className="text-xs text-default-500 sm:col-span-2">
                      {zh
                        ? "安装脚本会自动安装 Certbot，并在节点申请证书、部署私钥和配置续期。域名需解析到节点且公网可访问 80 端口。运行脚本即同意 Let's Encrypt 服务条款。"
                        : "The script installs Certbot, obtains and deploys the certificate, and enables renewal. Point the domain to this node and allow inbound port 80. Running the script accepts the Let's Encrypt terms."}
                    </p>
                  </div>
                )}
              </section>
              <section>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input
                    isRequired
                    label={t("guidedAdd.name")}
                    labelPlacement="outside"
                    maxLength={50}
                    value={form.name}
                    onValueChange={(value) => updateField("name", value)}
                  />
                  <Input
                    isRequired
                    description={t("guidedAdd.dashUrlHint")}
                    label={t("guidedAdd.dashUrl")}
                    labelPlacement="outside"
                    type="url"
                    value={form.dashUrl}
                    onValueChange={(value) => updateField("dashUrl", value)}
                  />
                </div>
              </section>

              <section>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Input
                    label={t("guidedAdd.listenHost")}
                    isDisabled={form.connectionMode === "agent"}
                    labelPlacement="outside"
                    placeholder={
                      form.connectionMode === "agent" ? "127.0.0.1" : "0.0.0.0"
                    }
                    value={
                      form.connectionMode === "agent"
                        ? "127.0.0.1"
                        : form.listenHost
                    }
                    onValueChange={(value) => updateField("listenHost", value)}
                  />
                  <Input
                    isRequired
                    label={t("guidedAdd.port")}
                    labelPlacement="outside"
                    max={65535}
                    min={1}
                    type="number"
                    value={form.port}
                    onValueChange={(value) => updateField("port", value)}
                  />
                  <Input
                    isRequired
                    label={t("guidedAdd.prefix")}
                    labelPlacement="outside"
                    startContent={
                      <span className="text-small text-default-400">/</span>
                    }
                    value={form.prefix}
                    onValueChange={(value) => updateField("prefix", value)}
                  />
                </div>

                {form.connectionMode === "direct" ? (
                  <div className="mt-4">
                    <p className="mb-2 text-small font-medium text-foreground">
                      {t("guidedAdd.tlsMode")}
                    </p>
                    <Tabs
                      fullWidth
                      aria-label={t("guidedAdd.tlsMode")}
                      selectedKey={form.tlsMode}
                      size="sm"
                      variant="bordered"
                      onSelectionChange={(key) =>
                        updateField("tlsMode", String(key) as TLSMode)
                      }
                    >
                      <Tab key="0" title={t("guidedAdd.tlsHttp")} />
                      <Tab key="1" title={t("guidedAdd.tlsSelfSigned")} />
                      <Tab key="2" title={t("guidedAdd.tlsPem")} />
                    </Tabs>
                  </div>
                ) : (
                  <p className="mt-4 text-xs text-default-500">
                    {zh
                      ? "OpenCtrl 仅监听本机 HTTP；管理 API、日志和实时指标经 Agent 的安全连接传输。"
                      : "OpenCtrl listens on loopback HTTP; its API, logs and live metrics travel through the secure Agent connection."}
                  </p>
                )}

                {form.connectionMode === "direct" && form.tlsMode === "2" && (
                  <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input
                      isRequired
                      label={t("guidedAdd.certPath")}
                      labelPlacement="outside"
                      placeholder="/etc/letsencrypt/live/example.com/fullchain.pem"
                      value={form.certPath}
                      onValueChange={(value) => updateField("certPath", value)}
                    />
                    <Input
                      isRequired
                      label={t("guidedAdd.keyPath")}
                      labelPlacement="outside"
                      placeholder="/etc/letsencrypt/live/example.com/privkey.pem"
                      value={form.keyPath}
                      onValueChange={(value) => updateField("keyPath", value)}
                    />
                  </div>
                )}
              </section>

              <section>
                <Select
                  classNames={{ value: "truncate font-mono text-xs" }}
                  items={[
                    { key: "none", label: t("guidedAdd.proxyNone") },
                    ...GITHUB_PROXY_PRESETS.map((proxy) => ({
                      key: proxy,
                      label: proxy,
                    })),
                    { key: "custom", label: t("guidedAdd.proxyCustom") },
                  ]}
                  label={t("guidedAdd.githubProxy")}
                  labelPlacement="outside"
                  selectedKeys={[githubProxyChoice]}
                  onSelectionChange={(keys) => {
                    const choice = String(Array.from(keys)[0] ?? "none");

                    setGithubProxyChoice(choice);
                    invalidateCommand();
                  }}
                >
                  {(option) => (
                    <SelectItem key={option.key}>{option.label}</SelectItem>
                  )}
                </Select>
                {githubProxyChoice === "custom" && (
                  <Input
                    className="mt-4"
                    label={t("guidedAdd.customGithubProxy")}
                    labelPlacement="outside"
                    placeholder="https://proxy.example.com/"
                    type="url"
                    value={customGithubProxy}
                    onValueChange={(value) => {
                      setCustomGithubProxy(value);
                      invalidateCommand();
                    }}
                  />
                )}
                {generatedCommand && (
                  <div className="mt-5 border-t border-divider pt-5">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-success">
                          {t("guidedAdd.commandReady")}
                        </h3>
                        <p className="mt-1 text-xs text-default-500">
                          {t("guidedAdd.tokenExpiresAt", {
                            time: new Date(expiresAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            }),
                          })}
                        </p>
                      </div>
                      <Tooltip content={t("guidedAdd.copyCommand")}>
                        <Button
                          isIconOnly
                          aria-label={t("guidedAdd.copyCommand")}
                          size="sm"
                          variant="light"
                          onPress={() => onCopyCommand(generatedCommand)}
                        >
                          <Icon icon="lucide:copy" width={17} />
                        </Button>
                      </Tooltip>
                    </div>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md border border-divider bg-default-100 p-3 font-mono text-xs leading-5 text-default-700">
                      {generatedCommand}
                    </pre>
                  </div>
                )}
              </section>
            </ModalBody>
            <ModalFooter>
              {formError && (
                <p
                  role="alert"
                  className="mr-auto self-center text-sm text-danger"
                >
                  {formError}
                </p>
              )}
              <Button variant="light" onPress={onClose}>
                {t("guidedAdd.cancel")}
              </Button>
              <Button
                color="primary"
                isLoading={isGenerating}
                startContent={
                  !isGenerating && <Icon icon="lucide:copy-check" width={17} />
                }
                onPress={handleGenerate}
              >
                {generatedCommand
                  ? t("guidedAdd.regenerate")
                  : t("guidedAdd.generate")}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}
