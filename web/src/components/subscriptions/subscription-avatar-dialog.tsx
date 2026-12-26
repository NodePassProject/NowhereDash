import {
  Button,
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
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { addToast } from "@heroui/toast";
import { Avatar, Style } from "@dicebear/core";
import glyphs from "@dicebear/styles/glyphs.json";
import icons from "@dicebear/styles/icons.json";
import loops from "@dicebear/styles/loops.json";
import rings from "@dicebear/styles/rings.json";
import shapeGrid from "@dicebear/styles/shape-grid.json";
import cameo from "@dicebear/styles/cameo.json";
import gaze from "@dicebear/styles/gaze.json";
import planets from "@dicebear/styles/planets.json";

import SubscriptionEmojiPicker, {
  emojiSvgURL,
} from "./subscription-emoji-picker";
import { SubscriptionIcon } from "./subscription-icon";

const styleDefinitions = {
  glyphs,
  icons,
  loops,
  rings,
  "shape-grid": shapeGrid,
  cameo,
  gaze,
  planets,
};
const styles: Record<string, Style> = Object.fromEntries(
  Object.entries(styleDefinitions).map(([key, definition]) => [
    key,
    new Style(definition),
  ]),
);

export default function SubscriptionAvatarDialog({
  isOpen,
  uploadedIcon,
  onClose,
  onApply,
  onUpload,
}: {
  isOpen: boolean;
  uploadedIcon: string | null;
  onClose: () => void;
  onApply: (value: string | null) => void;
  onUpload: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const [tab, setTab] = useState("default");
  const [draft, setDraft] = useState<string | null>(null);
  const [symbol, setSymbol] = useState<string | null>(null);
  const [style, setStyle] = useState("icons");
  const [batch, setBatch] = useState(0);
  const [busy, setBusy] = useState(false);
  const candidates = useMemo(
    () =>
      tab !== "fun"
        ? []
        : Array.from({ length: 80 }, (_, i) =>
            emojiSvgURL(
              new Avatar(styles[style], {
                seed: `nowhere-${batch}-${i}`,
                size: 96,
                backgroundColor: "#00000000",
                ...(style === "icons"
                  ? {
                      iconColor: [
                        "#3b82f6",
                        "#14b8a6",
                        "#a855f7",
                        "#f97316",
                        "#e11d48",
                      ],
                    }
                  : {}),
              }).toString(),
            ),
          ),
    [style, batch, tab],
  );
  const apply = async () => {
    setBusy(true);
    try {
      if (tab === "default") {
        onApply(null);
        onClose();

        return;
      }
      const source =
        tab === "emoji" && symbol
          ? emojiSvgURL(symbol)
          : tab === "upload"
            ? uploadedIcon
            : draft;

      if (!source) return;
      const image = new Image();

      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = reject;
        image.src = source;
      });
      const canvas = document.createElement("canvas");

      canvas.width = canvas.height = 96;
      const context = canvas.getContext("2d");

      if (!context) throw new Error("Canvas unavailable");
      const inset = tab === "emoji" ? 8 : 0;

      context.drawImage(image, inset, inset, 96 - inset * 2, 96 - inset * 2);
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("PNG failed"))),
          "image/png",
        ),
      );

      if (blob.size > 32 * 1024) throw new Error("PNG too large");
      onApply(canvas.toDataURL("image/png"));
      onClose();
    } catch {
      addToast({ title: t("form.iconProcessFailed"), color: "danger" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      hideCloseButton={busy}
      isDismissable={!busy}
      isKeyboardDismissDisabled={busy}
      isOpen={isOpen}
      placement="center"
      scrollBehavior="inside"
      size="lg"
      onClose={onClose}
    >
      <ModalContent>
        <ModalHeader>{t("avatar.title")}</ModalHeader>
        <ModalBody className="gap-4">
          <Tabs
            fullWidth
            aria-label={t("avatar.title")}
            selectedKey={tab}
            onSelectionChange={(key) => setTab(String(key))}
          >
            {["default", "emoji", "fun", "upload"].map((key) => (
              <Tab key={key} title={t(`avatar.${key}`)} />
            ))}
          </Tabs>
          <div
            className={
              tab === "default" || tab === "upload"
                ? "flex min-h-64 items-center justify-center"
                : "min-h-64"
            }
          >
            {tab === "default" && (
              <button
                aria-pressed
                aria-label={t("avatar.default")}
                className="rounded-2xl border-2 border-primary p-2 outline-none focus-visible:ring-2 focus-visible:ring-primary"
                type="button"
                onClick={() => setDraft(null)}
              >
                <SubscriptionIcon
                  alt={t("avatar.default")}
                  className="size-24 rounded-xl"
                />
              </button>
            )}
            {tab === "emoji" && (
              <div className="w-full">
                <SubscriptionEmojiPicker value={symbol} onChange={setSymbol} />
              </div>
            )}
            {tab === "fun" && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <Select
                    disallowEmptySelection
                    aria-label={t("avatar.style")}
                    className="min-w-0 flex-1"
                    selectedKeys={[style]}
                    size="sm"
                    onChange={(e) => {
                      if (e.target.value) setStyle(e.target.value);
                    }}
                  >
                    {Object.keys(styles).map((key) => (
                      <SelectItem key={key}>
                        {t(`avatar.styleNames.${key}`)}
                      </SelectItem>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="flat"
                    onPress={() => setBatch((v) => v + 1)}
                  >
                    {t("avatar.shuffle")}
                  </Button>
                </div>
                <div className="h-72 overflow-y-auto overscroll-contain p-1">
                  <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
                    {candidates.map((src, i) => (
                      <button
                        key={src}
                        aria-label={`${t("avatar.fun")} ${i + 1}`}
                        aria-pressed={draft === src}
                        className={`relative flex aspect-square items-center justify-center rounded-lg border-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${draft === src ? "border-primary bg-primary/10" : "border-transparent hover:bg-default-100"}`}
                        type="button"
                        onClick={() => setDraft(src)}
                      >
                        <img alt="" className="size-8" src={src} />
                        {draft === src && (
                          <span
                            aria-hidden="true"
                            className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground"
                          >
                            ✓
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {tab === "upload" && (
              <div className="flex min-h-48 w-full flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-default-300">
                <Button variant="flat" onPress={onUpload}>
                  {t("form.uploadIcon")}
                </Button>
                <span className="text-xs text-default-500">
                  JPG / PNG · 5 MiB
                </span>
                {uploadedIcon && (
                  <span className="text-xs text-success">
                    {t("avatar.uploadReady")}
                  </span>
                )}
              </div>
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button isDisabled={busy} variant="light" onPress={onClose}>
            {t("actions.cancel")}
          </Button>
          <Button
            color="primary"
            isDisabled={
              (tab === "emoji" && !symbol) ||
              (tab === "fun" && !candidates.includes(draft ?? "")) ||
              (tab === "upload" && !uploadedIcon)
            }
            isLoading={busy}
            onPress={() => void apply()}
          >
            {t("avatar.apply")}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
