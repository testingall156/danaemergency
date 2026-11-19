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
  const rows = db.prepare('select username, dibuat from admin order by id').all();
  console.log(rows.length ? rows.map(r => `- ${r.username} (dibuat ${r.dibuat})`).join('\n') : 'Belum ada admin.');
} else if (a === '--hapus') {
  if (!b) { console.log('Pemakaian: npm run admin -- --hapus <username>'); process.exit(1); }
  const total = db.prepare('select count(*) n from admin').get().n;
  if (total <= 1) { console.log('Tidak bisa menghapus admin terakhir.'); process.exit(1); }
  db.prepare('delete from sesi where admin_id in (select id from admin where username = ? collate nocase)').run(b);
  const n = db.prepare('delete from admin where username = ? collate nocase').run(b).changes;
  console.log(n ? `Admin "${b}" dihapus.` : `Admin "${b}" tidak ditemukan.`);
} else {
  const err = (!a || !b) ? 'Pemakaian: npm run admin -- <username> <password>' : validasi(a, b);
  if (err) { console.log(err); process.exit(1); }
  const ada = db.prepare('select 1 from admin where username = ? collate nocase').get(a);
  simpanAdmin(db, a, b);
  console.log(ada ? `Password admin "${a}" berhasil diganti.` : `Admin "${a}" berhasil ditambahkan.`);
}
