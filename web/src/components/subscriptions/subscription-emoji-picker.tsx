import { Button, Input, Select, SelectItem, Spinner } from "@heroui/react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

interface EmojiData {
  icons: Record<string, { body: string; width?: number; height?: number }>;
  categories: Record<string, string[]>;
  chars: Record<string, string>;
  width: number;
  height: number;
}
const categoryKeys = [
  "Smileys & Emotion",
  "People & Body",
  "Animals & Nature",
  "Food & Drink",
  "Travel & Places",
  "Activities",
  "Objects",
  "Symbols",
  "Flags",
];

export const emojiSvgURL = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
let emojiData: Promise<EmojiData> | undefined;

export default function SubscriptionEmojiPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (svg: string) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const [data, setData] = useState<EmojiData | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [limit, setLimit] = useState(80);
  const load = () => {
    setFailed(false);
    emojiData ??= import("@iconify/json/json/twemoji.json")
      .then((m) => m.default as EmojiData)
      .catch((error) => {
        emojiData = undefined;
        throw error;
      });

    return emojiData;
  };

  useEffect(() => {
    let active = true;

    load()
      .then((d) => {
        if (active) setData(d);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
    };
  }, []);
  const names = useMemo(() => {
    if (!data) return [];
    const all =
      category === "all"
        ? Object.keys(data.icons)
        : (data.categories[category] ?? []);
    const search = query.trim().toLowerCase().replace(/_/g, "-");
    const unicodeName = Object.entries(data.chars).find(([code]) => {
      try {
        return (
          String.fromCodePoint(
            ...code.split("-").map((c) => parseInt(c, 16)),
          ).replace(/\ufe0f/g, "") === query.trim().replace(/\ufe0f/g, "")
        );
      } catch {
        return false;
      }
    })?.[1];

    return all.filter(
      (name) =>
        data.icons[name] &&
        (!search ||
          name.includes(search.replace(/ /g, "-")) ||
          name === unicodeName),
    );
  }, [data, category, query]);

  if (!data)
    return (
      <div className="flex h-72 items-center justify-center">
        {failed ? (
          <Button
            onPress={() =>
              load()
                .then(setData)
                .catch(() => setFailed(true))
            }
          >
            {t("avatar.retry")}
          </Button>
        ) : (
          <Spinner label={t("avatar.loading")} />
        )}
      </div>
    );

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input
          isClearable
          aria-label={t("avatar.search")}
          placeholder={t("avatar.search")}
          size="sm"
          value={query}
          onClear={() => {
            setQuery("");
            setLimit(80);
          }}
          onValueChange={(v) => {
            setQuery(v);
            setLimit(80);
          }}
        />
        <Select
          disallowEmptySelection
          aria-label={t("avatar.category")}
          className="w-36 shrink-0"
          selectedKeys={[category]}
          size="sm"
          onChange={(e) => {
            if (e.target.value) {
              setCategory(e.target.value);
              setLimit(80);
            }
          }}
        >
          {[
            <SelectItem key="all">{t("avatar.all")}</SelectItem>,
            ...categoryKeys.map((key, i) => (
              <SelectItem key={key}>{t(`avatar.categories.${i}`)}</SelectItem>
            )),
          ]}
        </Select>
      </div>
      <div className="h-72 overflow-y-auto overscroll-contain p-1">
        <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
          {names.slice(0, limit).map((name) => {
            const icon = data.icons[name];
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon.width ?? data.width} ${icon.height ?? data.height}">${icon.body}</svg>`;

            return (
              <button
                key={name}
                aria-label={name.replace(/-/g, " ")}
                aria-pressed={value === svg}
                className={`relative flex aspect-square items-center justify-center rounded-lg border-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary ${value === svg ? "border-primary bg-primary/10" : "border-transparent hover:bg-default-100"}`}
                title={name.replace(/-/g, " ")}
                type="button"
                onClick={() => onChange(svg)}
              >
                <img
                  alt=""
                  className="size-8"
                  loading="lazy"
                  src={emojiSvgURL(svg)}
                />
                {value === svg && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground"
                  >
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {names.length === 0 && (
          <p className="py-16 text-center text-sm text-default-500">
            {t("avatar.noResults")}
          </p>
        )}
        {names.length > limit && (
          <Button
            className="mt-3 w-full"
            size="sm"
            variant="light"
            onPress={() => setLimit((v) => v + 80)}
          >
            {t("avatar.more")}
          </Button>
        )}
      </div>
      <p className="text-xs text-default-500">
        {t("avatar.emojiCount", { count: names.length })}
      </p>
    </div>
  );
}
