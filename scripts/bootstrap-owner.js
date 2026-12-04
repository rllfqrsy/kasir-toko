/**
 * Bootstrap Owner Account
 * Run: node scripts/bootstrap-owner.js
 *
 * Script ini membuat akun Owner pertama di Supabase.
 * Jalankan SEKALI SAJA. Setelah Owner ada, tambah kasir lewat menu Settings.
 */

const https = require('https');
const readline = require('readline');

// ---- Konfigurasi (dari supabase-config.js) ----
const SUPABASE_URL = 'https://sektyvjlekszozrmbrlq.supabase.co';
const ANON_KEY = 'sb_publishable_PInz9NgcH_ou9pL0d0RGEg_4tM8YaTT';

// -----------------------------------------------

function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, ans => { rl.close(); resolve(ans); }));
}

function postJson(url, headers, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...headers }
    };
    const urlObj = new URL(url);
    options.hostname = urlObj.hostname;
    options.path = urlObj.pathname + urlObj.search;
    options.port = 443;

    const req = https.request(options, res => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
        catch (e) { resolve({ status: res.statusCode, body: raw }); }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function main() {
  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('║   Bootstrap Akun Owner — Toko Qorsya POS    ║');
  console.log('╚══════════════════════════════════════════════╝\n');

  // Bisa juga dijalankan dengan argumen:
  // node bootstrap-owner.js <secret> <username> <password>
  let [,, argSecret, argUsername, argPassword] = process.argv;

  const secret   = argSecret   || await prompt('Bootstrap Secret (dari Supabase Dashboard → Settings → Secrets → OWNER_BOOTSTRAP_SECRET): ');
  const username = argUsername || await prompt('Username Owner (3-32 huruf kecil/angka/titik/strip): ');
  const password = argPassword || await prompt('Password Owner (minimal 10 karakter): ');

  if (!secret || secret.trim().length < 10) {
    console.error('\n❌ Secret tidak valid. Dapatkan dari:\n   Supabase Dashboard → Project Settings → Secrets → OWNER_BOOTSTRAP_SECRET');
    process.exit(1);
  }

  if (!username || username.trim().length < 3) {
    console.error('\n❌ Username harus minimal 3 karakter.');
    process.exit(1);
  }
  if (!password || password.trim().length < 10) {
    console.error('\n❌ Password harus minimal 10 karakter.');
    process.exit(1);
  }

  console.log('\n⏳ Membuat akun Owner...');
  const result = await postJson(
    `${SUPABASE_URL}/functions/v1/bootstrap-owner`,
    {
      'apikey': ANON_KEY,
      'x-bootstrap-secret': secret.trim()
    },
    { username: username.trim().toLowerCase(), password: password.trim() }
  );

  if (result.status === 200 || result.status === 201) {
    console.log('\n✅ Akun Owner berhasil dibuat!');
    console.log(`   Username : ${result.body.username}`);
    console.log(`   Owner ID : ${result.body.owner_id}`);
    console.log('\n👉 Sekarang buka aplikasi kasir dan login dengan username/password di atas.');
    console.log('   Tambah akun Kasir dari menu: Settings → Kelola Akun\n');
  } else if (result.status === 409) {
    console.log('\n⚠️  Owner sudah ada sebelumnya. Bootstrap hanya bisa dilakukan sekali.');
    console.log('   Langsung login di aplikasi kasir dengan akun Owner yang sudah ada.\n');
  } else {
    console.error(`\n❌ Gagal (HTTP ${result.status}):`, result.body?.error || result.body);
    console.error('   Pastikan Bootstrap Secret benar dan belum pernah digunakan.\n');
    process.exit(1);
  }
}

main().catch(err => {
  console.error('\n❌ Error:', err.message);
  process.exit(1);
});
