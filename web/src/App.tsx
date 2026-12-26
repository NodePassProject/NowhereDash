import { Navigate, Route, Routes } from "react-router-dom";
import {
  ManagementProvider,
  useManagement,
} from "@/components/providers/management-provider";
import LocalServerPage from "./pages/local";

function EndpointEntry() {
  const { mode, localEndpointId, loading } = useManagement();
  if (loading) return null;
  return mode === "local" ? (
    <Navigate replace to="/local" />
  ) : (
    <EndpointsPage />
  );
}
function HomeEntry() {
  const { mode, loading } = useManagement();
  if (loading) return null;
  return mode === "local" ? (
    <Navigate replace to="/tunnels" />
  ) : (
    <DashboardPage />
  );
}
function ControllerDetailsEntry() {
  const { mode, loading } = useManagement();
  if (loading) return null;
  return mode === "local" ? (
    <Navigate replace to="/local" />
  ) : (
    <EndpointDetailsPage />
  );
}

import DefaultLayout from "./layouts/default";
// 页面组件
import LoginPage from "./pages/login";
import DashboardPage from "./pages/dashboard";
import TunnelsPage from "./pages/tunnels";
import { lazy, Suspense } from "react";
import { useSettings } from "@/components/providers/settings-provider";
const NetworkPage = lazy(() => import("./pages/network"));
import TunnelDetailsPage from "./pages/tunnels/details";
import SubscriptionsPage from "./pages/subscriptions";
import EndpointsPage from "./pages/endpoints";
import SettingsPage from "./pages/settings";
import VersionHistoryPage from "./pages/settings/version-history";
import SetupGuidePage from "./pages/setup-guide";
import SetupPage from "./pages/setup";
import OAuthErrorPage from "./pages/oauth-error";
import OAuthSuccessPage from "./pages/oauth-success";
import DebugPage from "./pages/debug";
import EndpointDetailsPage from "./pages/endpoints/details";
import EndpointSSEDebugPage from "./pages/endpoints/sse-debug";
import ExamplesPage from "./pages/examples";
import IconComparisonPage from "./pages/icon-comparison";

function ExperimentalNetworkEntry() {
  const { settings } = useSettings();
  if (!settings.isExperimentalMode) return <Navigate replace to="/tunnels" />;
  return (
    <Suspense fallback={<div className="p-8">Loading…</div>}>
      <NetworkPage />
    </Suspense>
  );
}

function App() {
  return (
    <ManagementProvider>
      <DefaultLayout>
        <Routes>
          <Route element={<LoginPage />} path="/login" />
          <Route element={<OAuthErrorPage />} path="/oauth-error" />
          <Route element={<OAuthSuccessPage />} path="/oauth-success" />
          <Route element={<SetupGuidePage />} path="/setup-guide" />
          <Route element={<SetupPage />} path="/setup" />
          <Route element={<HomeEntry />} path="/dashboard" />
          <Route element={<LocalServerPage />} path="/local" />
          <Route element={<TunnelsPage />} path="/tunnels" />
          <Route element={<ExperimentalNetworkEntry />} path="/network" />
          <Route element={<TunnelDetailsPage />} path="/tunnels/details" />
          <Route element={<SubscriptionsPage />} path="/subscriptions" />
          <Route element={<EndpointEntry />} path="/endpoints" />
          <Route
            element={<ControllerDetailsEntry />}
            path="/endpoints/details"
          />
          <Route
            element={<EndpointSSEDebugPage />}
            path="/endpoints/sse-debug"
          />
          <Route element={<SettingsPage />} path="/settings" />
          <Route
            element={<VersionHistoryPage />}
            path="/settings/version-history"
          />
          <Route element={<ExamplesPage />} path="/docs" />
          <Route element={<DebugPage />} path="/debug" />
          <Route element={<IconComparisonPage />} path="/icon-comparison" />
          <Route element={<HomeEntry />} path="/" />
        </Routes>
      </DefaultLayout>
    </ManagementProvider>
  );
}

export default App;
