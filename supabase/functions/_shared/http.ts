import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-bootstrap-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export function getServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) throw new Error('Supabase server environment is incomplete.');
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function getPublicClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anonKey) throw new Error('Supabase public environment is incomplete.');
  return createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function authenticate(request: Request) {
  const authorization = request.headers.get('Authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error('Sesi login tidak valid.');

  const service = getServiceClient();
  const { data: userResult, error: userError } = await service.auth.getUser(match[1]);
  if (userError || !userResult.user) throw new Error('Sesi login tidak valid atau sudah berakhir.');
  const user: User = userResult.user;
  const { data: profile, error: profileError } = await service
    .from('store_users')
    .select('auth_user_id, owner_id, username, role, is_active')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile || !profile.is_active) throw new Error('Akun tidak aktif atau tidak memiliki akses toko.');
  return { service, user, profile };
}

export function normalizeUsername(value: unknown): string {
  const username = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw new Error('Username harus 3–32 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.');
  }
  return username;
}

export function passwordIsValid(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 10 && value.length <= 128;
}

export function internalAuthEmail(username: string): string {
  return `${username}@users.qorsya.invalid`;
}

export function isAuthenticationError(error: unknown): boolean {
  return error instanceof Error &&
    (error.message.startsWith('Sesi login') || error.message.startsWith('Akun tidak aktif'));
}
