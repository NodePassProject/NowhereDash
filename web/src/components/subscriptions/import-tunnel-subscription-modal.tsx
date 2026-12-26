import { useEffect, useState } from "react";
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
} from "@heroui/react";
import { addToast } from "@heroui/toast";
import { useTranslation } from "react-i18next";
import {
  createSubscription,
  getSubscription,
  listSubscriptions,
  toSubscriptionPayload,
  updateSubscription,
  type PortalSubscription,
} from "@/lib/subscriptions-api";

export default function ImportTunnelSubscriptionModal({
  isOpen,
  onOpenChange,
  tunnelId,
  tunnelName,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  tunnelId: number;
  tunnelName: string;
}) {
  const { i18n } = useTranslation();
  const text = (cn: string, en: string) =>
    i18n.language.startsWith("zh") ? cn : en;
  const [rows, setRows] = useState<PortalSubscription[]>([]);
  const [mode, setMode] = useState("existing");
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!isOpen) return;
    setMode("existing");
    setSelected("");
    setName(tunnelName);
    setError("");
  }, [isOpen, tunnelId, tunnelName]);
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoading(true);
    setError("");
    setRows([]);
    listSubscriptions()
      .then((data) => {
        if (active) setRows(data);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, revision]);
  const included = (row: PortalSubscription) =>
    row.tunnelIds.includes(tunnelId);
  async function submit() {
    setSaving(true);
    setError("");
    try {
      if (mode === "existing") {
        // Fetch the latest settings before appending; retain limits, aliases,
        // external nodes, output preferences and the existing node order.
        const current = await getSubscription(Number(selected));
        if (!current.tunnelIds.includes(tunnelId)) {
          await updateSubscription(
            current.id,
            toSubscriptionPayload(current, {
              tunnelIds: [...current.tunnelIds, tunnelId],
              nodeOrder: [...current.nodeOrder, { source: "portal", tunnelId }],
            }),
          );
        }
      } else {
        await createSubscription({
          name: name.trim(),
          profileTitle: name.trim(),
          expiresAt: null,
          trafficLimit: null,
          preferences: {
            upCarrier: "tcp",
            downCarrier: "tcp",
            expandCarrierCombos: true,
            includeIpv6: false,
          },
          tunnelIds: [tunnelId],
          tunnelNames: {},
          externalUris: [],
          nodeOrder: [{ source: "portal", tunnelId }],
        });
      }
      addToast({
        title: text("已加入订阅", "Added to subscription"),
        color: "success",
      });
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!saving) onOpenChange(open);
      }}
      placement="center"
      scrollBehavior="inside"
    >
      <ModalContent>
        <ModalHeader>
          {text("将隧道加入订阅", "Add tunnel to subscription")}
        </ModalHeader>
        <ModalBody className="gap-4">
          <Input
            label={text("当前隧道", "Current tunnel")}
            value={tunnelName}
            isReadOnly
          />
          <Tabs
            aria-label={text("订阅目标", "Subscription destination")}
            selectedKey={mode}
            onSelectionChange={(key) => {
              setMode(String(key));
              setError("");
            }}
            isDisabled={saving}
          >
            <Tab
              key="existing"
              title={text("已有订阅", "Existing subscription")}
            />
            <Tab key="new" title={text("新建订阅", "New subscription")} />
          </Tabs>
          {mode === "existing" ? (
            <>
              <Select
                label={text("选择订阅", "Choose subscription")}
                placeholder={text("请选择", "Select a subscription")}
                selectedKeys={selected ? [selected] : []}
                isLoading={loading}
                isDisabled={saving || loading}
                disabledKeys={rows
                  .filter(included)
                  .map((row) => String(row.id))}
                onChange={(e) => setSelected(e.target.value)}
              >
                {rows.map((row) => (
                  <SelectItem
                    key={String(row.id)}
                    textValue={row.name}
                    description={
                      included(row)
                        ? text("已包含当前隧道", "Already contains this tunnel")
                        : `${row.nodeCount} ${text("个节点", "nodes")}`
                    }
                  >
                    {row.name}
                  </SelectItem>
                ))}
              </Select>
              {!loading && !rows.length && !error && (
                <Button variant="flat" onPress={() => setMode("new")}>
                  {text(
                    "暂无订阅，创建一个",
                    "No subscriptions yet — create one",
                  )}
                </Button>
              )}
              {error && (
                <Button
                  size="sm"
                  variant="light"
                  isDisabled={loading || saving}
                  onPress={() => setRevision((value) => value + 1)}
                >
                  {text("重新加载订阅", "Reload subscriptions")}
                </Button>
              )}
            </>
          ) : (
            <Input
              label={text("订阅名称", "Subscription name")}
              value={name}
              maxLength={100}
              isDisabled={saving}
              onValueChange={setName}
            />
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </ModalBody>
        <ModalFooter>
          <Button
            variant="light"
            isDisabled={saving}
            onPress={() => onOpenChange(false)}
          >
            {text("取消", "Cancel")}
          </Button>
          <Button
            color="primary"
            isLoading={saving}
            isDisabled={
              mode === "existing"
                ? !selected ||
                  loading ||
                  rows.some(
                    (row) => String(row.id) === selected && included(row),
                  )
                : !name.trim()
            }
            onPress={() => void submit()}
          >
            {mode === "existing"
              ? text("加入订阅", "Add to subscription")
              : text("创建并加入", "Create and add")}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
