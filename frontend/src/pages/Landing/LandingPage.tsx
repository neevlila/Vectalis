import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart3,
  Check,
  ChevronDown,
  Compass,
  Database,
  FileSpreadsheet,
  Lock,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { VectalisLogo } from '@/components/brand/VectalisLogo';
import { useAuth } from '@/context/AuthContext';
import { Badge, Button, Card } from '@/components/ui/Primitives';

const FAQS = [
  {
    q: 'Does VECTALIS fabricate or estimate numbers using AI?',
    a: 'No. Gemini plans the dashboard structure, selects visualizations, and explains insights, while every metric, aggregation, correlation, and trend is calculated deterministically by our browser DuckDB-WASM Web Worker analytics engine.',
  },
  {
    q: 'Which file formats and dataset sizes are supported?',
    a: 'You can upload CSV, Excel (.xlsx), and JSON files up to the configured upload limit (default 10 MB / 100,000 rows). Malformed rows, duplicate columns, and mixed types are profiled safely without altering your original raw file.',
  },
  {
    q: 'How can I modify a generated dashboard?',
    a: 'Use either the direct Studio controls (chart-type switcher, global filters, layout ordering, add/remove widgets) or instruct the VECTALIS Analyst in plain English—for example, "Change the revenue chart to a bar chart" or "Show only the West region."',
  },
  {
    q: 'Can I export dashboards for stakeholders?',
    a: 'Yes. Export executive PDF reports with charts and summaries, multi-sheet Excel (.xlsx) workbooks, or CSV summaries verified against the dashboard calculations.',
  },
];

