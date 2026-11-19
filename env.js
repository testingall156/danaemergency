// Memuat file .env (jika ada) ke process.env, tanpa library tambahan.
// Variabel yang sudah di-set dari sistem/hosting tidak ditimpa.
const fs = require('fs'), path = require('path');
try {
  for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(l);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch (e) { /* .env tidak ada: tidak masalah */ }
