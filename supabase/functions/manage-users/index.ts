import { authenticate, corsHeaders, internalAuthEmail, isAuthenticationError, jsonResponse, normalizeUsername, passwordIsValid } from '../_shared/http.ts';

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const { service, user, profile } = await authenticate(request);
    if (profile.role !== 'owner') return jsonResponse({ error: 'Hanya Owner yang dapat mengelola akun.' }, 403);

    const body = await request.json();
    if (body.action === 'list') {
      const { data, error } = await service
        .from('store_users')
        .select('auth_user_id, username, role, is_active, created_at')
        .eq('owner_id', profile.owner_id)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return jsonResponse({ users: data || [] });
    }

    if (body.action === 'create') {
      const username = normalizeUsername(body.username);
      if (!passwordIsValid(body.password)) {
        return jsonResponse({ error: 'Password harus 10–128 karakter.' }, 400);
      }
      if (!['admin', 'cashier'].includes(body.role)) {
        return jsonResponse({ error: 'Role akun harus Admin atau kasir.' }, 400);
      }

      const authEmail = internalAuthEmail(username);
      const { data: created, error: createError } = await service.auth.admin.createUser({
        email: authEmail,
        password: body.password,
        email_confirm: true,
        app_metadata: {
          owner_id: profile.owner_id,
          role: body.role,
          username,
        },
      });
      if (createError || !created.user) {
        if (createError?.message.toLowerCase().includes('already')) {
          return jsonResponse({ error: 'Username tersebut sudah digunakan.' }, 409);
        }
        throw createError || new Error('Gagal membuat akun.');
      }

      const { error: insertError } = await service.from('store_users').insert({
        auth_user_id: created.user.id,
        owner_id: profile.owner_id,
        username,
        username_normalized: username,
        auth_email: authEmail,
        role: body.role,
        is_active: true,
      });
      if (insertError) {
        await service.auth.admin.deleteUser(created.user.id);
        if (insertError.code === '23505') return jsonResponse({ error: 'Username tersebut sudah digunakan.' }, 409);
        throw insertError;
      }
      return jsonResponse({ created: true, username, role: body.role }, 201);
    }

    if (body.action === 'update') {
      if (!isUuid(body.authUserId) || body.authUserId === user.id) {
        return jsonResponse({ error: 'Akun yang dipilih tidak valid.' }, 400);
      }
      const { data: target, error: targetError } = await service
        .from('store_users')
        .select('auth_user_id, owner_id, username, role, is_active')
        .eq('auth_user_id', body.authUserId)
        .eq('owner_id', profile.owner_id)
        .maybeSingle();
      if (targetError) throw targetError;
      if (!target || target.role === 'owner') return jsonResponse({ error: 'Akun tidak ditemukan atau tidak dapat diubah.' }, 404);

      if (body.role !== undefined && !['admin', 'cashier'].includes(body.role)) {
        return jsonResponse({ error: 'Role akun harus Admin atau kasir.' }, 400);
      }
      if (body.password !== undefined && !passwordIsValid(body.password)) {
        return jsonResponse({ error: 'Password harus 10–128 karakter.' }, 400);
      }
      if (body.isActive !== undefined && typeof body.isActive !== 'boolean') {
        return jsonResponse({ error: 'Status akun tidak valid.' }, 400);
      }

      const nextRole = body.role === undefined ? target.role : body.role;
      const nextActive = body.isActive === undefined ? target.is_active : body.isActive === true;
      const authUpdate: Record<string, unknown> = {
        app_metadata: { owner_id: profile.owner_id, role: nextRole, username: target.username },
        ban_duration: nextActive ? 'none' : '876000h',
      };
      if (body.password !== undefined) authUpdate.password = body.password;

      const { error: authUpdateError } = await service.auth.admin.updateUserById(target.auth_user_id, authUpdate);
      if (authUpdateError) throw authUpdateError;

      const { error: updateError } = await service
        .from('store_users')
        .update({ role: nextRole, is_active: nextActive })
        .eq('auth_user_id', target.auth_user_id)
        .eq('owner_id', profile.owner_id);
      if (updateError) throw updateError;
      return jsonResponse({ updated: true });
    }

    return jsonResponse({ error: 'Aksi pengelolaan akun tidak dikenal.' }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Pengelolaan akun gagal.';
    const status = isAuthenticationError(error) ? 401 : 500;
    return jsonResponse({ error: status === 401 ? message : 'Pengelolaan akun gagal diproses.' }, status);
  }
});
