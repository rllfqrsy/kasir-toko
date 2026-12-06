const fs = require('fs');
const path = require('path');

const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const anonKey = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

const configPath = path.join(__dirname, '..', 'js', 'supabase-config.js');

if (/^https:\/\/[^/]+$/.test(url) && anonKey) {
  const config = `window.QORSYA_SUPABASE_CONFIG = Object.freeze(${JSON.stringify({ url, anonKey })});\n`;
  fs.writeFileSync(configPath, config, 'utf8');
  console.log('Generated js/supabase-config.js from application environment variables.');
} else if (fs.existsSync(configPath) && /https:\/\/[^"']+/.test(fs.readFileSync(configPath, 'utf8'))) {
  console.log('Using the repository Supabase public configuration.');
} else {
  throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY), or keep a valid js/supabase-config.js.');
}
