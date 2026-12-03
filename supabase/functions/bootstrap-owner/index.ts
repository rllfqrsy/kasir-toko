import { corsHeaders, getServiceClient, internalAuthEmail, jsonResponse, normalizeUsername, passwordIsValid } from '../_shared/http.ts';

function constantTimeEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index++) {
    difference |= (a[index] || 0) ^ (b[index] || 0);
  }
  return difference === 0;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const expectedSecret = Deno.env.get('OWNER_BOOTSTRAP_SECRET') || '';
    const suppliedSecret = request.headers.get('x-bootstrap-secret') || '';
    if (expectedSecret.length < 32 || !constantTimeEqual(expectedSecret, suppliedSecret)) {
      return jsonResponse({ error: 'Bootstrap tidak diizinkan.' }, 401);
    }

    const body = await request.json();
    const username = normalizeUsername(body.username);
    if (!passwordIsValid(body.password)) {
      return jsonResponse({ error: 'Password Owner harus 10–128 karakter.' }, 400);
    }

    const service = getServiceClient();
    const { count, error: countError } = await service
      .from('store_users')
      .select('auth_user_id', { count: 'exact', head: true })
      .eq('role', 'owner');
    if (countError) throw countError;
    if ((count || 0) > 0) return jsonResponse({ error: 'Owner sudah dibuat. Bootstrap hanya dapat digunakan sekali.' }, 409);

    let ownerId: string | null = null;
    if (body.existingOwnerId) {
      const existingOwnerId = String(body.existingOwnerId);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(existingOwnerId)) {
        return jsonResponse({ error: 'ID Owner lama tidak valid.' }, 400);
      }
      const { data: legacyUser, error: legacyError } = await service.auth.admin.getUserById(existingOwnerId);
      if (legacyError || !legacyUser.user) {
        return jsonResponse({ error: 'Akun Supabase lama tidak ditemukan; data lama tidak diubah.' }, 400);
      }
      ownerId = existingOwnerId;
    }

    const { data: created, error: createError } = await service.auth.admin.createUser({
      email: internalAuthEmail(username),
      password: body.password,
      email_confirm: true,
      app_metadata: { role: 'owner', username },
    });
    if (createError || !created.user) throw createError || new Error('Gagal membuat akun Owner.');
    ownerId ||= created.user.id;

    const { error: metadataError } = await service.auth.admin.updateUserById(created.user.id, {
      app_metadata: { role: 'owner', username, owner_id: ownerId },
    });
    if (metadataError) {
      await service.auth.admin.deleteUser(created.user.id);
      throw metadataError;
    }

    const { error: insertError } = await service.from('store_users').insert({
      auth_user_id: created.user.id,
      owner_id: ownerId,
      username,
      username_normalized: username,
      auth_email: internalAuthEmail(username),
      role: 'owner',
      is_active: true,
    });
    if (insertError) {
      await service.auth.admin.deleteUser(created.user.id);
      throw insertError;
    }

    return jsonResponse({ created: true, username, owner_id: ownerId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Bootstrap gagal.';
    const status = message.startsWith('Username harus') || message.startsWith('Password Owner') ? 400 : 500;
    return jsonResponse({ error: status === 400 ? message : 'Bootstrap Owner gagal diproses.' }, status);
  }
});