export function LandingPage() {
  const { user, theme, setTheme } = useAuth();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const ctaTarget = user ? '/workspace' : '/auth';

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      {/* Navigation */}
      <header className="liquid-glass-nav sticky top-0 z-30 border-b border-[var(--border-subtle)]">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex items-center">
            <VectalisLogo size="md" />
          </Link>

          <nav aria-label="Landing" className="hidden items-center gap-6 text-sm text-[var(--text-secondary)] md:flex">
            <a href="#how-it-works" className="hover:text-[var(--text-primary)]">
              How it works
            </a>
            <a href="#features" className="hover:text-[var(--text-primary)]">
              Features
            </a>
            <a href="#use-cases" className="hover:text-[var(--text-primary)]">
              Use cases
            </a>
            <a href="#faq" className="hover:text-[var(--text-primary)]">
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <Link to={ctaTarget}>
              <Button size="sm">{user ? 'Open Workspace' : 'Get Started'}</Button>
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content">
        {/* Hero */}
        <section className="mx-auto max-w-7xl px-4 pb-12 pt-10 sm:px-6 sm:pb-16 sm:pt-14 lg:pt-20">
          <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="min-w-0 space-y-5 sm:space-y-6 lg:col-span-6">
              <Badge tone="primary">AI-Powered Analytics & Business Intelligence</Badge>
              <h1 className="text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-5xl">
                Turn data into direction.
              </h1>
              <p className="max-w-xl text-base leading-relaxed text-[var(--text-secondary)] sm:text-lg">
                Upload CSV, Excel, or JSON datasets, audit data quality automatically, and generate interactive
                dashboards through natural language—backed by deterministic DuckDB-WASM analytics.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link to={ctaTarget}>
                  <Button size="lg">{user ? 'Go to Workspace' : 'Create Free Workspace'}</Button>
                </Link>
                <a href="#how-it-works">
                  <Button variant="outline" size="lg">
                    See Pipeline
                  </Button>
                </a>
              </div>
              <div className="flex flex-wrap gap-6 pt-2 text-xs text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-[var(--status-positive)]" />
                  Zero fabricated numbers
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-4 w-4 text-[var(--accent-primary)]" />
                  Row-level isolated storage
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <FileSpreadsheet className="h-4 w-4 text-[var(--accent-ai)]" />
                  PDF, Excel & CSV exports
                </span>
              </div>
            </div>

            {/* Product Dashboard Preview */}
            <div className="min-w-0 lg:col-span-6">
              <Card className="overflow-hidden border-[var(--border-strong)] p-4 sm:p-5">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-[var(--text-muted)]">Prompt</p>
                    <p className="text-sm font-medium text-[var(--text-primary)]">
                      “Show revenue, profit margin, monthly growth, and top regions”
                    </p>
                  </div>
                  <Badge tone="ai" className="shrink-0">
                    <Sparkles className="h-3 w-3" />
                    Validated Spec
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-3 sm:gap-3">
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                    <p className="text-[11px] text-[var(--text-muted)]">Revenue</p>
                    <p className="mt-1 tabular-nums text-lg font-bold">$188,200</p>
                    <p className="text-[11px] text-[var(--status-positive)]">+14.2% MoM</p>
                  </div>
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                    <p className="text-[11px] text-[var(--text-muted)]">Net Profit</p>
                    <p className="mt-1 tabular-nums text-lg font-bold">$128,850</p>
                    <p className="text-[11px] text-[var(--status-positive)]">+11.8% MoM</p>
                  </div>
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                    <p className="text-[11px] text-[var(--text-muted)]">Completeness</p>
                    <p className="mt-1 tabular-nums text-lg font-bold">99.4%</p>
                    <p className="text-[11px] text-[var(--text-muted)]">DuckDB verified</p>
                  </div>
                </div>

                <div className="mt-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                  <div className="mb-3 flex items-center justify-between text-xs">
                    <span className="font-semibold">Regional Revenue Share</span>
                    <span className="text-[var(--text-muted)]">Deterministic aggregation</span>
                  </div>
                  <div className="space-y-2.5 text-xs">
                    {[
                      { label: 'North America', pct: 84, val: '$86,300' },
                      { label: 'Europe', pct: 52, val: '$41,600' },
                      { label: 'Asia Pacific', pct: 46, val: '$48,100' },
                      { label: 'Latin America', pct: 18, val: '$9,800' },
                    ].map((row) => (
                      <div key={row.label} className="space-y-1">
                        <div className="flex justify-between">
                          <span className="text-[var(--text-secondary)]">{row.label}</span>
                          <span className="tabular-nums font-medium">{row.val}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-surface-elevated)]">
                          <div className="h-full rounded-full bg-[var(--accent-primary)]" style={{ width: `${row.pct}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="below-fold-section border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <h2 className="text-2xl font-bold">How VECTALIS works</h2>
            <p className="mt-2 max-w-2xl text-sm text-[var(--text-secondary)]">
              A strict separation between AI planning and deterministic analytical execution keeps every number trustworthy.
            </p>
            <div className="mt-8 grid gap-5 md:grid-cols-4">
              {[
                { title: '1. Ingest & Profile', desc: 'Upload CSV, XLSX, or JSON. Detect types, missing values, and duplicates safely.', icon: Database },
                { title: '2. AI Planning', desc: 'Gemini translates your prompt and schema metadata into a validated JSON dashboard spec.', icon: Sparkles },
                { title: '3. DuckDB-WASM Execution', desc: 'In-browser Web Worker SQL computes KPIs, grouped series, correlations, and outliers deterministically.', icon: BarChart3 },
                { title: '4. Converse & Export', desc: 'Refine charts via conversation, apply live filters, and export PDF or Excel reports.', icon: Compass },
              ].map((step) => {
                const Icon = step.icon;
                return (
                  <Card key={step.title} className="bg-[var(--bg-canvas)] p-5">
                    <Icon className="h-5 w-5 text-[var(--accent-primary)]" />
                    <h3 className="mt-3 text-base font-semibold">{step.title}</h3>
                    <p className="mt-1.5 text-sm text-[var(--text-secondary)]">{step.desc}</p>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        {/* Features & Comparison */}
        <section id="features" className="below-fold-section mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <div className="grid gap-10 lg:grid-cols-2">
            <div>
              <h2 className="text-2xl font-bold">Built for reliable business intelligence</h2>
              <p className="mt-2 text-sm text-[var(--text-secondary)]">
                Supported formats: CSV (UTF-8 / Latin-1), Microsoft Excel (.xlsx), and structured JSON arrays.
              </p>
              <ul className="mt-6 space-y-3 text-sm text-[var(--text-secondary)]">
                {[
                  'Automatic KPI delta comparison across time periods',
                  'IQR statistical outlier detection and Pearson correlations',
                  'Explicit, reversible data cleaning (raw file always preserved)',
                  'Interactive Apache ECharts: Bar, Line, Area, Donut, Pie, Scatter, Histogram, Table',
                  'Conversational dashboard editor that preserves unrelated widgets',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-positive)]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <Card id="use-cases" className="min-w-0 overflow-hidden">
              <div className="border-b border-[var(--border-subtle)] px-4 py-3.5 sm:px-5">
                <h3 className="text-sm font-semibold">VECTALIS vs. Manual Spreadsheets</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead className="bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-4 py-2.5">Capability</th>
                      <th className="px-4 py-2.5">VECTALIS</th>
                      <th className="px-4 py-2.5">Manual Spreadsheets</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    <tr>
                      <td className="px-4 py-3 font-medium">Natural-language dashboard build</td>
                      <td className="px-4 py-3 text-[var(--status-positive)]">Seconds</td>
                      <td className="px-4 py-3 text-[var(--text-muted)]">Hours of formulas</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-medium">Data quality & outlier audit</td>
                      <td className="px-4 py-3 text-[var(--status-positive)]">Automatic on upload</td>
                      <td className="px-4 py-3 text-[var(--text-muted)]">Manual checks</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-medium">Conversational chart edits</td>
                      <td className="px-4 py-3 text-[var(--status-positive)]">Built-in</td>
                      <td className="px-4 py-3 text-[var(--text-muted)]">Not supported</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-3 font-medium">Deterministic calculations</td>
                      <td className="px-4 py-3 text-[var(--status-positive)]">DuckDB-WASM</td>
                      <td className="px-4 py-3 text-[var(--text-muted)]">Error-prone cell refs</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="below-fold-section border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-16">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <h2 className="text-2xl font-bold">Frequently asked questions</h2>
            <div className="mt-6 space-y-3">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <Card key={item.q} className="bg-[var(--bg-canvas)]">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-semibold"
                    >
                      {item.q}
                      <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {isOpen && (
                      <div className="border-t border-[var(--border-subtle)] px-5 py-3.5 text-sm text-[var(--text-secondary)]">
                        {item.a}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <footer className="below-fold-section border-t border-[var(--border-subtle)] py-8 text-center text-xs text-[var(--text-muted)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          VECTALIS — Turn data into direction. Deterministic analytics with multi-model AI orchestration.
        </div>
      </footer>
    </div>
  );
}
