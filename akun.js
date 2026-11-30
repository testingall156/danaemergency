// Akun admin: tabel, hash password (scrypt), dan verifikasi.
const crypto = require('crypto');

exports.migrasi = db => {
  db.exec(`
  create table if not exists admin(
    id integer primary key autoincrement, username text unique not null, pass_hash text not null,
    dibuat text default (datetime('now','localtime')));
  create table if not exists sesi(
    token_hash text primary key, admin_id integer not null, kadaluarsa integer not null)`);
  const ada = (t, k) => db.prepare(`pragma table_info(${t})`).all().some(c => c.name === k);
  if (!ada('admin', 'totp_secret')) db.exec('alter table admin add column totp_secret text');   // 2FA (terenkripsi)
  if (!ada('sesi', 'terakhir')) db.exec('alter table sesi add column terakhir integer');       // untuk batas waktu tidak aktif
};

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
  pass = String(pass || '');
  if (pass.length < 12) return 'Password minimal 12 karakter. Lebih aman: frasa panjang, misalnya 4 kata acak.';
  const kelas = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(pass)).length;
  if (kelas < 3) return 'Password harus memuat minimal 3 dari 4 jenis: huruf kecil, huruf besar, angka, simbol.';
  if (user && pass.toLowerCase().includes(String(user).toLowerCase())) return 'Password tidak boleh memuat username.';
  if (/^(.)\1+$/.test(pass) || /(password|passw0rd|qwerty|123456|admin|danaemergency|ganti-password|rahasia)/i.test(pass)) return 'Password terlalu mudah ditebak (mengandung kata/urutan umum). Pakai yang acak.';
  return null;
};

module.exports = { ...exports, hashPass, cekPass, simpanAdmin, validasi };
