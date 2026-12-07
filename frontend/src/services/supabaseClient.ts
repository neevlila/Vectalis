import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let cachedTokenKey = '';
let cachedClient: SupabaseClient | null = null;

/**
 * Returns a browser Supabase client using only the public anon/publishable key.
 * When `accessToken` is supplied, injects it as the Authorization header so
 * Supabase RLS (`auth.uid()`) and private Storage bucket folder policies apply strictly.
 */
export function getSupabaseClient(accessToken?: string | null): SupabaseClient {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase public environment variables (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY) are not configured.');
  }
  const key = accessToken || '__anon__';
  if (cachedClient && cachedTokenKey === key) {
    return cachedClient;
  }
  cachedTokenKey = key;
  cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `vectalis-sb-${key.slice(0, 12)}`,
    },
    global: accessToken
      ? {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      : undefined,
  });
  return cachedClient;
}
