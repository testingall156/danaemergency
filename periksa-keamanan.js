// Pemeriksaan keamanan otomatis:  npm run periksa
// Menampilkan ✔ aman, ⚠ perlu perhatian, ✖ berbahaya, beserta cara memperbaikinya.
require('./env');
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3'), { migrasi } = require('./akun'), { init } = require('./kripto');
const E = process.env, DATA = E.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA, { recursive: true });
const K = init(DATA, E), db = new Database(path.join(DATA, 'db.sqlite')); migrasi(db);
let buruk = 0, peringatan = 0;
const ok = t => console.log('  ✔ ' + t), warn = (t, f) => { peringatan++; console.log('  ⚠ ' + t + '\n      → ' + f); }, bad = (t, f) => { buruk++; console.log('  ✖ ' + t + '\n      → ' + f); };
const ada = t => !!db.prepare("select 1 from sqlite_master where type='table' and name=?").get(t);
console.log('\nPemeriksaan keamanan DanaEmergency\n');

console.log('Enkripsi');
/^[0-9a-f]{64}$/i.test(E.DATA_KEY || '') ? ok('DATA_KEY ada di .env (kunci terpisah dari folder data)') :
  fs.existsSync(path.join(DATA, '.kunci-enkripsi')) ? warn('Kunci enkripsi masih di dalam folder data/ (satu tempat dengan database)', 'Salin isi data/.kunci-enkripsi ke .env sebagai DATA_KEY=..., cadangkan di tempat lain, lalu hapus file kuncinya dari data/.') : bad('Kunci enkripsi tidak ditemukan', 'Jalankan server sekali, atau isi DATA_KEY di .env.');
if (ada('pengajuan')) {
  const cols = ['nama', 'nik', 'wa', 'alamat_rumah', 'alamat_kerja'], teks = db.prepare('select ' + cols.join(',') + ' from pengajuan').all().filter(r => cols.some(c => r[c] && !String(r[c]).startsWith('enc1:'))).length;
  teks ? bad(`${teks} pengajuan masih berisi data tidak terenkripsi`, 'Jalankan server (npm start); migrasi enkripsi berjalan otomatis.') : ok('Semua data pengajuan terenkripsi di database');
  let plain = 0; for (const sub of ['uploads', 'pdf']) { const d = path.join(DATA, sub); if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) { try { if (!K.isEncF(fs.readFileSync(path.join(d, f)))) plain++; } catch (e) {} } }
  plain ? bad(`${plain} berkas foto/PDF belum terenkripsi`, 'Jalankan server (npm start) agar dienkripsi otomatis.') : ok('Semua foto KTP/selfie/tanda tangan dan PDF terenkripsi');
}
{ const ek = path.join(__dirname, 'ekspor-sql'); let terbuka = false;   // ekspor SQL yang dibuat dengan --terbuka berisi data pribadi tanpa enkripsi
  try { for (const f of fs.readdirSync(ek)) if (/\.sql$/.test(f) && fs.readFileSync(path.join(ek, f), 'utf8').slice(0, 800).includes('TANPA ENKRIPSI')) terbuka = true; } catch (e) {}
  if (terbuka) bad('Ada file ekspor SQL berisi data pribadi TANPA enkripsi (folder ekspor-sql)', 'Hapus folder ekspor-sql setelah selesai dicek (di Windows, kosongkan juga Recycle Bin).'); }
fs.existsSync(path.join(DATA, 'db.sqlite.cadangan-sebelum-enkripsi')) ? warn('Masih ada cadangan database TANPA enkripsi (db.sqlite.cadangan-sebelum-enkripsi)', 'Pastikan data tampil normal di /admin, lalu hapus file itu (di Windows, kosongkan juga Recycle Bin).') : ok('Tidak ada sisa cadangan database tanpa enkripsi');

