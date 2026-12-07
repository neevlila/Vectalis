import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import App, { queryClient } from '@/App';
import { api } from '@/services/apiClient';
import { dataStore } from '@/services/dataStore';

describe('Performance & Auth Initialization Regression Guards', () => {
  beforeEach(() => {
    queryClient.clear();
    localStorage.clear();
    document.documentElement.classList.add('dark');
    window.history.pushState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('renders public landing page without requesting /api/v1/system/capabilities', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ gemini_enabled: false }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    expect(
      screen.getByRole('heading', { name: /Turn data into direction\./i })
    ).toBeInTheDocument();

    // Yield microtasks/effects and verify capabilities was never called on landing page
    await new Promise((r) => setTimeout(r, 50));
    const capCalls = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/api/v1/system/capabilities')
    );
    expect(capCalls).toHaveLength(0);
  });

  it('lazily loads /auth and requests capabilities non-blockingly', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ gemini_enabled: true, google_oauth_enabled: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    window.history.pushState({}, '', '/auth');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign in to Workspace/i })).toBeInTheDocument();
    });

    await waitFor(() => {
      const capCalls = fetchMock.mock.calls.filter(([url]) =>
        String(url).includes('/api/v1/system/capabilities')
      );
      expect(capCalls.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('guards protected routes while session restoration is pending and never flashes private content', async () => {
    localStorage.setItem('nexus_bi_token', 'pending-jwt-token');
    let resolveMe!: (val: {
      id: string;
      email: string;
      full_name: string;
      theme: 'dark' | 'light';
      allow_dataset_deletion: boolean;
      created_at: string;
    }) => void;
    const mePromise = new Promise<{
      id: string;
      email: string;
      full_name: string;
      theme: 'dark' | 'light';
      allow_dataset_deletion: boolean;
      created_at: string;
    }>((res) => {
      resolveMe = res;
    });

    vi.spyOn(dataStore, 'getMe').mockReturnValue(mePromise);
    vi.spyOn(dataStore, 'listDatasets').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listDashboards').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listReports').mockResolvedValue([]);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ gemini_enabled: false, worker_enabled: false }),
      })
    );

    window.history.pushState({}, '', '/workspace');
    render(<App />);

    expect(screen.getByText(/Restoring VECTALIS session/i)).toBeInTheDocument();
    expect(screen.queryByText(/Recent Dashboards/i)).not.toBeInTheDocument();

    resolveMe({
      id: 'u1',
      email: 'analyst@vectalis.dev',
      full_name: 'Analyst',
      theme: 'dark',
      allow_dataset_deletion: true,
      created_at: new Date().toISOString(),
    });

    await waitFor(() => {
      expect(screen.getByText(/Recent Dashboards/i)).toBeInTheDocument();
    });
  });

  it('deduplicates concurrent getCapabilities requests in flight', async () => {
    let resolveFetch!: (val: unknown) => void;
    const fetchMock = vi.fn().mockReturnValue(
      new Promise((res) => {
        resolveFetch = res;
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const p1 = api.getCapabilities();
    const p2 = api.getCapabilities();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ gemini_enabled: true, max_upload_size_mb: 10 }),
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.gemini_enabled).toBe(true);
    expect(r2.gemini_enabled).toBe(true);
  });
});
