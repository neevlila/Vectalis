import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { AppShell } from '@/components/layout/AppShell';
import { VectalisMark } from '@/components/brand/VectalisLogo';
import { DashboardSkeleton } from '@/components/loading';
import { LandingPage } from '@/pages/Landing/LandingPage';
import { AuthPage } from '@/pages/Auth/AuthPage';
import { AuthCallbackPage } from '@/pages/Auth/AuthCallbackPage';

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

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

function RouteLoadingFallback() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading workspace view">
      <div className="flex items-center gap-3 text-sm text-[var(--text-secondary)]">
        <VectalisMark className="h-7 w-7 motion-safe:animate-pulse" />
        <span>Loading VECTALIS workspace module...</span>
      </div>
      <DashboardSkeleton />
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  React.useEffect(() => {
    if (!loading && !user) {
      queryClient.clear();
    }
  }, [loading, user]);
  if (loading) {
    return (
      <div
        role="status"
        className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
      >
        <VectalisMark className="h-9 w-9 motion-safe:animate-pulse" />
        <p className="text-sm font-medium">Restoring VECTALIS session...</p>
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/auth" replace />;
  }
  return (
    <AppShell>
      <Suspense fallback={<RouteLoadingFallback />}>{children}</Suspense>
    </AppShell>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/auth" element={<AuthPage />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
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
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
