import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { VectalisLogo } from '@/components/brand/VectalisLogo';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/services/apiClient';
import { Button, Card, Input } from '@/components/ui/Primitives';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const signupSchema = z
  .object({
    full_name: z.string().min(2, 'Full name must be at least 2 characters'),
    email: z.string().email('Enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirm_password: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirm_password, {
    message: 'Passwords do not match',
    path: ['confirm_password'],
  });

type LoginForm = z.infer<typeof loginSchema>;
type SignupForm = z.infer<typeof signupSchema>;

const recoveryPasswordSchema = z
  .object({
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirm_password: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.password === data.confirm_password, {
    message: 'Passwords do not match',
    path: ['confirm_password'],
  });

type RecoveryPasswordForm = z.infer<typeof recoveryPasswordSchema>;

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function AuthPage() {
  const { user, capabilities, ensureCapabilities, login, signup } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState<'login' | 'signup' | 'reset' | 'update_password'>('login');
  const [serverError, setServerError] = useState<string | null>(null);
  const [oauthNotice, setOauthNotice] = useState<string | null>(null);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [resetEmail, setResetEmail] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [recoverySession, setRecoverySession] = useState<{ access_token: string; refresh_token?: string } | null>(null);
  const [verifyingRecovery, setVerifyingRecovery] = useState(false);

  const loginForm = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });
  const signupForm = useForm<SignupForm>({ resolver: zodResolver(signupSchema) });
  const recoveryForm = useForm<RecoveryPasswordForm>({ resolver: zodResolver(recoveryPasswordSchema) });

  useEffect(() => {
    if (!capabilities) {
      void ensureCapabilities().catch(() => null);
    }
  }, [capabilities, ensureCapabilities]);

  useEffect(() => {
    const hashStr = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
    const hashParams = new URLSearchParams(hashStr);
    const errParam =
      searchParams.get('error_description') ||
      searchParams.get('error') ||
      hashParams.get('error_description') ||
      hashParams.get('error');

    if (errParam) {
      setServerError(errParam);
      if (hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery') {
        setMode('reset');
      }
      return;
    }

    const type = hashParams.get('type') || searchParams.get('type');
    const accessToken = hashParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token');
    const tokenHash = searchParams.get('token_hash');
    const code = searchParams.get('code');

    if (type === 'recovery' && (accessToken || tokenHash || code)) {
      let active = true;
      setVerifyingRecovery(true);
      setMode('update_password');
      void api
        .verifyRecoverySession({ accessToken, refreshToken, tokenHash, code })
        .then((session) => {
          if (!active) return;
          setRecoverySession(session);
          window.history.replaceState(null, '', '/auth');
        })
        .catch((err) => {
          if (!active) return;
          setServerError(
            err instanceof Error
              ? err.message
              : 'Password recovery link is invalid or has expired. Request a new link below.'
          );
          setMode('reset');
        })
        .finally(() => {
          if (active) setVerifyingRecovery(false);
        });
      return () => {
        active = false;
      };
    }
  }, [searchParams]);

  if (user) {
    return <Navigate to="/workspace" replace />;
  }

  const onLogin = async (values: LoginForm) => {
    setServerError(null);
    setOauthNotice(null);
    try {
      await login(values.email, values.password);
      navigate('/workspace');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to sign in');
    }
  };

  const onSignup = async (values: SignupForm) => {
    setServerError(null);
    setOauthNotice(null);
    try {
      const result = await signup(values.email, values.password, values.full_name);
      if (result.requiresEmailConfirmation) {
        setOauthNotice(
          result.message || 'Account created! Check your email to confirm your address before signing in.'
        );
        setMode('login');
        loginForm.setValue('email', values.email);
        return;
      }
      navigate('/workspace');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to create account');
    }
  };

  const handleGoogleContinue = async () => {
    setServerError(null);
    setOauthNotice(null);

    const activeCapabilities = capabilities ?? (await ensureCapabilities().catch(() => null));

    if (activeCapabilities?.google_oauth_enabled) {
      setOauthBusy(true);
      try {
        const { auth_url } = await api.getGoogleAuthUrl();
        window.location.assign(auth_url);
      } catch (err) {
        setServerError(err instanceof Error ? err.message : 'Unable to start Google sign-in');
        setOauthBusy(false);
      }
      return;
    }

    const supaUrl = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
    if (activeCapabilities?.supabase_google_oauth_enabled && supaUrl) {
      const redirectTo = encodeURIComponent(`${window.location.origin}/auth/callback`);
      window.location.assign(`${supaUrl}/auth/v1/authorize?provider=google&redirect_to=${redirectTo}`);
      return;
    }

    setOauthNotice(
      'Google OAuth is not configured yet. Add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in your Vercel project Environment Variables, or enable Google in Supabase Auth and set SUPABASE_GOOGLE_OAUTH_ENABLED=true.'
    );
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    setResetNotice(null);
    setResetBusy(true);
    try {
      const res = await api.requestPasswordReset(resetEmail);
      setResetNotice(res.message);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setResetBusy(false);
    }
  };

  const onUpdateRecoveredPassword = async (values: RecoveryPasswordForm) => {
    if (!recoverySession) {
      setServerError('Recovery session has expired. Request a new password reset email.');
      setMode('reset');
      return;
    }
    setServerError(null);
    try {
      await api.updateRecoveredPassword(
        recoverySession.access_token,
        recoverySession.refresh_token,
        values.password
      );
      setRecoverySession(null);
      recoveryForm.reset();
      setOauthNotice('Your password has been updated. Sign in with your new password.');
      setMode('login');
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to update password.');
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-12">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <Link to="/" className="mb-6 flex items-center">
        <VectalisLogo size="lg" showTagline />
      </Link>

      <main id="main-content" className="w-full max-w-md">
      <Card className="w-full p-6 sm:p-8">
        <div className="mb-6 flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setServerError(null);
              setOauthNotice(null);
            }}
            className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors cursor-pointer ${
              mode === 'login' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-muted)]'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setServerError(null);
              setOauthNotice(null);
            }}
            className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors cursor-pointer ${
              mode === 'signup' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-muted)]'
            }`}
          >
            Create account
          </button>
        </div>

        {serverError && (
          <div role="alert" className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-[var(--status-negative)]">
            {serverError}
          </div>
        )}

        {oauthNotice && (
          <div role="status" className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--status-warning)]">
            {oauthNotice}
          </div>
        )}

        {mode !== 'reset' && mode !== 'update_password' && (
          <div className="mb-5 space-y-4">
            <button
              type="button"
              onClick={() => void handleGoogleContinue()}
              disabled={oauthBusy}
              className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-canvas)] disabled:opacity-50 cursor-pointer"
            >
              {oauthBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GoogleIcon />}
              Continue with Google
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[var(--border-subtle)]" />
              <span className="mx-3 shrink-0 text-[11px] font-medium tracking-wider text-[var(--text-muted)] uppercase">
                Or continue with email
              </span>
              <div className="flex-grow border-t border-[var(--border-subtle)]" />
            </div>
          </div>
        )}

        {mode === 'login' && (
          <form onSubmit={loginForm.handleSubmit(onLogin)} className="space-y-4">
            <Input
              label="Email"
              type="email"
              autoComplete="email"
              placeholder="analyst@company.com"
              error={loginForm.formState.errors.email?.message}
              {...loginForm.register('email')}
            />
            <Input
              label="Password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              error={loginForm.formState.errors.password?.message}
              {...loginForm.register('password')}
            />
            <Button type="submit" className="w-full" disabled={loginForm.formState.isSubmitting}>
              {loginForm.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              Sign in to Workspace
            </Button>
            <div className="text-center">
              <button
                type="button"
                onClick={() => setMode('reset')}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--accent-primary)] cursor-pointer"
              >
                Forgot your password?
              </button>
            </div>
          </form>
        )}

        {mode === 'signup' && (
          <form onSubmit={signupForm.handleSubmit(onSignup)} className="space-y-4">
            <Input
              label="Full name"
              type="text"
              autoComplete="name"
              placeholder="Alex Rivera"
              error={signupForm.formState.errors.full_name?.message}
              {...signupForm.register('full_name')}
            />
            <Input
              label="Work or student email"
              type="email"
              autoComplete="email"
              placeholder="alex@company.com"
              error={signupForm.formState.errors.email?.message}
              {...signupForm.register('email')}
            />
            <Input
              label="Password"
              type="password"
              autoComplete="new-password"
              placeholder="Minimum 8 characters"
              error={signupForm.formState.errors.password?.message}
              {...signupForm.register('password')}
            />
            <Input
              label="Confirm password"
              type="password"
              autoComplete="new-password"
              placeholder="Re-enter your password"
              error={signupForm.formState.errors.confirm_password?.message}
              {...signupForm.register('confirm_password')}
            />
            <Button type="submit" className="w-full" disabled={signupForm.formState.isSubmitting}>
              {signupForm.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              Create Account
            </Button>
          </form>
        )}

        {mode === 'reset' && (
          <form onSubmit={(e) => void handlePasswordReset(e)} className="space-y-4 text-sm">
            <p className="text-[var(--text-secondary)]">
              Enter your account email and we will dispatch a password recovery link via Supabase Auth.
            </p>
            <Input
              label="Recovery email"
              type="email"
              autoComplete="email"
              placeholder="analyst@company.com"
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              required
            />
            {resetNotice && (
              <p role="status" className="text-xs text-[var(--status-positive)]">
                {resetNotice}
              </p>
            )}
            <Button type="submit" variant="secondary" className="w-full" disabled={resetBusy}>
              {resetBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              Send Password Reset Email
            </Button>
            <button
              type="button"
              onClick={() => {
                setServerError(null);
                setResetNotice(null);
                setMode('login');
              }}
              className="block w-full text-center text-xs text-[var(--accent-primary)] cursor-pointer"
            >
              Back to Sign in
            </button>
          </form>
        )}

        {mode === 'update_password' && (
          <form onSubmit={recoveryForm.handleSubmit(onUpdateRecoveredPassword)} className="space-y-4">
            <h1 className="text-base font-semibold text-[var(--text-primary)]">Set a new password</h1>
            {verifyingRecovery ? (
              <div className="flex items-center gap-2 py-4 text-sm text-[var(--text-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-primary)]" />
                Verifying recovery link...
              </div>
            ) : (
              <>
                <Input
                  label="New password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Minimum 8 characters"
                  error={recoveryForm.formState.errors.password?.message}
                  {...recoveryForm.register('password')}
                />
                <Input
                  label="Confirm new password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Re-enter your new password"
                  error={recoveryForm.formState.errors.confirm_password?.message}
                  {...recoveryForm.register('confirm_password')}
                />
                <Button
                  type="submit"
                  className="w-full"
                  disabled={recoveryForm.formState.isSubmitting || !recoverySession}
                >
                  {recoveryForm.formState.isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Update Password
                </Button>
              </>
            )}
          </form>
        )}
      </Card>
      </main>
    </div>
  );
}
