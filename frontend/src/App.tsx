import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { VectalisMark } from '@/components/brand/VectalisLogo';
import { LandingPage } from '@/pages/Landing/LandingPage';
import { queryClient } from '@/services/queryClientRef';

export { queryClient };

const AuthPage = lazy(() =>
  import('@/pages/Auth/AuthPage').then((m) => ({ default: m.AuthPage }))
);
const AuthCallbackPage = lazy(() =>
  import('@/pages/Auth/AuthCallbackPage').then((m) => ({ default: m.AuthCallbackPage }))
);
const ProtectedWorkspaceShell = lazy(() =>
  import('@/components/layout/ProtectedWorkspaceShell').then((m) => ({
    default: m.ProtectedWorkspaceShell,
  }))
);
const DashboardSkeleton = lazy(() =>
  import('@/components/loading/DashboardSkeleton').then((m) => ({ default: m.DashboardSkeleton }))
);
const WorkspacePage = lazy(() =>
  import('@/pages/Workspace/WorkspacePage').then((m) => ({ default: m.WorkspacePage }))
);
const UploadPage = lazy(() =>
  import('@/pages/Upload/UploadPage').then((m) => ({ default: m.UploadPage }))
);
const DashboardStudioPage = lazy(() =>
  import('@/pages/Dashboard/DashboardStudioPage').then((m) => ({ default: m.DashboardStudioPage }))
);
const ReportsPage = lazy(() =>
  import('@/pages/Reports/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const SettingsPage = lazy(() =>
  import('@/pages/Settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

function FullPageLoader({ label = 'Loading VECTALIS...' }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
    >
      <VectalisMark className="h-9 w-9 motion-safe:animate-pulse" />
      <p className="text-sm font-medium">{label}</p>
    </div>
  );
}

function RouteLoadingFallback() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading workspace view">
      <div className="flex items-center gap-3 text-sm text-[var(--text-secondary)]">
        <VectalisMark className="h-7 w-7 motion-safe:animate-pulse" />
        <span>Loading VECTALIS workspace module...</span>
      </div>
      <Suspense fallback={null}>
        <DashboardSkeleton />
      </Suspense>
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, capabilities, ensureCapabilities } = useAuth();
  React.useEffect(() => {
    if (!loading && !user) {
      queryClient.clear();
    }
  }, [loading, user]);
  React.useEffect(() => {
    if (user && !capabilities) {
      void ensureCapabilities().catch(() => null);
    }
  }, [user, capabilities, ensureCapabilities]);
  if (loading) {
    return <FullPageLoader label="Restoring VECTALIS session..." />;
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  return (
    <Suspense fallback={<FullPageLoader label="Loading VECTALIS workspace..." />}>
      <ProtectedWorkspaceShell>
        <Suspense fallback={<RouteLoadingFallback />}>{children}</Suspense>
      </ProtectedWorkspaceShell>
    </Suspense>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route
        path="/auth"
        element={
          <Suspense fallback={<FullPageLoader label="Loading sign-in..." />}>
            <AuthPage />
          </Suspense>
        }
      />
      <Route
        path="/auth/callback"
        element={
          <Suspense fallback={<FullPageLoader label="Completing sign-in..." />}>
            <AuthCallbackPage />
          </Suspense>
        }
      />
      <Route
        path="/workspace"
        element={
          <ProtectedRoute>
            <WorkspacePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/upload"
        element={
          <ProtectedRoute>
            <UploadPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/studio"
        element={
          <ProtectedRoute>
            <DashboardStudioPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/studio/:dashboardId"
        element={
          <ProtectedRoute>
            <DashboardStudioPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/reports"
        element={
          <ProtectedRoute>
            <ReportsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <SettingsPage />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
