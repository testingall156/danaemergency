// Kelola akun admin dari terminal.
//   npm run admin -- <username> <password>     tambah admin baru / reset password
//   npm run admin -- --daftar                  lihat daftar admin
//   npm run admin -- --hapus <username>        hapus admin
require('./env');
const Database = require('better-sqlite3'), fs = require('fs'), path = require('path');
const { migrasi, simpanAdmin, validasi } = require('./akun');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
const db = new Database(path.join(DATA, 'db.sqlite'));
db.exec('pragma busy_timeout = 8000');
migrasi(db);

const [a, b] = process.argv.slice(2);
if (a === '--daftar') {
  const rows = db.prepare('select username, dibuat, totp_secret from admin order by id').all();
  console.log(rows.length ? rows.map(r => `- ${r.username} (dibuat ${r.dibuat}) · 2FA ${r.totp_secret ? 'AKTIF' : 'BELUM aktif'}`).join('\n') : 'Belum ada admin.');
} else if (a === '--hapus') {
  if (!b) { console.log('Pemakaian: npm run admin -- --hapus <username>'); process.exit(1); }
  // hanya menghapus akun yang PERSIS sama huruf besar/kecilnya ("admin" tidak ikut menghapus "Admin")
  const persis = db.prepare('select id from admin where username = ?').all(b);
  if (!persis.length) {
    const mirip = db.prepare('select username from admin where username = ? collate nocase').all(b);
    console.log(mirip.length ? `Tidak ada akun "${b}" persis. Yang mirip: ${mirip.map(x => '"' + x.username + '"').join(', ')}. Tulis persis sama huruf besar/kecilnya.` : `Admin "${b}" tidak ditemukan.`);
    process.exit(1);
  }
  const total = db.prepare('select count(*) n from admin').get().n;
  if (total <= persis.length) { console.log('Tidak bisa menghapus admin terakhir.'); process.exit(1); }
  for (const x of persis) { db.prepare('delete from sesi where admin_id = ?').run(x.id); db.prepare('delete from admin where id = ?').run(x.id); }
  console.log(`Admin "${b}" dihapus.`);
} else {
  const err = (!a || !b) ? 'Pemakaian: npm run admin -- <username> <password>' : validasi(a, b);
  if (err) { console.log(err); process.exit(1); }
  const ada = db.prepare('select 1 from admin where username = ? collate nocase').get(a);
  simpanAdmin(db, a, b);
  console.log(ada ? `Password admin "${a}" berhasil diganti.` : `Admin "${a}" berhasil ditambahkan.`);
}
