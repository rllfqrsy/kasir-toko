const fs = require('fs');
const path = require('path');

const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const anonKey = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

if (!/^https:\/\/[^/]+$/.test(url) || !anonKey) {
  throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) before building the app configuration.');
}

const config = `window.QORSYA_SUPABASE_CONFIG = Object.freeze(${JSON.stringify({ url, anonKey })});\n`;
fs.writeFileSync(path.join(__dirname, '..', 'js', 'supabase-config.js'), config, 'utf8');
console.log('Generated js/supabase-config.js from application environment variables.');
