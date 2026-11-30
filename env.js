// Memuat file .env (jika ada) ke process.env, tanpa library tambahan.
// Variabel yang sudah di-set dari sistem/hosting (Windows Environment Variables) tidak ditimpa.
// Bila satu nama muncul lebih dari sekali di .env, baris TERAKHIR yang dipakai (sebelumnya yang pertama, sehingga baris kosong dari template
// bisa mengalahkan baris yang sudah diisi). Komentar di ujung baris ("NAMA=nilai  # catatan") dibuang; bila nilai mengandung " #", apit dengan tanda kutip.
const fs = require('fs'), path = require('path');
try {
  const nilai = {};
  for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(l);
    if (!m) continue;
    const q = /^(['"])(.*?)\1(?:\s+#.*)?$/.exec(m[2]);
    nilai[m[1]] = q ? q[2] : m[2].replace(/\s+#.*$/, '');
  }
  for (const k of Object.keys(nilai)) if (!(k in process.env)) process.env[k] = nilai[k];
} catch (e) { /* .env tidak ada: tidak masalah */ }
