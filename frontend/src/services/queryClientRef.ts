import type { QueryClient } from '@tanstack/react-query';

let activeClient: QueryClient | null = null;

export function registerQueryClient(client: QueryClient): void {
  activeClient = client;
}

export function getRegisteredQueryClient(): QueryClient | null {
  return activeClient;
}

export const queryClient = {
  clear(): void {
    activeClient?.clear();
  },
};
