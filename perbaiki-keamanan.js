// Rapikan temuan "npm run periksa" yang AMAN dikerjakan otomatis.
//   npm run perbaiki                         hanya menampilkan apa yang akan dilakukan (tidak ada yang diubah)
//   npm run perbaiki -- --ya                 kerjakan: (1) hapus cadangan lama tanpa enkripsi, (2) hapus ADMIN_PASS dari .env
//   npm run perbaiki -- --ya --produksi      sekaligus isi NODE_ENV=production di .env (untuk server sungguhan)
require('./env');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const Database = require('better-sqlite3'), { init } = require('./kripto');
const E = process.env, DATA = E.DATA_DIR || path.join(__dirname, 'data'), ENV = path.join(__dirname, '.env');
const arg = process.argv.slice(2), ya = arg.includes('--ya'), produksi = arg.includes('--produksi');
const K = init(DATA, E);
console.log(ya ? '\nMemperbaiki...\n' : '\nSIMULASI: tidak ada yang diubah. Tambahkan --ya untuk mengerjakan.\n');

// 1) cadangan database lama TANPA enkripsi: dihapus hanya bila database terenkripsi yang sekarang terbukti bisa dibaca
const lama = path.join(DATA, 'db.sqlite.cadangan-sebelum-enkripsi');
if (!fs.existsSync(lama)) console.log('✔ 1. Tidak ada cadangan lama tanpa enkripsi.');
else {
  let aman = false, n = 0;
  try {
    const db = new Database(path.join(DATA, 'db.sqlite'), { readonly: true, fileMustExist: true });
    const rows = db.prepare('select nik, nama from pengajuan order by id desc limit 5').all(); n = rows.length; db.close();
    aman = rows.every(r => { try { return String(K.decT(r.nik)).length > 0 && String(K.decT(r.nama)).length > 0; } catch (e) { return false; } });
  } catch (e) { aman = false; }
  if (!aman) console.log('✖ 1. DIBATALKAN: data di database sekarang belum terbukti bisa dibaca (DATA_KEY salah?). File lama TIDAK dihapus.');
  else if (!ya) console.log(`• 1. Akan menghapus permanen: ${path.basename(lama)} (database sekarang terbukti terbaca: ${n} pengajuan diuji).`);
  else {
    const size = fs.statSync(lama).size, fd = fs.openSync(lama, 'r+');   // timpa isi dengan acak dulu, lalu hapus (tidak masuk Recycle Bin)
    for (let o = 0; o < size; o += 1 << 20) fs.writeSync(fd, crypto.randomBytes(Math.min(1 << 20, size - o)), 0, Math.min(1 << 20, size - o), o);
    fs.fsyncSync(fd); fs.closeSync(fd); fs.unlinkSync(lama);
    console.log(`✔ 1. ${path.basename(lama)} sudah ditimpa dan dihapus permanen.`);
  }
}

// 2) ADMIN_PASS dan 3) NODE_ENV di .env
let txt = null; try { txt = fs.readFileSync(ENV, 'utf8'); } catch (e) {}
const eol = txt && txt.includes('\r\n') ? '\r\n' : '\n';
let baris = txt === null ? [] : txt.split(/\r?\n/), ubah = false;
if (!E.ADMIN_PASS) console.log('✔ 2. Tidak ada ADMIN_PASS tersimpan.');
else if (!baris.some(l => /^\s*ADMIN_PASS\s*=/.test(l))) console.log('⚠ 2. ADMIN_PASS datang dari pengaturan sistem/hosting (bukan .env): hapus di sana.');
else if (!ya) console.log('• 2. Akan menghapus baris ADMIN_PASS dari .env (hanya dipakai sekali untuk membuat admin pertama).');
else { baris = baris.filter(l => !/^\s*ADMIN_PASS\s*=/.test(l)); ubah = true; console.log('✔ 2. Baris ADMIN_PASS dihapus dari .env. (Login tetap memakai password yang tersimpan di database.)'); }
if (E.NODE_ENV === 'production') console.log('✔ 3. NODE_ENV sudah production.');
else if (!produksi) console.log('• 3. NODE_ENV belum production. Isi saat di server sungguhan: npm run perbaiki -- --ya --produksi');
else if (!ya) console.log('• 3. Akan mengisi NODE_ENV=production di .env.');
else { const i = baris.findIndex(l => /^\s*NODE_ENV\s*=/.test(l)); if (i >= 0) baris[i] = 'NODE_ENV=production'; else baris.push('NODE_ENV=production'); ubah = true; console.log('✔ 3. NODE_ENV=production diisi di .env.'); }
if (ubah) { fs.writeFileSync(ENV, baris.join(eol).replace(new RegExp('(' + eol + ')*$'), eol)); console.log('   .env disimpan. Restart server agar berlaku.'); }

console.log(`
Yang TIDAK bisa dikerjakan otomatis (butuh keputusan/akses Anda):
  - 2FA / akun kembar : npm run admin -- --daftar, lalu npm run 2fa -- <username>
  - HTTPS             : pasang domain + sertifikat, lalu BASE_URL=https://domainmu dan TRUST_PROXY=1 di .env
  - Salinan cadangan  : isi BACKUP_SALIN_KE=<folder drive lain / folder sinkron cloud> di .env
Jalankan lagi: npm run periksa
`);
