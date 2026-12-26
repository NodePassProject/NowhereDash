import { useTranslation } from "react-i18next";
import { useSettings } from "@/components/providers/settings-provider";
import { useManagement } from "@/components/providers/management-provider";

export const useNavigationItems = () => {
  const { t } = useTranslation("common");
  const { mode } = useManagement();
  const { settings } = useSettings();
  const { i18n } = useTranslation();

  return [
    {
      href: mode === "local" ? "/local" : "/dashboard",
      label:
        mode === "local"
          ? i18n.language.startsWith("zh")
            ? "本机概览"
            : "Server overview"
          : t("nav.dashboard"),
      icon: "solar:chart-2-bold",
    },
    {
      href: "/subscriptions",
      label: t("nav.subscriptionsManage"),
      icon: "lucide:rss",
    },
    {
      href: "/tunnels",
      label:
        mode === "local"
          ? i18n.language.startsWith("zh")
            ? "本机实例"
            : "Local instances"
          : t("nav.tunnelsManage"),
      icon: "solar:transmission-bold",
    },
    ...(settings.isExperimentalMode
      ? [
          {
            href: "/network",
            label: i18n.language.startsWith("zh")
              ? "网络编排 · Beta"
              : "Network · Beta",
            icon: "lucide:network",
          },
        ]
      : []),
    ...(mode === "local"
      ? []
      : [
          {
            href: "/endpoints",
            label: t("nav.endpointsManage"),
            icon: "solar:server-2-bold",
          },
        ]),
  ];
};

export const isNavigationItemActive = (pathname: string, href: string) => {
  const normalized = pathname.replace(/\/+$/, "");
  href = href.split("?")[0];

  if (href === "/dashboard") {
    return (
      normalized === "" ||
      normalized === "/" ||
      normalized === "/dashboard" ||
      normalized.startsWith("/dashboard/")
    );
  }

  return normalized === href || normalized.startsWith(href + "/");
};