console.log('\nAkun admin');
const admins = db.prepare('select username, totp_secret from admin').all();
admins.length ? ok(`${admins.length} akun admin`) : bad('Belum ada akun admin', 'npm run admin -- <username> <password>');
for (const a of admins) a.totp_secret ? ok(`2FA aktif untuk "${a.username}"`) : bad(`"${a.username}" belum memakai 2FA`, `npm run 2fa -- ${a.username}`);
{ const kembar = {}; admins.forEach(a => (kembar[a.username.toLowerCase()] = kembar[a.username.toLowerCase()] || []).push(a.username));
  for (const v of Object.values(kembar)) if (v.length > 1) bad(`Akun kembar yang hanya beda huruf besar/kecil: ${v.map(x => '"' + x + '"').join(', ')}`, `Pilih satu yang dipakai, hapus yang lain (persis sama hurufnya): npm run admin -- --hapus ${v[0]}   (cek dulu: npm run admin -- --daftar)`); }
if (E.ADMIN_PASS) warn('ADMIN_PASS masih tertulis di .env', 'Hanya dipakai sekali untuk membuat admin pertama. Hapus barisnya: npm run perbaiki -- --ya   (atau hapus manual dari .env).'); else ok('Tidak ada password admin tersimpan di .env');
if (admins.length === 1) warn('Hanya 1 akun admin', 'Buat akun cadangan (npm run admin -- <user> <password>) supaya tidak terkunci bila 2FA/HP bermasalah, dan agar log mencatat siapa melakukan apa.');

