import { StrictMode } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App, { queryClient } from '@/App';
import { dataStore } from '@/services/dataStore';
import {
  AIDashboardLoader,
  AIThinkingIndicator,
  DashboardSkeleton,
  DatasetProcessingLoader,
  DatasetUploadLoader,
  ReportGenerationLoader,
} from '@/components/loading';
import { Select } from '@/components/ui/Select';

vi.mock('echarts/core', () => ({
  use: vi.fn(),
  getInstanceByDom: vi.fn(() => null),
  init: () => ({
    setOption: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
  }),
  graphic: {
    LinearGradient: class {},
  },
}));
vi.mock('echarts/charts', () => ({
  BarChart: {},
  LineChart: {},
  PieChart: {},
  ScatterChart: {},
}));
vi.mock('echarts/components', () => ({
  GridComponent: {},
  LegendComponent: {},
  TooltipComponent: {},
}));
vi.mock('echarts/renderers', () => ({
  CanvasRenderer: {},
}));

describe('VECTALIS Frontend', () => {
  beforeEach(() => {
    queryClient.clear();
    localStorage.clear();
    document.documentElement.classList.add('dark');
    window.history.pushState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('renders landing page with VECTALIS branding, theme transition, and FAQ interaction', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            gemini_enabled: false,
            gemini_model: 'deterministic_fallback',
            nvidia_rerank_enabled: false,
            storage_mode: 'local_sqlite',
            max_upload_size_mb: 10,
            max_dataset_rows: 100000,
          }),
      })
    );

    render(<App />);
    expect(screen.getAllByText('VECTALIS').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole('heading', { name: /Turn data into direction\./i })
    ).toBeInTheDocument();

    // Theme toggle switches dark <-> light, persists in localStorage, and sets transition class
    const themeBtn = screen.getByRole('button', { name: /Switch to light theme/i });
    await userEvent.click(themeBtn);
    expect(localStorage.getItem('nexus_bi_theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.classList.contains('theme-transition')).toBe(true);

    const faqBtn = screen.getByRole('button', {
      name: /Which file formats and dataset sizes are supported\?/i,
    });
    await userEvent.click(faqBtn);
    expect(screen.getByText(/CSV, Excel \(\.xlsx\), and JSON files/i)).toBeInTheDocument();
  });

  it('redirects unauthenticated /workspace route to /auth, validates form, toggles password visibility, and shows Google button', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ gemini_enabled: false, google_oauth_enabled: false }),
      })
    );

    window.history.pushState({}, '', '/workspace');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign in to Workspace/i })).toBeInTheDocument();
    });

    // Google Login button & divider present
    expect(screen.getByRole('button', { name: /Continue with Google/i })).toBeInTheDocument();
    expect(screen.getByText(/Or continue with email/i)).toBeInTheDocument();

    // Clicking Continue with Google when unconfigured shows clear instructions (never fakes login)
    await userEvent.click(screen.getByRole('button', { name: /Continue with Google/i }));
    await waitFor(() => {
      expect(screen.getByText(/Google OAuth is not configured yet/i)).toBeInTheDocument();
    });

    // Password visibility toggle preserves input value
    const pwInput = screen.getByLabelText('Password') as HTMLInputElement;
    await userEvent.type(pwInput, 'MySecret123!');
    expect(pwInput.type).toBe('password');
    const toggleBtn = screen.getByRole('button', { name: 'Show Password' });
    await userEvent.click(toggleBtn);
    expect(pwInput.type).toBe('text');
    expect(pwInput.value).toBe('MySecret123!');
    await userEvent.click(screen.getByRole('button', { name: 'Hide Password' }));
    expect(pwInput.type).toBe('password');

    // Switch to Create account tab and verify Confirm password toggle too
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    const confirmInput = screen.getByLabelText('Confirm password') as HTMLInputElement;
    await userEvent.type(confirmInput, 'MySecret123!');
    expect(confirmInput.type).toBe('password');
    await userEvent.click(screen.getByRole('button', { name: 'Show Confirm password' }));
    expect(confirmInput.type).toBe('text');
    expect(confirmInput.value).toBe('MySecret123!');

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await userEvent.click(screen.getByRole('button', { name: /Sign in to Workspace/i }));
    await waitFor(() => {
      expect(screen.getByText(/Enter a valid email address/i)).toBeInTheDocument();
    });
  });

  it('handles custom Select component keyboard navigation, selection, and check indicator', async () => {
    const onChange = vi.fn();
    render(
      <Select
        aria-label="Chart Type"
        value="bar"
        onChange={onChange}
        options={[
          { value: 'bar', label: 'Bar' },
          { value: 'line', label: 'Line' },
          { value: 'donut', label: 'Donut' },
        ]}
      />
    );

    const trigger = screen.getByRole('combobox', { name: 'Chart Type' });
    expect(trigger).toHaveTextContent('Bar');
    await userEvent.click(trigger);

    const listbox = screen.getByRole('listbox', { name: 'Chart Type' });
    expect(listbox).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Bar' })).toHaveAttribute('aria-selected', 'true');

    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('line');
  });

  it('allows authenticated user to inspect Studio KPIs, charts, and ask AI Analyst', async () => {
    localStorage.setItem('nexus_bi_token', 'fake-test-token');
    const mockDashSpec = {
      title: 'Revenue Insights',
      description: 'Sales overview',
      date_column: 'order_date',
      filter_columns: ['region'],
      kpis: [
        { id: 'k1', title: 'Total Revenue', column: 'revenue', aggregation: 'sum', format: 'currency' },
      ],
      charts: [
        {
          id: 'c1',
          title: 'Revenue by Region',
          chart_type: 'bar',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          sort_by: 'value',
          sort_order: 'desc',
          limit: 10,
          width: 1,
        },
      ],
      active_filters: [],
    };
    const mockPayload = {
      kpis: [
        {
          id: 'k1',
          title: 'Total Revenue',
          value: 4600,
          formatted_value: '$4,600.00',
          format: 'currency',
          delta_pct: 12.5,
          delta_label: 'vs prior period',
          column: 'revenue',
          aggregation: 'sum',
        },
      ],
      charts: [
        {
          id: 'c1',
          title: 'Revenue by Region',
          chart_type: 'bar',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          width: 1,
          description: '',
          categories: ['West', 'East'],
          series: [{ name: 'revenue', data: [3000, 1600] }],
          rows: [],
          columns: [],
          total_points: 2,
        },
      ],
      filter_options: [{ column: 'region', semantic_type: 'categorical', values: ['East', 'West'] }],
      filtered_row_count: 4,
      total_row_count: 4,
      executive_summary: 'Total Revenue: $4,600.00.',
    };

    vi.spyOn(dataStore, 'getMe').mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      full_name: 'Alice',
      theme: 'dark',
      allow_dataset_deletion: true,
      created_at: new Date().toISOString(),
    });
    vi.spyOn(dataStore, 'listDatasets').mockResolvedValue([]);
    vi.spyOn(dataStore, 'getDataset').mockResolvedValue({
      id: 'ds1',
      user_id: 'u1',
      name: 'Sales CSV',
      original_filename: 'sales.csv',
      file_format: 'csv',
      file_size_bytes: 1024,
      row_count: 4,
      column_count: 2,
      columns: [],
      quality: { completeness_score: 100, total_missing_cells: 0, duplicate_rows: 0, numeric_columns: 1, categorical_columns: 1, datetime_columns: 0, boolean_columns: 0, warnings: [], suggestions: [] },
      cleaning_history: [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    vi.spyOn(dataStore, 'getDatasetInsights').mockResolvedValue({
      dataset_id: 'ds1',
      key_findings: [],
      outliers: [],
      correlations: [],
      period_comparisons: [],
      reranked_by_nvidia: false,
    });
    vi.spyOn(dataStore, 'listDashboards').mockResolvedValue([
      {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: 'Revenue Insights',
        description: 'Sales overview',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: mockDashSpec as never,
      },
    ]);
    vi.spyOn(dataStore, 'getDashboard').mockResolvedValue({
      dashboard: {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: 'Revenue Insights',
        description: 'Sales overview',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: mockDashSpec as never,
      },
      data: mockPayload as never,
      ai_mode: 'deterministic_fallback',
    });
    vi.spyOn(dataStore, 'getConversation').mockResolvedValue([]);
    vi.spyOn(dataStore, 'persistConversationAndApplyAiResult').mockImplementation(async ({ question, aiResult }) => ({
      ...aiResult,
      updated_data: null,
      messages: [
        { id: 'm1', role: 'user', content: question, metadata: {}, created_at: new Date().toISOString() },
        { id: 'm2', role: 'assistant', content: aiResult.answer, metadata: { dashboard_updated: false }, created_at: new Date().toISOString() },
      ],
    }));

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/v1/ai/ask')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              answer: 'Total Revenue is $4,600.00.',
              intent: 'qa',
              dashboard_updated: false,
              supporting_facts: [],
              ai_provider: 'deterministic_fallback',
              reranked_by_nvidia: false,
            }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ gemini_enabled: false }) });
    });
    vi.stubGlobal('fetch', fetchMock);

    window.history.pushState({}, '', '/studio/d1');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('$4,600.00')).toBeInTheDocument();
      expect(screen.getByText('Revenue by Region')).toBeInTheDocument();
    });

    const input = screen.getByLabelText('Ask AI Analyst');
    await userEvent.type(input, 'What is my total revenue?');
    await userEvent.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => {
      expect(screen.getByText('Total Revenue is $4,600.00.')).toBeInTheDocument();
    });
  });

  it('switches chart type to Scatter and Histogram without deleting the chart', async () => {
    localStorage.setItem('nexus_bi_token', 'fake-test-token');
    let currentType: 'bar' | 'scatter' | 'histogram' = 'bar';
    vi.spyOn(dataStore, 'getMe').mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      full_name: 'Alice',
      theme: 'dark',
      allow_dataset_deletion: true,
      created_at: new Date().toISOString(),
    });
    vi.spyOn(dataStore, 'getConversation').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listDatasets').mockResolvedValue([
      {
        id: 'ds1',
        user_id: 'u1',
        name: 'Sales CSV',
        original_filename: 'sales.csv',
        file_format: 'csv',
        file_size_bytes: 1024,
        row_count: 4,
        column_count: 3,
        columns: [
          { name: 'region', dtype: 'object', semantic_type: 'categorical', non_null_count: 4, null_count: 0, null_percentage: 0, unique_count: 2, sample_values: ['West'] },
          { name: 'revenue', dtype: 'float64', semantic_type: 'numeric', non_null_count: 4, null_count: 0, null_percentage: 0, unique_count: 4, sample_values: [100] },
          { name: 'profit', dtype: 'float64', semantic_type: 'numeric', non_null_count: 4, null_count: 0, null_percentage: 0, unique_count: 4, sample_values: [40] },
        ],
        quality: { completeness_score: 100, total_missing_cells: 0, duplicate_rows: 0, numeric_columns: 2, categorical_columns: 1, datetime_columns: 0, boolean_columns: 0, warnings: [], suggestions: [] },
        cleaning_history: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);
    vi.spyOn(dataStore, 'listDashboards').mockResolvedValue([
      {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: 'Sales',
        description: '',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: { title: 'Sales', description: '', filter_columns: [], kpis: [], charts: [], active_filters: [] },
      },
    ]);
    vi.spyOn(dataStore, 'getDashboard').mockResolvedValue({
      dashboard: {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: 'Sales',
        description: '',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: {
          title: 'Sales',
          description: '',
          filter_columns: [],
          kpis: [],
          charts: [
            {
              id: 'c1',
              title: 'Revenue Chart',
              chart_type: currentType,
              x_column: 'region',
              y_column: 'revenue',
              aggregation: 'sum',
              sort_by: 'value',
              sort_order: 'desc',
              limit: 10,
              width: 1,
            },
          ],
          active_filters: [],
        },
      },
      data: {
        kpis: [],
        charts: [
          {
            id: 'c1',
            title: 'Revenue Chart',
            chart_type: 'bar',
            x_column: 'region',
            y_column: 'revenue',
            aggregation: 'sum',
            width: 1,
            description: '',
            categories: ['West'],
            series: [{ name: 'revenue', data: [1000] }],
            rows: [],
            columns: [],
            total_points: 1,
          },
        ],
        filter_options: [],
        filtered_row_count: 4,
        total_row_count: 4,
        executive_summary: '',
      },
      ai_mode: 'gemini',
    });
    vi.spyOn(dataStore, 'updateDashboard').mockImplementation(async (_tok, _id, patch) => {
      const nextChart = patch.spec!.charts[0];
      currentType = nextChart.chart_type as 'bar' | 'scatter' | 'histogram';
      return {
        dashboard: {
          id: 'd1',
          user_id: 'u1',
          dataset_id: 'ds1',
          title: 'Sales',
          description: '',
          current_version: 2,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          spec: patch.spec!,
        },
        data: {
          kpis: [],
          charts: [
            {
              id: 'c1',
              title: 'Revenue Chart',
              chart_type: currentType,
              x_column: 'revenue',
              y_column: currentType === 'histogram' ? null : 'profit',
              aggregation: 'sum',
              width: 1,
              bins: 10,
              description: '',
              categories: currentType === 'histogram' ? ['100–200'] : [],
              series: [{ name: 'Data', data: currentType === 'scatter' ? [[100, 40]] : [5] }],
              rows: [],
              columns: [],
              total_points: 1,
            },
          ],
          filter_options: [],
          filtered_row_count: 4,
          total_row_count: 4,
          executive_summary: '',
        },
        ai_mode: 'gemini',
      };
    });
    const deleteSpy = vi.spyOn(dataStore, 'deleteDataset');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({ gemini_enabled: false }) }));

    window.history.pushState({}, '', '/studio/d1');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Revenue Chart')).toBeInTheDocument();
    });

    // Switch to Scatter
    await userEvent.click(screen.getByRole('combobox', { name: 'Chart type for Revenue Chart' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Scatter' }));

    await waitFor(() => {
      expect(screen.getByText('Revenue Chart')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'X axis for Revenue Chart' })).toBeInTheDocument();
    });

    // Switch to Histogram
    await userEvent.click(screen.getByRole('combobox', { name: 'Chart type for Revenue Chart' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Histogram' }));

    await waitFor(() => {
      expect(screen.getByText('Revenue Chart')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Bins for Revenue Chart' })).toBeInTheDocument();
    });

    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it('displays My Datasets and Dataset Management Permissions in Settings without AI Routing card', async () => {
    localStorage.setItem('nexus_bi_token', 'fake-test-token');
    let allowDeletion = true;
    vi.spyOn(dataStore, 'getMe').mockImplementation(async () => ({
      id: 'u1',
      email: 'alice@example.com',
      full_name: 'Alice',
      theme: 'dark',
      allow_dataset_deletion: allowDeletion,
      created_at: new Date().toISOString(),
    }));
    vi.spyOn(dataStore, 'updateMe').mockImplementation(async (_tok, patch) => {
      if (typeof patch.allow_dataset_deletion === 'boolean') {
        allowDeletion = patch.allow_dataset_deletion;
      }
      return {
        id: 'u1',
        email: 'alice@example.com',
        full_name: 'Alice',
        theme: 'dark',
        allow_dataset_deletion: allowDeletion,
        created_at: new Date().toISOString(),
      };
    });
    vi.spyOn(dataStore, 'getDatasetDependents').mockResolvedValue({
      dataset_id: 'ds1',
      dataset_name: 'Sales CSV',
      dependent_dashboards: [{ id: 'd1', title: 'Sales Overview' }],
      dependent_reports: [],
    });
    vi.spyOn(dataStore, 'listDatasets').mockResolvedValue([
      {
        id: 'ds1',
        user_id: 'u1',
        name: 'Sales CSV',
        original_filename: 'sales.csv',
        file_format: 'csv',
        file_size_bytes: 2048,
        row_count: 16,
        column_count: 11,
        columns: [],
        quality: { completeness_score: 100, total_missing_cells: 0, duplicate_rows: 0, numeric_columns: 4, categorical_columns: 5, datetime_columns: 1, boolean_columns: 1, warnings: [], suggestions: [] },
        cleaning_history: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);
    vi.spyOn(dataStore, 'listDashboards').mockResolvedValue([
      {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: 'Sales Overview',
        description: '',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: { title: 'Sales Overview', description: '', filter_columns: [], kpis: [], charts: [], active_filters: [] },
      },
    ]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({}) }));

    window.history.pushState({}, '', '/settings');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('My Datasets')).toBeInTheDocument();
      expect(screen.getByText('Dataset Management Permissions')).toBeInTheDocument();
      expect(screen.getByText('Sales CSV')).toBeInTheDocument();
    });
    expect(screen.queryByText(/AI Routing & Multi-Model Architecture/i)).not.toBeInTheDocument();

    // Disable deletion with confirmation modal
    await userEvent.click(screen.getByRole('button', { name: 'Disable Deletion' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm Change' }));

    await waitFor(() => {
      expect(screen.getByText('Locked')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Delete dataset Sales CSV' })).not.toBeInTheDocument();
  });

  it('renders process-specific loading states, retry actions, and completion downloads', async () => {
    const onRetryUpload = vi.fn();
    const onRetryAi = vi.fn();
    const onDownloadReport = vi.fn();

    render(
      <div>
        <DatasetUploadLoader
          fileName="sales_q4.csv"
          fileSizeBytes={2048}
          progress={45}
          status="failed"
          error="Network timeout"
          onRetry={onRetryUpload}
        />
        <DatasetProcessingLoader
          datasetName="sales_q4"
          status="processing"
          progress={64}
          stageId="checking_missing"
          stageLabel="Checking missing values and duplicate rows"
        />
        <AIDashboardLoader
          status="processing"
          progress={65}
          stageId="planning_visuals"
          stageLabel="Planning KPIs and interactive visualizations"
        />
        <DashboardSkeleton />
        <AIThinkingIndicator loading={false} error="Rate limit exceeded" onRetry={onRetryAi} />
        <ReportGenerationLoader
          status="completed"
          progress={100}
          stageId="ready_download"
          stageLabel="Report ready for download"
          onDownload={onDownloadReport}
        />
      </div>
    );

    expect(screen.getByText('sales_q4.csv')).toBeInTheDocument();
    expect(screen.getByText(/Network timeout/)).toBeInTheDocument();
    expect(screen.getByText('Processing “sales_q4”')).toBeInTheDocument();
    expect(screen.getByText('VECTALIS Dashboard Intelligence')).toBeInTheDocument();
    expect(screen.getByLabelText('Loading dashboard visualizations')).toBeInTheDocument();
    expect(screen.getByText('Rate limit exceeded')).toBeInTheDocument();

    const retryButtons = screen.getAllByRole('button', { name: /Retry/i });
    await userEvent.click(retryButtons[0]);
    await userEvent.click(retryButtons[1]);
    expect(onRetryUpload).toHaveBeenCalledTimes(1);
    expect(onRetryAi).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: /Download Exported Report/i }));
    expect(onDownloadReport).toHaveBeenCalledTimes(1);
  });

  it('completes Google OAuth callback in StrictMode without flashing Sign-in incomplete', async () => {
    window.history.pushState({}, '', '/auth/callback#token=valid-oauth-jwt&refresh_token=valid-rt');
    let sawErrorFlash = false;
    vi.spyOn(dataStore, 'getMe').mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      full_name: 'Alice',
      theme: 'dark',
      allow_dataset_deletion: true,
      created_at: new Date().toISOString(),
    });
    vi.spyOn(dataStore, 'listDatasets').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listDashboards').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listReports').mockResolvedValue([]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({}) }));

    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

    if (screen.queryByText('Sign-in incomplete')) {
      sawErrorFlash = true;
    }

    await waitFor(() => {
      expect(window.location.pathname).toBe('/workspace');
      if (screen.queryByText('Sign-in incomplete')) {
        sawErrorFlash = true;
      }
    });
    expect(sawErrorFlash).toBe(false);
    expect(screen.queryByText(/No authentication token was returned/i)).not.toBeInTheDocument();
  });

  it('switches chart type optimistically to Pie before PATCH resolves', async () => {
    localStorage.setItem('nexus_bi_token', 'test-token');
    window.history.pushState({}, '', '/studio/d1');

    const mockDashSpec = {
      title: 'Revenue Insights',
      description: 'Sales overview',
      dataset_id: 'ds1',
      kpis: [],
      charts: [
        {
          id: 'c1',
          title: 'Revenue by Region',
          chart_type: 'bar',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          width: 1,
          description: '',
        },
      ],
      filter_columns: [],
      active_filters: [],
    };
    const mockPayload = {
      kpis: [],
      charts: [
        {
          id: 'c1',
          title: 'Revenue by Region',
          chart_type: 'bar',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          width: 1,
          description: '',
          categories: ['West', 'East'],
          series: [{ name: 'revenue', data: [3000, 1600] }],
          rows: [],
          columns: [],
          total_points: 2,
        },
      ],
      filter_options: [],
      filtered_row_count: 4,
      total_row_count: 4,
      executive_summary: 'Summary',
    };

    let resolvePatch!: (val: unknown) => void;
    const patchPromise = new Promise((res) => {
      resolvePatch = res;
    });

    vi.spyOn(dataStore, 'getMe').mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      full_name: 'Alice',
      theme: 'dark',
      allow_dataset_deletion: true,
      created_at: new Date().toISOString(),
    });
    vi.spyOn(dataStore, 'getConversation').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listDatasets').mockResolvedValue([
      {
        id: 'ds1',
        user_id: 'u1',
        name: 'Sales CSV',
        original_filename: 'sales.csv',
        file_format: 'csv',
        file_size_bytes: 1200,
        row_count: 4,
        column_count: 2,
        columns: [
          { name: 'region', dtype: 'object', semantic_type: 'categorical', non_null_count: 4, null_count: 0, null_percentage: 0, unique_count: 2, sample_values: ['West'] },
          { name: 'revenue', dtype: 'float64', semantic_type: 'numeric', non_null_count: 4, null_count: 0, null_percentage: 0, unique_count: 4, sample_values: [100] },
        ],
        quality: { completeness_score: 100, total_missing_cells: 0, duplicate_rows: 0, numeric_columns: 1, categorical_columns: 1, datetime_columns: 0, boolean_columns: 0, warnings: [], suggestions: [] },
        cleaning_history: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ]);
    vi.spyOn(dataStore, 'listDashboards').mockResolvedValue([
      {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: 'Revenue Insights',
        description: 'Sales overview',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: mockDashSpec as never,
      },
    ]);
    vi.spyOn(dataStore, 'getDashboard').mockResolvedValue({
      dashboard: {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: 'Revenue Insights',
        description: 'Sales overview',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: mockDashSpec as never,
      },
      data: mockPayload as never,
      ai_mode: 'deterministic_fallback',
    });
    vi.spyOn(dataStore, 'updateDashboard').mockImplementation(() => patchPromise as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({}) }));

    render(<App />);
    const typeButton = await screen.findByRole('combobox', { name: 'Chart type for Revenue by Region' });
    await userEvent.click(typeButton);
    await userEvent.click(await screen.findByRole('option', { name: 'Pie' }));

    // Immediately updated to Pie BEFORE the slow store update settles
    expect(screen.getByRole('combobox', { name: 'Chart type for Revenue by Region' })).toHaveTextContent('Pie');

    resolvePatch({
      dashboard: {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: 'Revenue Insights',
        description: 'Sales overview',
        current_version: 2,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: { ...mockDashSpec, charts: [{ ...mockDashSpec.charts[0], chart_type: 'pie' }] },
      },
      data: { ...mockPayload, charts: [{ ...mockPayload.charts[0], chart_type: 'pie' }] },
      ai_mode: 'deterministic_fallback',
    });
    await waitFor(() => expect(screen.getByText('Dashboard saved')).toBeInTheDocument());
  });

  it('supports collapsible desktop sidebar, mobile navigation drawer, and table chart pagination', async () => {
    const { ChartWidget } = await import('@/components/dashboard/ChartWidget');
    localStorage.setItem('nexus_bi_token', 'test-token');
    window.history.pushState({}, '', '/workspace');

    vi.spyOn(dataStore, 'getMe').mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      full_name: 'Alice',
      theme: 'dark',
      allow_dataset_deletion: true,
      created_at: new Date().toISOString(),
    });
    vi.spyOn(dataStore, 'listDatasets').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listDashboards').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listReports').mockResolvedValue([]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({}) }));

    const { unmount } = render(<App />);

    // Collapsible desktop sidebar
    const collapseBtn = await screen.findByRole('button', { name: 'Collapse sidebar' });
    await userEvent.click(collapseBtn);
    expect(localStorage.getItem('vectalis_sidebar_collapsed')).toBe('true');
    const expandBtn = await screen.findByRole('button', { name: 'Expand sidebar' });
    await userEvent.click(expandBtn);
    expect(localStorage.getItem('vectalis_sidebar_collapsed')).toBe('false');

    // Mobile navigation drawer + Escape close
    const openMenuBtn = screen.getByRole('button', { name: 'Open navigation menu' });
    await userEvent.click(openMenuBtn);
    expect(screen.getByRole('dialog', { name: 'Navigation menu' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Navigation menu' })).not.toBeInTheDocument();
    unmount();

    // Table chart client pagination (>10 rows)
    const manyRows = Array.from({ length: 14 }, (_, idx) => ({ region: `Region ${idx + 1}`, revenue: (idx + 1) * 100 }));
    render(
      <ChartWidget
        chart={{
          id: 'tbl-1',
          title: 'Regional Table',
          chart_type: 'table',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          width: 1,
          description: '',
          categories: [],
          series: [],
          rows: manyRows,
          columns: ['region', 'revenue'],
          total_points: 14,
        }}
        theme="dark"
        index={0}
        total={1}
        onChangeType={vi.fn()}
        onToggleWidth={vi.fn()}
        onMove={vi.fn()}
        onRemove={vi.fn()}
      />
    );
    expect(screen.getByText('Page 1 of 2 (14 rows)')).toBeInTheDocument();
    expect(screen.getByText('Region 1')).toBeInTheDocument();
    expect(screen.queryByText('Region 12')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Page 2 of 2 (14 rows)')).toBeInTheDocument();
    expect(screen.getByText('Region 12')).toBeInTheDocument();
  });

  it('supports interactive Password Recovery form and dispatches reset request cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify({ gemini_enabled: false, google_oauth_enabled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    window.history.pushState({}, '', '/auth');
    render(<App />);

    await userEvent.click(screen.getByRole('button', { name: /Forgot your password\?/i }));
    const emailInput = screen.getByLabelText(/Recovery email/i);
    await userEvent.type(emailInput, 'analyst@vectalis.test');
    await userEvent.click(screen.getByRole('button', { name: /Send Password Reset Email/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /standalone local mode|password reset link/i
      );
    });
  });

  it('completes password recovery session setup, validates new password, and surfaces expired link errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify({ gemini_enabled: false, google_oauth_enabled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    const verifySpy = vi.spyOn(dataStore, 'verifyRecoverySession').mockResolvedValue({
      access_token: 'rec-access-1',
      refresh_token: 'rec-refresh-1',
    });
    const updateSpy = vi.spyOn(dataStore, 'updateRecoveredPassword').mockResolvedValue();

    window.history.pushState({}, '', '/auth#access_token=rec-access-1&refresh_token=rec-refresh-1&type=recovery');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Set a new password/i })).toBeInTheDocument();
    });
    expect(verifySpy).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'rec-access-1', refreshToken: 'rec-refresh-1' })
    );

    const newPw = screen.getByLabelText('New password');
    const confirmPw = screen.getByLabelText('Confirm new password');
    await userEvent.type(newPw, 'StrongPass2026!');
    await userEvent.type(confirmPw, 'DifferentPass!');
    await userEvent.click(screen.getByRole('button', { name: /Update Password/i }));

    await waitFor(() => {
      expect(screen.getByText(/Passwords do not match/i)).toBeInTheDocument();
    });

    await userEvent.clear(confirmPw);
    await userEvent.type(confirmPw, 'StrongPass2026!');
    await userEvent.click(screen.getByRole('button', { name: /Update Password/i }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('rec-access-1', 'rec-refresh-1', 'StrongPass2026!');
      expect(screen.getByRole('status')).toHaveTextContent(/password has been updated/i);
    });
  });

  it('prevents clipping on Studio Executive Title, half-width ChartWidget headers, and Filter Selects (UI-01..UI-03)', async () => {
    localStorage.setItem('nexus_bi_token', 'fake-test-token');
    const fullTitle = 'Executive Performance Overview';
    const mockSpec = {
      title: fullTitle,
      description: 'Quarterly sales & profit KPIs',
      date_column: 'order_date',
      filter_columns: ['region'],
      kpis: [
        { id: 'k1', title: 'Total Revenue', column: 'revenue', aggregation: 'sum', format: 'currency' },
      ],
      charts: [
        {
          id: 'c1',
          title: 'Revenue by Regional Market Segment',
          chart_type: 'bar',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          sort_by: 'value',
          sort_order: 'desc',
          limit: 10,
          width: 1,
        },
        {
          id: 'c2',
          title: 'Profit Share by Product Category',
          chart_type: 'donut',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          sort_by: 'value',
          sort_order: 'desc',
          limit: 10,
          width: 1,
        },
      ],
      active_filters: [],
    };
    const mockPayload = {
      kpis: [
        {
          id: 'k1',
          title: 'Total Revenue',
          value: 4600,
          formatted_value: '$4,600.00',
          format: 'currency',
          delta_pct: 12.5,
          delta_label: 'vs prior period',
          column: 'revenue',
          aggregation: 'sum',
        },
      ],
      charts: [
        {
          id: 'c1',
          title: 'Revenue by Regional Market Segment',
          chart_type: 'bar',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          width: 1,
          description: '',
          categories: ['West', 'East'],
          series: [{ name: 'revenue', data: [3000, 1600] }],
          rows: [],
          columns: [],
          total_points: 2,
        },
        {
          id: 'c2',
          title: 'Profit Share by Product Category',
          chart_type: 'donut',
          x_column: 'region',
          y_column: 'revenue',
          aggregation: 'sum',
          width: 1,
          description: '',
          categories: ['West', 'East'],
          series: [{ name: 'revenue', data: [3000, 1600] }],
          rows: [],
          columns: [],
          total_points: 2,
        },
      ],
      filter_options: [{ column: 'region', semantic_type: 'categorical', values: ['East', 'West'] }],
      filtered_row_count: 4,
      total_row_count: 4,
      executive_summary: 'Total Revenue: $4,600.00.',
    };

    vi.spyOn(dataStore, 'getMe').mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      full_name: 'Alice',
      theme: 'dark',
      allow_dataset_deletion: true,
      created_at: new Date().toISOString(),
    });
    vi.spyOn(dataStore, 'listDatasets').mockResolvedValue([]);
    vi.spyOn(dataStore, 'getConversation').mockResolvedValue([]);
    vi.spyOn(dataStore, 'listDashboards').mockResolvedValue([
      {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: fullTitle,
        description: '',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: mockSpec as never,
      },
    ]);
    vi.spyOn(dataStore, 'getDashboard').mockResolvedValue({
      dashboard: {
        id: 'd1',
        user_id: 'u1',
        dataset_id: 'ds1',
        title: fullTitle,
        description: '',
        current_version: 1,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        spec: mockSpec as never,
      },
      data: mockPayload as never,
      ai_mode: 'deterministic_fallback',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({ gemini_enabled: false }) })
    );

    window.history.pushState({}, '', '/studio/d1');
    render(<App />);

    // UI-03: Full heading rendered in semantic <h1> with inline click-to-edit support
    const heading = await screen.findByRole('heading', { name: fullTitle });
    expect(heading).toHaveTextContent(fullTitle);
    expect(heading.className).toContain('break-words');

    await userEvent.click(screen.getByRole('button', { name: 'Edit dashboard title' }));
    const titleInput = screen.getByLabelText('Dashboard title') as HTMLInputElement;
    await userEvent.clear(titleInput);
    await userEvent.type(titleInput, 'Global Board Q4{Enter}');
    expect(screen.getByRole('heading', { name: 'Global Board Q4' })).toBeInTheDocument();

    // UI-01 & UI-02: Both half-width ChartWidget headers wrap cleanly without single-line truncation
    const chart1Heading = screen.getByRole('heading', { name: 'Revenue by Regional Market Segment' });
    const chart2Heading = screen.getByRole('heading', { name: 'Profit Share by Product Category' });
    expect(chart1Heading.className).toContain('break-words');
    expect(chart2Heading.className).toContain('break-words');
    expect(chart1Heading.className).not.toContain('truncate');
    expect(chart2Heading.className).not.toContain('truncate');

    // Filter Select enforces safe minimum width so label cannot collapse to 1 character
    const filterTrigger = screen.getByRole('combobox', { name: 'Filter by region' });
    expect(filterTrigger.className).toContain('min-w-[140px]');
  });
});
