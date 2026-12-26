import { useEffect, useRef, useState } from "react";
import {
  Button,
  Chip,
  Input,
  Select,
  SelectItem,
  Spinner,
} from "@heroui/react";
import { useTranslation } from "react-i18next";
import {
  certificateRequest,
  type CertificateInventory,
  type NodeCertificate,
} from "@/lib/node-certificates-api";
import CertificateApplyForm from "./certificate-apply-form";

export default function NodeCertificateSelect({
  endpointId,
  certPath,
  keyPath,
  onSelect,
}: {
  endpointId: string;
  certPath: string;
  keyPath: string;
  onSelect: (paths: { certPath: string; keyPath: string }) => void;
}) {
  const { i18n } = useTranslation();
  const text = (cn: string, en: string) =>
    i18n.language.startsWith("zh") ? cn : en;
  const empty = { records: [], certbotAvailable: false, certbotDomain: "" };
  const [inventory, setInventory] = useState<CertificateInventory>(empty);
  const [tab, setTab] = useState("history");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [title, setTitle] = useState("");
  const generation = useRef(0);
  const select = useRef(onSelect);
  select.current = onSelect;
  async function refresh() {
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const data = await certificateRequest<CertificateInventory>(
        `?endpointId=${endpointId}`,
      );
      if (generation.current === current) setInventory(data);
    } catch (e) {
      if (generation.current === current)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (generation.current === current) setLoading(false);
    }
  }
  useEffect(() => {
    setInventory(empty);
    setTab("history");
    setNotice("");
    setTitle("");
    if (endpointId) void refresh();
    return () => {
      generation.current++;
    };
  }, [endpointId]);
  const selected = inventory.records.find(
    (r) => r.certPath === certPath && r.keyPath === keyPath,
  );
  const expired = (r: NodeCertificate) =>
    !!r.notAfter && new Date(r.notAfter).getTime() <= Date.now();
  const applied = (record: NodeCertificate) => {
    select.current(record);
    setInventory((old) => ({
      ...old,
      records: [record, ...old.records.filter((r) => r.id !== record.id)],
    }));
    setTab("history");
    setNotice(
      text(
        "证书已部署，路径已自动填入。",
        "Certificate deployed; paths filled automatically.",
      ),
    );
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex flex-wrap gap-1 rounded-lg bg-default-100 p-1"
          role="tablist"
          aria-label={text("证书配置方式", "Certificate setup")}
        >
          {[
            ["history", text("已部署证书", "Deployed")],
            ["apply", text("申请新证书", "Request")],
            ["manual", text("手动路径", "Manual paths")],
          ].map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              role="tab"
              aria-selected={tab === key}
              variant={tab === key ? "solid" : "light"}
              color={tab === key ? "primary" : "default"}
              onPress={() => {
                setTab(key);
                setError("");
                setNotice("");
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <Button
          size="sm"
          variant="light"
          isLoading={loading}
          isDisabled={!endpointId}
          onPress={() => void refresh()}
        >
          {text("刷新清单", "Refresh")}
        </Button>
      </div>
      {tab === "history" && (
        <div className="space-y-3">
          {loading && !inventory.records.length ? (
            <Spinner size="sm" />
          ) : inventory.records.length ? (
            <Select
              label={text("选择此服务器的证书", "Certificate on this server")}
              placeholder={text(
                "选择后自动填入下方路径",
                "Select to fill paths below",
              )}
              selectedKeys={selected ? [selected.id] : []}
              disabledKeys={inventory.records.filter(expired).map((r) => r.id)}
              onChange={(e) => {
                const record = inventory.records.find(
                  (r) => r.id === e.target.value,
                );
                if (record) {
                  select.current(record);
                  setNotice("");
                }
              }}
            >
              {inventory.records.map((r) => (
                <SelectItem
                  key={r.id}
                  textValue={r.title}
                  description={`${r.provider === "manual" ? text("手动记录 · 未校验", "Manual · unverified") : r.provider} · ${expired(r) ? text("已过期", "Expired") : r.domain || r.certPath}`}
                >
                  {r.title}
                </SelectItem>
              ))}
            </Select>
          ) : (
            <div className="rounded-xl border border-dashed border-default-300 px-4 py-5 text-center">
              <p className="text-sm font-medium">
                {text(
                  "此服务器还没有证书记录",
                  "No certificate records on this server",
                )}
              </p>
              <p className="mt-1 text-xs text-default-500">
                {text(
                  "可直接申请并部署，或记录服务器上已有的证书路径。",
                  "Request a certificate or record existing server paths.",
                )}
              </p>
              <Button
                className="mt-3"
                size="sm"
                color="primary"
                variant="flat"
                onPress={() => setTab("apply")}
              >
                {text("申请证书", "Request certificate")}
              </Button>
            </div>
          )}
          {selected && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-default-500">
              <Chip
                size="sm"
                variant="flat"
                color={selected.verified ? "success" : "warning"}
              >
                {selected.verified
                  ? text("已确认部署", "Deployment confirmed")
                  : text("手动记录 · 未校验", "Manual · unverified")}
              </Chip>
              {selected.notAfter && (
                <span>
                  {text("到期", "Expires")}{" "}
                  {new Date(selected.notAfter).toLocaleDateString()}
                </span>
              )}
              <span>
                {text("记录于", "Recorded")}{" "}
                {new Date(selected.recordedAt).toLocaleDateString()}
              </span>
            </div>
          )}
        </div>
      )}
      <div className={tab === "apply" ? "" : "hidden"}>
        <CertificateApplyForm
          key={endpointId}
          endpointId={Number(endpointId)}
          certbotAvailable={inventory.certbotAvailable}
          certbotDomain={inventory.certbotDomain}
          onDeployed={applied}
        />
      </div>
      {tab !== "apply" && (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Input
            label={text("证书路径", "Certificate path")}
            placeholder="/etc/nowhere/tls/fullchain.pem"
            value={certPath}
            onValueChange={(value) =>
              select.current({ certPath: value, keyPath })
            }
            classNames={{ input: "font-mono text-xs" }}
          />
          <Input
            label={text("私钥路径", "Private key path")}
            placeholder="/etc/nowhere/tls/privkey.pem"
            value={keyPath}
            onValueChange={(value) =>
              select.current({ certPath, keyPath: value })
            }
            classNames={{ input: "font-mono text-xs" }}
          />
        </div>
      )}
      {tab === "manual" && (
        <div className="space-y-3">
          <p className="text-xs text-default-500">
            {text(
              "填写服务器上已部署且 Nowhere 可读取的 PEM 路径。仅记录路径，不读取或上传私钥，也不校验证书文件。",
              "Record PEM paths already readable by Nowhere. Files and private keys are not read, uploaded or validated.",
            )}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              label={text("证书备注", "Certificate name")}
              aria-label={text("证书备注", "Certificate name")}
              placeholder={text(
                "证书备注，例如 example.com",
                "Certificate name, e.g. example.com",
              )}
              value={title}
              onValueChange={setTitle}
            />
            <Button
              variant="flat"
              size="sm"
              className="shrink-0 sm:self-center"
              isDisabled={
                !endpointId || !title.trim() || !certPath || !keyPath || loading
              }
              onPress={async () => {
                const current = generation.current;
                setLoading(true);
                setError("");
                try {
                  const record = await certificateRequest<NodeCertificate>(
                    "/manual",
                    {
                      endpointId: Number(endpointId),
                      title,
                      certPath,
                      keyPath,
                    },
                  );
                  if (generation.current === current) {
                    applied(record);
                    setNotice(
                      text(
                        "已保存路径记录；文件可读性需由服务器管理员确认。",
                        "Paths saved; confirm file readability on the server.",
                      ),
                    );
                  }
                } catch (e) {
                  if (generation.current === current)
                    setError(e instanceof Error ? e.message : String(e));
                } finally {
                  if (generation.current === current) setLoading(false);
                }
              }}
            >
              {text("保存到证书清单", "Save to inventory")}
            </Button>
          </div>
        </div>
      )}
      {notice && (
        <p role="status" className="text-xs text-success-700">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