console.log('\nServer dan jaringan');
/^https:\/\//i.test(E.BASE_URL || '') ? ok('BASE_URL memakai HTTPS') : bad('BASE_URL bukan HTTPS', 'Pasang domain + sertifikat HTTPS (Caddy/Nginx + Let\'s Encrypt), lalu isi BASE_URL=https://domainmu di .env.');
E.NODE_ENV === 'production' ? ok('NODE_ENV=production') : warn('NODE_ENV belum production', 'Set NODE_ENV=production saat dijalankan di server (mematikan pembukaan browser otomatis dan mode pengembangan).');
if (/^https:\/\//i.test(E.BASE_URL || '') && !E.TRUST_PROXY) warn('TRUST_PROXY belum diisi', 'Jika di belakang Nginx/Caddy/Cloudflare, isi TRUST_PROXY=1 agar pembatas login membaca IP asli pengunjung (bukan IP proxy).');
E.GOOGLE_MAPS_API_KEY ? warn('Kunci Google Maps terlihat di browser (memang sifatnya)', 'Pastikan di Google Cloud kunci dibatasi HTTP referrer domainmu dan hanya 3 API yang dibutuhkan.') : ok('Google Maps tidak aktif (tidak ada kunci yang perlu diamankan)');

console.log('\nFile dan cadangan');
try { const g = fs.readFileSync(path.join(__dirname, '.gitignore'), 'utf8'); /^\.env$/m.test(g) && /^data\/?$/m.test(g) ? ok('.gitignore melindungi .env dan data/ dari ter-upload ke Git') : bad('.gitignore tidak memuat .env dan data/', 'Tambahkan baris ".env" dan "data/" ke .gitignore.'); } catch (e) { warn('.gitignore tidak ada', 'Jika memakai Git, buat .gitignore berisi .env dan data/.'); }
if (process.platform !== 'win32') { const m = fs.statSync(path.join(DATA, 'db.sqlite')).mode & 0o077; m ? warn('db.sqlite bisa dibaca user lain di server', 'chmod 600 data/db.sqlite && chmod 700 data'): ok('Izin file database ketat (hanya pemilik)'); }
const lib = require('./cadangan-lib'), cd = path.resolve(E.BACKUP_DIR || path.join(__dirname, 'cadangan'));
const terbaru = jenis => { if (!fs.existsSync(cd)) return null; const re = lib.polaJenis(jenis), f = fs.readdirSync(cd).filter(x => re.test(x)).map(x => ({ x, t: fs.statSync(path.join(cd, x)).mtimeMs })).sort((m, n) => n.t - m.t)[0]; return f || null; };
const BP = E.BACKUP_PASS || '';
if (E.BACKUP_OTOMATIS === '0') warn('Cadangan otomatis dimatikan (BACKUP_OTOMATIS=0)', 'Hapus baris itu agar server membuat cadangan tiap pengajuan baru dan tiap hari 00.00 WIB.');
else if (BP.length < 12) bad('Cadangan otomatis TIDAK aktif: BACKUP_PASS belum diisi / kurang dari 12 karakter', 'Isi BACKUP_PASS di .env (beda dari password admin), lalu restart server.');
else if (E.ADMIN_PASS && BP === E.ADMIN_PASS) bad('BACKUP_PASS sama dengan password admin', 'Pakai kata sandi cadangan yang berbeda.');
else if (BP === E.DATA_KEY) bad('BACKUP_PASS sama dengan DATA_KEY', 'Pakai kata sandi cadangan yang berbeda dari kunci enkripsi.');
else ok('Cadangan otomatis aktif (BACKUP_PASS terisi)');
const rel = path.relative(path.join(__dirname, 'public'), cd);
(rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) ? bad('Folder cadangan berada di dalam public/ (bisa diunduh siapa saja)', 'Pindahkan BACKUP_DIR ke luar folder public/.') : ok('Folder cadangan tidak dilayani ke internet');
const h = terbaru('harian'), pg = terbaru('pengajuan'), um = x => Math.floor((Date.now() - x.t) / 864e5);
if (!h) warn('Belum ada cadangan harian', 'Jalankan server (cadangan harian dibuat otomatis, dan tiap 00.00 WIB), atau npm run cadangan.');
else um(h) > 1 ? warn(`Cadangan harian terbaru berumur ${um(h)} hari`, 'Pastikan server menyala terus; cadangan harian dibuat otomatis pukul 00.00 WIB.') : ok(`Cadangan harian terbaru berumur ${um(h)} hari`);
pg ? ok(`Cadangan per-pengajuan terbaru berumur ${um(pg)} hari`) : warn('Belum ada cadangan per-pengajuan', 'Akan dibuat otomatis begitu ada pengajuan baru.');
E.BACKUP_SALIN_KE ? ok('Salinan kedua cadangan diaktifkan (BACKUP_SALIN_KE)') : warn('Cadangan hanya ada di server ini', 'Isi BACKUP_SALIN_KE (drive eksternal / folder sinkron cloud), atau salin file .debk ke tempat lain secara rutin. Cadangan di server yang sama tidak menolong bila server rusak/dicuri.');

console.log('\nLog keamanan');
if (ada('audit') && db.prepare('pragma table_info(audit)').all().some(c => c.name === 'hash')) {
  const r = K.cekRantai(db.prepare('select id, waktu, admin, aksi, rincian, ip, hash from audit where hash is not null order by id asc').all());
  r.utuh ? ok(`Log audit utuh (${r.total} baris berantai terverifikasi)`) : bad(`Log audit TERINDIKASI DIUBAH mulai baris #${r.rusakId}`, 'Anggap ada penyusup: ganti semua password admin, putar DATA_KEY, periksa server.');
  const g = db.prepare("select count(*) n from audit where aksi = 'login_gagal' and waktu > datetime('now','+7 hours','-1 day')").get().n;
  g >= 10 ? warn(`${g} login gagal dalam 24 jam terakhir`, 'Kemungkinan ada yang menebak password. Pastikan 2FA aktif dan lihat menu Log keamanan di /admin.') : ok(`${g} login gagal dalam 24 jam terakhir`);
} else ok('Log audit akan mulai berantai setelah server dijalankan');
console.log(`\nHasil: ${buruk} berbahaya, ${peringatan} perlu perhatian.\n`);
process.exit(buruk ? 1 : 0);
