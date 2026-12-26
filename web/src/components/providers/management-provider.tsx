import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { apiFetch } from "@/lib/api-client";

interface ManagementState {
  mode: "fleet" | "local";
  localEndpointId: number;
  loading: boolean;
}
const ManagementContext = createContext<ManagementState>({
  mode: "fleet",
  localEndpointId: 0,
  loading: true,
});
export const useManagement = () => useContext(ManagementContext);

export function ManagementProvider({ children }: { children: ReactNode }) {
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<ManagementState>({
    mode: "fleet",
    localEndpointId: 0,
    loading: true,
  });
  useEffect(() => {
    let active = true;
    apiFetch("/api/management")
      .then(async (r) => {
        if (!r.ok)
          throw new Error("无法读取面板运行模式 / Cannot load management mode");
        return r.json();
      })
      .then((value) => {
        if (
          !["local", "fleet"].includes(value.mode) ||
          (value.mode === "local" && !value.setupMode && !value.localEndpointId)
        )
          throw new Error(
            "本机管理配置尚未就绪 / Local configuration is not ready",
          );
        if (active)
          setState({
            mode: value.mode === "local" ? "local" : "fleet",
            localEndpointId: Number(value.localEndpointId) || 0,
            loading: false,
          });
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      active = false;
    };
  }, [revision]);
  if (error)
    return (
      <div className="mx-auto max-w-lg space-y-4 p-8" role="alert">
        <p>{error}</p>
        <button
          className="rounded-lg bg-primary px-4 py-2 text-primary-foreground"
          onClick={() => {
            setError("");
            setRevision((v) => v + 1);
          }}
        >
          重试 / Retry
        </button>
      </div>
    );
  if (state.loading)
    return (
      <div className="p-8 text-sm text-default-500" role="status">
        正在读取面板运行模式 / Loading management mode…
      </div>
    );
  return (
    <ManagementContext.Provider value={state}>
      {children}
    </ManagementContext.Provider>
  );
}
