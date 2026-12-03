import { getPublicClient, getServiceClient, corsHeaders, jsonResponse, internalAuthEmail, normalizeUsername } from '../_shared/http.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const body = await request.json();
    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 1 || password.length > 128) {
      return jsonResponse({ error: 'Username atau password salah.' }, 401);
    }

    const service = getServiceClient();
    const { data: account, error } = await service
      .from('store_users')
      .select('auth_user_id, owner_id, username, role, is_active')
      .eq('username_normalized', username)
      .maybeSingle();
    if (error) throw error;
    const { data, error: authError } = await getPublicClient().auth.signInWithPassword({
      email: internalAuthEmail(username),
      password,
    });
    if (
      !account ||
      !account.is_active ||
      authError ||
      !data.session ||
      !data.user ||
      data.user.id !== account.auth_user_id
    ) {
      return jsonResponse({ error: 'Username atau password salah.' }, 401);
    }

    return jsonResponse({
      ...data.session,
      user: {
        ...data.user,
        app_metadata: {
          ...data.user.app_metadata,
          owner_id: account.owner_id,
          role: account.role,
          username: account.username,
        },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Login gagal.';
    const status = message.startsWith('Username harus') ? 400 : 500;
    return jsonResponse({ error: status === 400 ? message : 'Login tidak dapat diproses.' }, status);
  }
});
