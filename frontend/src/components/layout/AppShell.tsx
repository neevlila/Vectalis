import React, { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { VectalisLogo, VectalisMark } from '@/components/brand/VectalisLogo';
import { useAuth } from '@/context/AuthContext';

const SIDEBAR_STORAGE_KEY = 'vectalis_sidebar_collapsed';

const NAV_ITEMS = [
  { to: '/workspace', label: 'Workspace', icon: FolderKanban },
  { to: '/upload', label: 'Data Hub', icon: Upload },
  { to: '/reports', label: 'Reports', icon: FileSpreadsheet },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/studio', label: 'Dashboard Studio', icon: LayoutDashboard },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, theme, setTheme, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen]);

  const toggleDesktopCollapse = () => {
    setDesktopCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleLogout = async () => {
    await logout();
    navigate('/auth');
  };

  const renderNavContent = (collapsed: boolean, isMobile = false) => (
    <div className="flex h-full flex-col justify-between p-3 sm:p-4">
      <div className="space-y-6">
        <div className={`flex items-center ${collapsed ? 'justify-center' : 'justify-between'} px-1`}>
          <Link
            to="/workspace"
            onClick={() => setMobileOpen(false)}
            className="flex items-center"
            aria-label="VECTALIS Workspace Home"
          >
            {collapsed ? <VectalisMark className="h-8 w-8" /> : <VectalisLogo size="md" />}
          </Link>

          {!isMobile && !collapsed && (
            <button
              type="button"
              onClick={toggleDesktopCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="rounded-lg border border-transparent p-1.5 text-[var(--text-muted)] transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {!isMobile && collapsed && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={toggleDesktopCollapse}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        <nav aria-label={isMobile ? 'Mobile navigation' : 'Primary'} className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                title={collapsed ? item.label : undefined}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `flex min-h-[42px] items-center ${collapsed ? 'justify-center px-2' : 'gap-3 px-3'} rounded-lg py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
        <div className={`flex items-center ${collapsed ? 'justify-center' : 'justify-between px-2'}`}>
          {!collapsed && <span className="text-xs text-[var(--text-muted)]">Appearance</span>}
          <button
            type="button"
            onClick={() => void setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)]"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        {!collapsed && (
          <div className="rounded-lg bg-[var(--bg-surface-elevated)] px-3 py-2.5">
            <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
              {user?.full_name || 'Analyst'}
            </p>
            <p className="truncate text-[11px] text-[var(--text-muted)]">{user?.email}</p>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleLogout()}
          title={collapsed ? 'Log out' : undefined}
          className={`flex min-h-[42px] w-full items-center ${collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} rounded-lg py-2 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--status-negative)]`}
        >
          <LogOut className="h-4 w-4 shrink-0" />
          {!collapsed && <span>Log out</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Collapsible Desktop Sidebar */}
      <aside
        aria-label="Sidebar navigation"
        className={`liquid-glass-nav hidden shrink-0 border-r border-[var(--border-subtle)] transition-[width] duration-200 lg:block ${
          desktopCollapsed ? 'w-[76px]' : 'w-60'
        }`}
      >
        <div className="sticky top-0 h-screen overflow-y-auto">{renderNavContent(desktopCollapsed, false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="fixed inset-0 bg-[#081426]/65 backdrop-blur-xs"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="liquid-glass-nav relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-3 flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-elevated)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
            {renderNavContent(false, true)}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="liquid-glass-nav sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2.5 sm:px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={mobileOpen}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-primary)]"
          >
            <Menu className="h-4 w-4" />
          </button>
          <Link to="/workspace" className="min-w-0">
            <VectalisLogo size="sm" />
          </Link>
          <button
            type="button"
            onClick={() => void setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle theme"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-[var(--border-subtle)] p-2 text-[var(--text-secondary)]"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>

        <main id="main-content" className="min-w-0 flex-1 px-3 py-4 sm:p-6 lg:p-8">
          <div className="mx-auto w-full max-w-7xl min-w-0 2xl:max-w-[1600px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
