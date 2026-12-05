import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { VectalisLogo } from '@/components/brand/VectalisLogo';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/services/apiClient';
import { Button, Card } from '@/components/ui/Primitives';

export function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, completeTokenLogin } = useAuth();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const handledRef = useRef(false);

  useEffect(() => {
    if (user) {
      navigate('/workspace', { replace: true });
      return;
    }
    if (handledRef.current) {
      return;
    }

    const queryErr = searchParams.get('error') || searchParams.get('error_description');
    const hashStr = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
    const hashParams = new URLSearchParams(hashStr);
    const hashErr = hashParams.get('error_description') || hashParams.get('error');

    if (queryErr || hashErr) {
      handledRef.current = true;
      setErrorMsg(queryErr || hashErr || 'Google authentication was cancelled or failed.');
      return;
    }

    const backendToken = hashParams.get('token');
    const refreshToken = hashParams.get('refresh_token');
    const supaAccessToken = hashParams.get('access_token');
    const supaRefreshToken = hashParams.get('refresh_token');

    if (!backendToken && !supaAccessToken) {
      handledRef.current = true;
      setErrorMsg('No authentication token was returned from Google. Please try signing in again.');
      return;
    }

    handledRef.current = true;
    const finishOAuth = async () => {
      try {
        if (backendToken) {
          await completeTokenLogin(backendToken, refreshToken);
        } else if (supaAccessToken) {
          const res = await api.exchangeSupabaseOAuth(supaAccessToken);
          await completeTokenLogin(res.access_token, res.refresh_token || supaRefreshToken);
        }
        window.history.replaceState(null, '', '/auth/callback');
        navigate('/workspace', { replace: true });
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Unable to establish authenticated session. Please try signing in again.'
        );
      }
    };

    void finishOAuth();
  }, [user, completeTokenLogin, navigate, searchParams]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-12">
      <Link to="/" className="mb-6 flex items-center">
        <VectalisLogo size="lg" showTagline />
      </Link>

      <Card className="w-full max-w-md p-6 text-center sm:p-8">
        {errorMsg ? (
          <div className="space-y-4">
            <h1 className="text-lg font-semibold text-[var(--text-primary)]">Sign-in incomplete</h1>
            <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-[var(--status-negative)]">
              {errorMsg}
            </p>
            <Link to="/auth" className="inline-block w-full">
              <Button className="w-full">Back to Sign in</Button>
            </Link>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 py-4">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--accent-primary)]" />
            <p className="text-sm font-medium text-[var(--text-primary)]">Completing Google sign-in...</p>
            <p className="text-xs text-[var(--text-muted)]">Verifying your account and loading your workspace.</p>
          </div>
        )}
      </Card>
    </div>
  );
}
