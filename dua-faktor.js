// Kelola verifikasi 2 langkah (2FA) admin dari terminal.
//   npm run 2fa -- <username>             aktifkan 2FA (menampilkan kunci untuk Google Authenticator / Authy)
//   npm run 2fa -- --matikan <username>   matikan 2FA untuk admin itu
//   npm run 2fa -- --status               lihat siapa yang sudah memakai 2FA
require('./env');
const Database = require('better-sqlite3'), fs = require('fs'), path = require('path');
const { migrasi } = require('./akun'), { init, rahasiaBaru } = require('./kripto');
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
const K = init(DATA, process.env);
const db = new Database(path.join(DATA, 'db.sqlite')); db.exec('pragma busy_timeout = 8000'); migrasi(db);
const [a, b] = process.argv.slice(2);
// cari akun: persis sama huruf dulu; bila tidak ada, boleh beda huruf asal hanya SATU yang cocok (hindari salah sasaran bila ada akun kembar)
const cari = nama => {
  const p = db.prepare('select id, username from admin where username = ?').get(nama); if (p) return p;
  const m = db.prepare('select id, username from admin where username = ? collate nocase').all(nama);
  if (m.length > 1) { console.log(`Ada beberapa akun mirip "${nama}": ${m.map(x => '"' + x.username + '"').join(', ')}. Tulis persis sama huruf besar/kecilnya.`); process.exit(1); }
  return m[0];
};
if (a === '--status') {
  db.prepare('select username, totp_secret from admin order by id').all().forEach(x => console.log(`- ${x.username}: 2FA ${x.totp_secret ? 'AKTIF' : 'belum aktif'}`));
} else if (a === '--matikan') {
  const u0 = b ? cari(b) : null, n = u0 ? db.prepare('update admin set totp_secret = null where id = ?').run(u0.id).changes : 0;
  console.log(n ? `2FA untuk "${b}" dimatikan.` : 'Pemakaian: npm run 2fa -- --matikan <username> (username tidak ditemukan?)');
} else if (a) {
  const u = cari(a);
  if (!u) { console.log(`Admin "${a}" tidak ditemukan. Lihat daftar: npm run admin -- --daftar`); process.exit(1); }
  const s = rahasiaBaru();
  db.prepare('update admin set totp_secret = ? where id = ?').run(K.encT(s), u.id);
  db.prepare('delete from sesi where admin_id = ?').run(u.id);
  console.log(`\n2FA diaktifkan untuk "${u.username}". Tambahkan ke aplikasi Authenticator (Google Authenticator / Authy / Microsoft Authenticator):`);
  console.log('  Pilih "Masukkan kunci setup" lalu isi:');
  console.log('  Nama  : DanaEmergency ' + u.username);
  console.log('  Kunci : ' + s.match(/.{1,4}/g).join(' ') + '   (berbasis waktu / TOTP, 6 digit)');
  console.log('  atau buka URI ini di aplikasi yang mendukung: otpauth://totp/DanaEmergency:' + encodeURIComponent(u.username) + '?secret=' + s + '&issuer=DanaEmergency');
  console.log('\nSimpan kunci di tempat aman sebagai cadangan. Mulai sekarang login butuh kode 6 digit. Semua sesi lama sudah dikeluarkan.\n');
} else console.log('Pemakaian: npm run 2fa -- <username> | --matikan <username> | --status');
