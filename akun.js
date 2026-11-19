// Akun admin: tabel, hash password (scrypt), dan verifikasi.
const crypto = require('crypto');

exports.migrasi = db => db.exec(`
  create table if not exists admin(
    id integer primary key autoincrement, username text unique not null, pass_hash text not null,
    dibuat text default (datetime('now','localtime')));
  create table if not exists sesi(
    token_hash text primary key, admin_id integer not null, kadaluarsa integer not null)`);

const hashPass = p => {
  const s = crypto.randomBytes(16);
  return 'scrypt$' + s.toString('hex') + '$' + crypto.scryptSync(p, s, 64).toString('hex');
};
const cekPass = (p, h) => {
  const [t, s, k] = String(h).split('$');
  if (t !== 'scrypt' || !s || !k) return false;
  const a = crypto.scryptSync(p, Buffer.from(s, 'hex'), 64), b = Buffer.from(k, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Tambah admin baru, atau reset password kalau username sudah ada (huruf besar/kecil diabaikan).
const simpanAdmin = (db, user, pass) => {
  const h = hashPass(pass);
  const ada = db.prepare('select id from admin where username = ? collate nocase').all(user);
  if (!ada.length) return db.prepare('insert into admin(username, pass_hash) values(?, ?)').run(user, h);
  for (const a of ada) {   // password berubah -> semua sesi login admin itu dicabut
    db.prepare('update admin set pass_hash = ? where id = ?').run(h, a.id);
    db.prepare('delete from sesi where admin_id = ?').run(a.id);
  }
};

const validasi = (user, pass) => {
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(user || '')) return 'Username 3-32 karakter: huruf, angka, titik, strip, atau garis bawah.';
  if (String(pass || '').length < 8) return 'Password minimal 8 karakter.';
  return null;
};

module.exports = { ...exports, hashPass, cekPass, simpanAdmin, validasi };
