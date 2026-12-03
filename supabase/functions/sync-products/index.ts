import { authenticate, corsHeaders, isAuthenticationError, jsonResponse } from '../_shared/http.ts';

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const { service, profile } = await authenticate(request);
    const body = await request.json();

    if (body.action === 'list') {
      const offset = Number.isSafeInteger(body.offset) && body.offset >= 0 ? body.offset : 0;
      const limit = Number.isSafeInteger(body.limit) ? Math.min(500, Math.max(1, body.limit)) : 500;
      let query = service
        .from('stock_products')
        .select('sync_id, data, deleted, updated_at')
        .eq('owner_id', profile.owner_id)
        .order('updated_at', { ascending: true })
        .order('sync_id', { ascending: true })
        .range(offset, offset + limit - 1);
      if (typeof body.since === 'string') {
        const since = new Date(body.since);
        if (Number.isNaN(since.getTime())) return jsonResponse({ error: 'Cursor sinkronisasi tidak valid.' }, 400);
        query = query.gte('updated_at', since.toISOString());
      }
      const { data, error } = await query;
      if (error) throw error;
      return jsonResponse({ rows: data || [] });
    }

    if (body.action !== 'upsert' || !Array.isArray(body.rows) || body.rows.length > 500) {
      return jsonResponse({ error: 'Permintaan sinkronisasi tidak valid.' }, 400);
    }
    if (profile.role === 'cashier' && body.rows.some((row: Record<string, unknown>) => row.deleted === true)) {
      return jsonResponse({ error: 'Kasir tidak memiliki izin menghapus produk.' }, 403);
    }

    const rows = body.rows.map((row: Record<string, unknown>) => {
      if (!isUuid(row.sync_id) || row.owner_id !== profile.owner_id || typeof row.deleted !== 'boolean') {
        throw new Error('Format data produk tidak valid.');
      }
      if (!row.data || typeof row.data !== 'object' || Array.isArray(row.data)) {
        throw new Error('Data produk tidak valid.');
      }
      return {
        owner_id: profile.owner_id,
        sync_id: row.sync_id,
        data: row.data as Record<string, unknown>,
        deleted: row.deleted,
        updated_at: new Date().toISOString(),
      };
    });

    if (profile.role === 'cashier' && rows.length) {
      const ids = rows.map((row) => row.sync_id);
      const { data: existing, error: existingError } = await service
        .from('stock_products')
        .select('sync_id, data, deleted')
        .eq('owner_id', profile.owner_id)
        .in('sync_id', ids);
      if (existingError) throw existingError;
      const existingById = new Map((existing || []).map((row) => [row.sync_id, row]));
      for (const row of rows) {
        const current = existingById.get(row.sync_id);
        if (!current || current.deleted) {
          return jsonResponse({ error: 'Produk belum tersedia di cloud. Minta Owner atau Admin menyinkronkannya.' }, 409);
        }
        const incomingData = row.data;
        const currentData = current.data as Record<string, unknown>;
        if (
          typeof incomingData.stock !== 'number' ||
          !Number.isFinite(incomingData.stock) ||
          incomingData.stock < 0 ||
          typeof incomingData.wholesaleStock !== 'number' ||
          !Number.isFinite(incomingData.wholesaleStock) ||
          incomingData.wholesaleStock < 0
        ) {
          return jsonResponse({ error: 'Perubahan stok kasir tidak valid.' }, 400);
        }
        row.data = {
          ...currentData,
          stock: incomingData.stock,
          wholesaleStock: incomingData.wholesaleStock,
          updatedAt: incomingData.updatedAt,
        };
        row.deleted = false;
      }
    }

    const { error: writeError } = await service
      .from('stock_products')
      .upsert(rows, { onConflict: 'owner_id,sync_id' });
    if (writeError) throw writeError;
    return jsonResponse({ written: rows.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Sinkronisasi gagal.';
    const isAuthError = isAuthenticationError(error);
    const isValidationError = message.startsWith('Format data') || message.startsWith('Data produk');
    return jsonResponse({
      error: isAuthError || isValidationError ? message : 'Sinkronisasi gagal diproses.',
    }, isAuthError ? 401 : isValidationError ? 400 : 500);
  }
});
