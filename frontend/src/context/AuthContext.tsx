import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  getStoredToken,
  setStoredRefreshToken,
  setStoredToken,
} from '@/services/tokenStorage';
import type { SystemCapabilities, UserProfile } from '@/types/api';

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  theme: 'dark' | 'light';
  capabilities: SystemCapabilities | null;
  ensureCapabilities: () => Promise<SystemCapabilities>;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string, fullName: string) => Promise<{ requiresEmailConfirmation: boolean; message?: string }>;
  completeTokenLogin: (token: string, refreshToken?: string | null) => Promise<void>;
  logout: () => Promise<void>;
  setTheme: (theme: 'dark' | 'light') => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function resolveInitialTheme(): 'dark' | 'light' {
  const saved = localStorage.getItem('nexus_bi_theme');
  if (saved === 'light' || saved === 'dark') {
    return saved;
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

function applyThemeClass(theme: 'dark' | 'light', persist = true) {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  if (persist) {
    localStorage.setItem('nexus_bi_theme', theme);
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(() => Boolean(getStoredToken()));
  const [theme, setThemeState] = useState<'dark' | 'light'>(resolveInitialTheme);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const transitionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const hasSaved = localStorage.getItem('nexus_bi_theme') !== null;
    applyThemeClass(theme, hasSaved);
  }, [theme]);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!media) return;
    const handleOsChange = (e: MediaQueryListEvent) => {
      if (localStorage.getItem('nexus_bi_theme') === null && !user) {
        const next = e.matches ? 'light' : 'dark';
        setThemeState(next);
        applyThemeClass(next, false);
      }
    };
    media.addEventListener?.('change', handleOsChange);
    return () => media.removeEventListener?.('change', handleOsChange);
  }, [user]);

  const ensureCapabilities = useCallback(async (): Promise<SystemCapabilities> => {
    const { api } = await import('@/services/apiClient');
    const caps = await api.getCapabilities();
    setCapabilities(caps);
    return caps;
  }, []);

  const refreshUser = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { api } = await import('@/services/apiClient');
      const profile = await api.getMe();
      setUser(profile);
      setThemeState(profile.theme);
      applyThemeClass(profile.theme);
    } catch {
      setStoredToken(null);
      setStoredRefreshToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (getStoredToken()) {
      void refreshUser();
    }
  }, [refreshUser]);

  const login = async (email: string, password: string) => {
    const { api } = await import('@/services/apiClient');
    const res = await api.login(email, password);
    setStoredToken(res.access_token);
    setStoredRefreshToken(res.refresh_token ?? null);
    setUser(res.user);
    setThemeState(res.user.theme);
  };

  const signup = async (email: string, password: string, fullName: string) => {
    const { api } = await import('@/services/apiClient');
    const res = await api.signup(email, password, fullName);
    if (res.requires_email_confirmation || !res.access_token) {
      return {
        requiresEmailConfirmation: true,
        message: res.message || 'Account created. Check your email to confirm your address before signing in.',
      };
    }
    setStoredToken(res.access_token);
    setStoredRefreshToken(res.refresh_token ?? null);
    setUser(res.user);
    setThemeState(res.user.theme);
    return { requiresEmailConfirmation: false };
  };

  const completeTokenLogin = useCallback(async (token: string, refreshToken?: string | null) => {
    setStoredToken(token);
    if (refreshToken) {
      setStoredRefreshToken(refreshToken);
    }
    await refreshUser();
  }, [refreshUser]);

  const logout = async () => {
    try {
      const { api } = await import('@/services/apiClient');
      await api.logout();
    } catch {
      // Clear local session even if server call fails
    }
    setStoredToken(null);
    setStoredRefreshToken(null);
    setUser(null);
  };

  const setTheme = async (nextTheme: 'dark' | 'light') => {
    const root = document.documentElement;
    if (transitionTimerRef.current) {
      window.clearTimeout(transitionTimerRef.current);
    }
    root.classList.add('theme-transition');
    setThemeState(nextTheme);
    applyThemeClass(nextTheme, true);
    transitionTimerRef.current = window.setTimeout(() => {
      root.classList.remove('theme-transition');
      transitionTimerRef.current = null;
    }, 260);
    if (user) {
      try {
        const { api } = await import('@/services/apiClient');
        const updated = await api.updateMe({ theme: nextTheme });
        setUser(updated);
      } catch {
        // Ignore network error on theme sync
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        theme,
        capabilities,
        ensureCapabilities,
        login,
        signup,
        completeTokenLogin,
        logout,
        setTheme,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
