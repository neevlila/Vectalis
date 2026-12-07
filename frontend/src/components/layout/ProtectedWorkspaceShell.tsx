import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from '@/components/layout/AppShell';
import { registerQueryClient } from '@/services/queryClientRef';

const protectedQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

registerQueryClient(protectedQueryClient);

export function ProtectedWorkspaceShell({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={protectedQueryClient}>
      <AppShell>{children}</AppShell>
    </QueryClientProvider>
  );
}
