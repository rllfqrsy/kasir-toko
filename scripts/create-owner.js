/**
 * Buat akun Owner langsung via Supabase Auth Admin API + insert ke store_users.
 * Tidak butuh bootstrap-owner edge function.
 * 
 * Jalankan: node scripts/create-owner.js
 */

const https = require('https');

// ── CONFIG ──────────────────────────────────────────────────────
const PROJECT_REF  = 'sektyvjlekszozrmbrlq';
const SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
// Ambil dari: Supabase Dashboard → Project Settings → API → service_role key
// GANTI nilai di bawah ini dengan service_role key milik Anda!
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '__PASTE_SERVICE_ROLE_KEY_HERE__';

// ── OWNER YANG AKAN DIBUAT ───────────────────────────────────────
const OWNER_USERNAME = 'owner';
const OWNER_PASSWORD = process.env.SUPABASE_OWNER_PASSWORD || '';
// ────────────────────────────────────────────────────────────────

function request(method, path, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : '';
    const options = {
      hostname: `${PROJECT_REF}.supabase.co`,
      path,
      method,
      port: 443,
      headers: {
        'apikey': SERVICE_ROLE_KEY,
        'Authorization': `Bearer ${SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        ...extraHeaders
      }
    };
    const req = https.request(options, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch (e) { resolve({ status: res.statusCode, body: data }); }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function main() {
  if (!OWNER_PASSWORD) {
    console.error('❌ Set SUPABASE_OWNER_PASSWORD in the environment before running this script.');
    process.exit(1);
  }

  if (SERVICE_ROLE_KEY === '__PASTE_SERVICE_ROLE_KEY_HERE__') {
    console.error('❌ Isi SERVICE_ROLE_KEY di dalam script ini terlebih dahulu!');
    console.error('   Ambil dari: Supabase Dashboard → Project Settings → API → service_role');
    process.exit(1);
  }

  const authEmail = `${OWNER_USERNAME}@users.qorsya.invalid`;
  console.log(`\n🔧 Membuat akun Owner: "${OWNER_USERNAME}"...`);

  // 1. Buat user di auth.users
  const createRes = await request('POST', '/auth/v1/admin/users', {
    email: authEmail,
    password: OWNER_PASSWORD,
    email_confirm: true,
    app_metadata: { role: 'owner', username: OWNER_USERNAME }
  });

  if (createRes.status !== 200 && createRes.status !== 201) {
    // Mungkin sudah ada
    if (JSON.stringify(createRes.body).includes('already')) {
      console.log('⚠️  User auth sudah ada sebelumnya.');
    } else {
      console.error('❌ Gagal buat auth user:', createRes.status, createRes.body);
      process.exit(1);
    }
  }

  let userId = createRes.body?.id;

  // Kalau sudah ada, cari userId-nya
  if (!userId) {
    const listRes = await request('GET', `/auth/v1/admin/users?page=1&per_page=50`, null);
    const existing = listRes.body?.users?.find(u => u.email === authEmail);
    if (!existing) {
      console.error('❌ Tidak bisa menemukan user yang sudah ada.');
      process.exit(1);
    }
    userId = existing.id;
    console.log('   User sudah ada, menggunakan ID:', userId);
  } else {
    console.log('✅ Auth user dibuat, ID:', userId);
  }

  // 2. Update app_metadata dengan owner_id = userId sendiri
  const updateRes = await request('PUT', `/auth/v1/admin/users/${userId}`, {
    app_metadata: { role: 'owner', username: OWNER_USERNAME, owner_id: userId }
  });
  if (updateRes.status !== 200) {
    console.error('❌ Gagal update app_metadata:', updateRes.status, updateRes.body);
    process.exit(1);
  }
  console.log('✅ App metadata diperbarui');

  // 3. Insert ke public.store_users via REST API
  const insertRes = await request('POST', '/rest/v1/store_users', {
    auth_user_id: userId,
    owner_id: userId,
    username: OWNER_USERNAME,
    username_normalized: OWNER_USERNAME,
    auth_email: authEmail,
    role: 'owner',
    is_active: true
  }, { 'Prefer': 'return=representation' });

  if (insertRes.status === 201 || insertRes.status === 200) {
    console.log('✅ store_users record dibuat');
  } else if (insertRes.status === 409 || JSON.stringify(insertRes.body).includes('duplicate')) {
    console.log('⚠️  store_users record sudah ada');
  } else {
    console.error('❌ Gagal insert store_users:', insertRes.status, insertRes.body);
    process.exit(1);
  }

  console.log('\n╔════════════════════════════════════════╗');
  console.log('║   ✅ Akun Owner Berhasil Dibuat!       ║');
  console.log('╠════════════════════════════════════════╣');
  console.log(`║   Username : ${OWNER_USERNAME.padEnd(25)} ║`);
  console.log(`║   Password : ${OWNER_PASSWORD.padEnd(25)} ║`);
  console.log('╚════════════════════════════════════════╝');
  console.log('\n👉 Buka aplikasi kasir dan login dengan data di atas.\n');
}

main().catch(e => {
  console.error('Error:', e.message);
  process.exit(1);
});
