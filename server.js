require('./env');

const express = require('express'), Database = require('better-sqlite3');
const { exec } = require('child_process');

const { buatXlsx } = require('./xlsx-mini');
const captcha = require('./captcha');
const { migrasi, hashPass, cekPass, simpanAdmin, validasi } = require('./akun');
const PDFDocument = require('pdfkit');
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const E = process.env, DATA = E.DATA_DIR || path.join(__dirname, 'data');
const BASE = (E.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
for (const d of ['uploads', 'pdf']) fs.mkdirSync(path.join(DATA, d), { recursive: true });
const K = require('./kripto').init(DATA, E), { totpCek } = require('./kripto');   // enkripsi data + 2FA
if (BASE.startsWith('http://') && !/localhost|127\.0\.0\.1|192\.168\./.test(BASE) && E.NODE_ENV === 'production') console.warn('!! BASE_URL memakai http:// pada server produksi. Pakai https:// agar login dan data tidak bisa disadap.');

process.on('uncaughtException', e => {
  if (e && (e.code === 'SQLITE_BUSY' || /locked/i.test(e.message || ''))) {
    console.error('\n!! Database terkunci: file data/db.sqlite sedang dipakai program lain.');
    console.error('!! 1) Tutup terminal lain yang menjalankan "npm start" (atau di Windows: taskkill /F /IM node.exe)');
    console.error('!! 2) Tutup DB Browser for SQLite / ekstensi SQLite VS Code / program lain yang membuka file itu');
    console.error('!! 3) Pindahkan folder dari Downloads/OneDrive/Google Drive ke folder biasa, misal C:\\danaemergency\n');
  } else console.error(e);
  process.exit(1);
});
const db = new Database(path.join(DATA, 'db.sqlite'));
try { fs.chmodSync(path.join(DATA, 'db.sqlite'), 0o600); fs.chmodSync(DATA, 0o700); } catch (e) {}   // hanya pemilik akun server yang boleh membaca folder data
let versiData = 0;   // naik setiap ada perubahan data (pengajuan baru / aksi admin). Dipakai auto-refresh panel admin lewat /api/admin/versi
db.exec('pragma busy_timeout = 8000');   // tunggu sampai 8 detik kalau database sedang dipakai, jangan langsung error
db.exec(`create table if not exists pengajuan(
 id integer primary key autoincrement, kode text, nama text, nik text, email text, wa text,
 kontak1_nama text, kontak1_telp text, kontak2_nama text, kontak2_telp text,
 alamat_rumah text, gmaps_rumah text, alamat_kerja text, gmaps_kerja text,
 jumlah integer, tenor integer, foto_ktp text, foto_selfie text, tanda_tangan text,
 pdf text, pdf_token text, status text default 'menunggu',
 wa_terkirim integer default 0, email_terkirim integer default 0,
 dibuat text default (datetime('now','localtime')))`);
// database lama yang kolomnya kurang dilengkapi otomatis (data tidak disentuh)
{
  const ada = new Set(db.prepare('pragma table_info(pengajuan)').all().map(c => c.name));
  const kol = { kode: 'text', nama: 'text', nik: 'text', email: 'text', wa: 'text', kontak1_nama: 'text', kontak1_telp: 'text', kontak2_nama: 'text', kontak2_telp: 'text',
    alamat_rumah: 'text', gmaps_rumah: 'text', alamat_kerja: 'text', gmaps_kerja: 'text', jumlah: 'integer', tenor: 'integer', tenor_satuan: 'text', tenor_jumlah: 'integer', foto_ktp: 'text', foto_selfie: 'text',
    tanda_tangan: 'text', pdf: 'text', pdf_token: 'text', wa_info: 'text', email_info: 'text', disetujui_pada: 'text', jatuh_tempo: 'text', status: "text default 'menunggu'", wa_terkirim: 'integer default 0', email_terkirim: 'integer default 0', dibuat: 'text',
    dicairkan_pada: 'text', lunas_pada: 'text', catatan_admin: 'text', bunga_persen: 'real', sisa_manual: 'integer', sisa_manual_basis: 'integer', meterai_file: 'text', meterai_serial: 'text', meterai_hash: 'text', meterai_pada: 'text', meterai_oleh: 'text', surat_teks: 'text' };
  for (const [k, tipe] of Object.entries(kol)) if (!ada.has(k)) db.exec(`alter table pengajuan add column ${k} ${tipe}`);
  db.exec("update pengajuan set status = 'menunggu' where status is null or status = ''");
}
migrasi(db);
db.exec('create table if not exists pengingat(id integer primary key autoincrement, pengajuan_id integer, jenis text, dikirim text, info text, unique(pengajuan_id, jenis))');
db.exec('create table if not exists pembayaran(id integer primary key autoincrement, pengajuan_id integer, jumlah integer, waktu text, admin text)');
db.exec('create table if not exists audit(id integer primary key autoincrement, waktu text, admin text, aksi text, rincian text, ip text)');
if (!db.prepare('pragma table_info(audit)').all().some(c => c.name === 'hash')) db.exec('alter table audit add column hash text');
// ---- data pribadi dienkripsi AES-256-GCM di database; dek() membukanya hanya saat dipakai
const SENS = ['nama', 'nik', 'wa', 'email', 'kontak1_nama', 'kontak1_telp', 'kontak2_nama', 'kontak2_telp', 'alamat_rumah', 'gmaps_rumah', 'alamat_kerja', 'gmaps_kerja', 'surat_teks'];   // surat_teks memuat nama/NIK/HP: ikut dienkripsi
const dek = p => { if (!p) return p; const o = { ...p }; for (const k of SENS) if (o[k] != null) o[k] = K.decT(o[k]); return o; };
(function enkripsiData() {
  const contoh = db.prepare("select nik from pengajuan where nik like 'enc1:%' limit 1").get();
  if (contoh) try { K.decT(contoh.nik); } catch (e) { console.error('\n!! DATA_KEY tidak cocok dengan data yang tersimpan. Server dihentikan supaya data tidak rusak.\n!! Pasang kembali kunci yang benar (DATA_KEY di .env atau data/.kunci-enkripsi).\n'); process.exit(1); }
  const rows = db.prepare('select * from pengajuan').all().filter(p => SENS.some(k => p[k] != null && p[k] !== '' && !String(p[k]).startsWith('enc1:')));
  const berkas = [];
  for (const sub of ['uploads', 'pdf']) for (const f of fs.readdirSync(path.join(DATA, sub))) { if (f.endsWith('.tmp')) continue; const fp = path.join(DATA, sub, f); try { if (!K.isEncF(fs.readFileSync(fp))) berkas.push(fp); } catch (e) {} }
  if (!rows.length && !berkas.length) return;
  const cad = path.join(DATA, 'db.sqlite.cadangan-sebelum-enkripsi');
  if (rows.length && !fs.existsSync(cad)) { try { db.exec(`vacuum into '${cad.replace(/'/g, "''")}'`); } catch (e) { fs.copyFileSync(path.join(DATA, 'db.sqlite'), cad); } console.warn('!! Cadangan database SEBELUM enkripsi: ' + cad + '\n!! Setelah memastikan semua data tampil normal di /admin, HAPUS file itu (isinya masih data asli yang belum terenkripsi).'); }
  for (const p of rows) { const set = [], val = []; for (const k of SENS) { const v = p[k]; if (v != null && v !== '' && !String(v).startsWith('enc1:')) { set.push(k + ' = ?'); val.push(K.encT(String(v))); } } db.prepare(`update pengajuan set ${set.join(', ')} where id = ?`).run(...val, p.id); }
  let gagalEnk = 0; berkas.forEach(fp => { try { K.sandiFile(fp); } catch (e) { gagalEnk++; console.warn('!! Belum bisa mengenkripsi ' + path.basename(fp) + ' (' + (e.code || e.message) + '). Tutup program yang membuka folder data/ (antivirus, OneDrive, Explorer) lalu restart server.'); } });
  console.log(`Enkripsi: ${rows.length} pengajuan dan ${berkas.length} berkas (foto/PDF) kini terenkripsi AES-256-GCM.`);
})();
const catat = (q, aksi, rincian, admin) => {   // log berantai (HMAC): ketahuan bila ada baris yang diubah atau dihapus
  try {
    const r = { waktu: sekarangWIB(), admin: admin || (q.admin && q.admin.username) || '-', aksi, rincian: String(rincian || '').slice(0, 400), ip: q.ip || '' };
    const prev = (db.prepare('select hash from audit where hash is not null order by id desc limit 1').get() || {}).hash || '';
    db.prepare('insert into audit(waktu, admin, aksi, rincian, ip, hash) values(?,?,?,?,?,?)').run(r.waktu, r.admin, r.aksi, r.rincian, r.ip, K.hmac(K.gabungLog(prev, r)));
  } catch (e) {}
};
if (!db.prepare('select 1 from admin').get()) {
  const u = E.ADMIN_USER || 'admin', p = E.ADMIN_PASS || '', err = validasi(u, p);
  if (err || p === 'ganti-password-kuat') {
    console.warn('\n!! Belum ada akun admin. Isi ADMIN_USER dan ADMIN_PASS (min. 8 karakter, jangan password contoh) di file .env,');
    console.warn('!! atau buat dengan: npm run admin -- <username> <password>\n');
  } else { simpanAdmin(db, u, p); console.log('Akun admin pertama dibuat: ' + u); }
}

console.log('Database : ' + path.join(DATA, 'db.sqlite'));
console.log('Isi      : ' + db.prepare('select count(*) n from pengajuan').get().n + ' pengajuan, ' + db.prepare('select count(*) n from admin').get().n + ' akun admin');

const app = express();
app.disable('x-powered-by');
if (E.TRUST_PROXY) app.set('trust proxy', 1);

// ---- header keamanan untuk semua halaman
const CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline' https://unpkg.com https://maps.googleapis.com https://maps.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com", "font-src https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://unpkg.com https://*.googleapis.com https://*.gstatic.com https://*.googleusercontent.com https://*.ggpht.com",
  "connect-src 'self' https://nominatim.openstreetmap.org https://photon.komoot.io https://maps.googleapis.com https://places.googleapis.com",
  "worker-src 'self' blob:", "child-src blob:",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
app.use((q, r, n) => {
  r.set({ 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin' });
  if (BASE.startsWith('https')) r.set('Strict-Transport-Security', 'max-age=15552000');
  n();
});
// ---- anti CSRF: permintaan yang mengubah data hanya diterima dari halaman situs ini sendiri
const HOSTS_OK = new Set([new URL(BASE).host]);
app.use((q, r, n) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(q.method)) return n();
  const o = q.headers.origin, sf = q.headers['sec-fetch-site'];
  if (o) { let h; try { h = new URL(o).host; } catch (e) {} if (h !== q.headers.host && !HOSTS_OK.has(h)) return r.status(403).json({ error: 'Permintaan ditolak (asal tidak dikenal).' }); }
  else if (sf && !['same-origin', 'none'].includes(sf)) return r.status(403).json({ error: 'Permintaan ditolak (asal tidak dikenal).' });
  n();
});
// ---- pembatas permintaan per IP (anti spam / anti tebak captcha)
function batas(maks, ms) {
  const m = new Map(); setInterval(() => { const t = Date.now(); for (const [k, x] of m) if (t > x.t0 + ms) m.delete(k); }, ms).unref();
  return (q, r, n) => {
    const t = Date.now(); let x = m.get(q.ip); if (!x || t > x.t0 + ms) { x = { n: 0, t0: t }; m.set(q.ip, x); }
    if (++x.n > maks) { r.set('Retry-After', Math.ceil((x.t0 + ms - t) / 1000)); return r.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi beberapa menit lagi.' }); }
    n();
  };
}
const MAKS_SUKSES_JAM = +E.MAKS_PENGAJUAN_PER_JAM || 10, sukses = new Map();   // pengajuan berhasil per IP per jam
const sudahBanyak = ip => (sukses.get(ip) || []).filter(t => Date.now() - t < 3600e3).length >= MAKS_SUKSES_JAM;
const catatSukses = ip => sukses.set(ip, [...(sukses.get(ip) || []).filter(t => Date.now() - t < 3600e3), Date.now()]);
app.use(express.json({ limit: '25mb' }));
app.use((q, r, n) => {   // setiap POST sukses ke /api/ajukan atau /api/admin/* menaikkan versi data
  if (q.method === 'POST' && (q.path === '/api/ajukan' || q.path.startsWith('/api/admin/'))) r.on('finish', () => { if (r.statusCode < 400) versiData++; });
  n();
});
app.use((e, q, r, n) => e ? r.status(400).json({ error: 'Permintaan tidak valid.' }) : n());   // JSON rusak/terlalu besar: jawab ringkas, tanpa detail internal
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const saveImg = d => {   // validasi isi sebenarnya (bukan hanya tulisan di awal), batasi ukuran, simpan TERENKRIPSI
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+\/]+={0,2})$/.exec(d || '');
  if (!m) throw new Error('Foto tidak valid');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 200 || buf.length > 8 * 1024 * 1024) throw new Error('Foto tidak valid');
  const sah = m[1] === 'png' ? buf.subarray(0, 8).equals(PNG) : (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff);
  if (!sah) throw new Error('Foto tidak valid');
  const n = crypto.randomBytes(12).toString('hex') + (m[1] === 'png' ? '.png' : '.jpg');
  K.tulisFile(path.join(DATA, 'uploads', n), buf); return n;
};

const fmtWA = n => { n = String(n).replace(/\D/g, ''); return n.startsWith('0') ? '62' + n.slice(1) : n.startsWith('62') ? n : '62' + n; };
const rp = n => 'Rp ' + Number(n).toLocaleString('id-ID');
// waktu selalu dicatat dalam WIB (Asia/Jakarta), apa pun zona waktu server/hosting
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BLN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const sekarangWIB = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
const tglTeks = sql => {
  const [d, h = '00:00'] = String(sql || sekarangWIB()).split(' '), [y, m, t] = d.split('-').map(Number);
  return `${HARI[new Date(Date.UTC(y, m - 1, t)).getUTCDay()]}, ${t} ${BLN[m - 1]} ${y} pukul ${h.slice(0, 5).replace(':', '.')} WIB`;
};
const ut = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
const tambahHari = (tgl, n) => new Date(ut(tgl) + n * 864e5).toISOString().slice(0, 10);
// Tenor: harian / mingguan / bulanan. Kolom `tenor` = setara hari (bulan dihitung 30 hari); jatuh tempo bulanan memakai kalender (mis. 31 Jan + 1 bulan = 28/29 Feb).
// Pengajuan lama (tenor_satuan kosong) dianggap harian.
const tambahBulan = (tgl, n) => { const [y, m, d] = tgl.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1)), akhir = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, akhir)); return t.toISOString().slice(0, 10); };
const tambahTenor = (tgl, p) => p.tenor_satuan === 'bulan' ? tambahBulan(tgl, p.tenor_jumlah) : p.tenor_satuan === 'minggu' ? tambahHari(tgl, 7 * p.tenor_jumlah) : tambahHari(tgl, p.tenor);
const teksTenor = p => p.tenor_satuan === 'bulan' ? `${p.tenor_jumlah} bulan` : p.tenor_satuan === 'minggu' ? `${p.tenor_jumlah} minggu` : `${p.tenor} hari`;
const selisih = (a, b) => Math.round((ut(b) - ut(a)) / 864e5);   // jumlah hari dari a ke b
// ---------- aturan pinjaman: bunga HANYA ditentukan Admin per pengajuan (10/20/25/30%); denda di .env: DENDA_RUPIAH_PER_HARI (default 15000), DENDA_MAKS_PERSEN, opsional DENDA_BERLAKU_MULAI ----------
const BUNGA_OPSI = [10, 20, 25, 30];
const ang = (v, d) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : d; };
// denda = nominal TETAP per hari telat (default Rp 15.000). Batas total denda = % dari pokok (DENDA_MAKS_PERSEN; 0 = tanpa batas).
const DENDA = ang(E.DENDA_RUPIAH_PER_HARI, 15000), DENDA_MAKS = ang(E.DENDA_MAKS_PERSEN, 100);
// Opsional: bila DENDA_BERLAKU_MULAI=YYYY-MM-DD diisi, pengajuan yang dibuat SEBELUM tanggal itu tetap memakai denda lama (% pokok per hari) sesuai surat yang dulu ditandatangani.
const DENDA_LAMA = ang(E.DENDA_PERSEN_PER_HARI, 0.5), DENDA_MULAI = /^\d{4}-\d{2}-\d{2}$/.test(String(E.DENDA_BERLAKU_MULAI || '').trim()) ? String(E.DENDA_BERLAKU_MULAI).trim() : '';
const koma = n => String(n).replace('.', ',');   // 0.5 -> "0,5"
const PERINGATAN_SIMULASI = () => `⚠️ SIMULASI PINJAMAN HANYA PERKIRAAN. TOTAL JIKA TELAT BAYAR akan dikenakan denda ${rp(DENDA)} per hari keterlambatan${DENDA_MAKS > 0 ? ` (maksimal ${koma(DENDA_MAKS)}% dari pokok pinjaman)` : ''}. Mohon jangan meremehkan pinjaman ini, kembalikan tepat waktu.`.toUpperCase();
const STATUS = {
  menunggu: { label: 'Menunggu pemeriksaan', ikon: '⏳' }, diverifikasi: { label: 'Sedang diverifikasi', ikon: '🔍' },
  perbaikan: { label: 'Membutuhkan perbaikan data', ikon: '✏️' }, disetujui: { label: 'Disetujui', ikon: '✅' },
  ditolak: { label: 'Ditolak', ikon: '❌' }, menunggu_pencairan: { label: 'Menunggu pencairan', ikon: '🏦' },
  dicairkan: { label: 'Dana telah dicairkan', ikon: '💸' }, masa_pembayaran: { label: 'Dalam masa pembayaran', ikon: '🧾' },
  lunas: { label: 'Lunas', ikon: '🎉' }
};
const BERTEMPO = ['disetujui', 'menunggu_pencairan', 'dicairkan', 'masa_pembayaran', 'lunas'];   // sudah punya tanggal jatuh tempo
const BERJALAN = ['dicairkan', 'masa_pembayaran'];   // dana sudah di tangan peminjam: bisa kena denda
const AKTIFTEMPO = ['disetujui', 'menunggu_pencairan', 'dicairkan', 'masa_pembayaran'];   // punya jatuh tempo dan belum lunas: dapat pengingat H-1 dan H
function hitung(p, hari = sekarangWIB().slice(0, 10)) {
  const pokok = Number(p.jumlah) || 0, bungaPersen = p.bunga_persen == null || p.bunga_persen === '' ? null : Number(p.bunga_persen);
  const bunga = Math.round(pokok * (bungaPersen || 0) / 100), total = pokok + bunga;
  const akhir = p.status === 'lunas' && p.lunas_pada ? String(p.lunas_pada).slice(0, 10) : hari;
  const telat = p.jatuh_tempo && (BERJALAN.includes(p.status) || p.status === 'lunas') ? Math.max(0, selisih(p.jatuh_tempo, akhir)) : 0;
  const lama = !!DENDA_MULAI && String(p.dibuat || '').slice(0, 10) < DENDA_MULAI;   // pengajuan lama: denda % pokok per hari
  const dendaMentah = lama ? Math.round(pokok * DENDA_LAMA / 100 * telat) : Math.round(DENDA * telat);
  const denda = DENDA_MAKS > 0 ? Math.min(dendaMentah, Math.round(pokok * DENDA_MAKS / 100)) : dendaMentah;
  const dibayar = p.id ? db.prepare('select coalesce(sum(jumlah), 0) n from pembayaran where pengajuan_id = ?').get(p.id).n : 0;
  const tagihan = total + denda;
  // sisa otomatis = tagihan (pokok + bunga + denda) - total dibayar. Bila admin menetapkan sisa manual, pembayaran sesudah penetapan mengurangi angka itu (denda tidak bertambah lagi).
  const manual = p.sisa_manual != null && p.sisa_manual !== '';
  let sisa = p.status === 'lunas' ? 0 : Math.max(0, tagihan - dibayar);
  if (manual && p.status !== 'lunas') sisa = Math.max(0, Number(p.sisa_manual) - Math.max(0, dibayar - (Number(p.sisa_manual_basis) || 0)));
  const sisaOtomatis = p.status === 'lunas' ? 0 : Math.max(0, tagihan - dibayar);
  return { pokok, bungaPersen, bunga, total, telat, denda, tagihan, dibayar, sisa, sisaOtomatis, manual, sisaManual: manual ? Number(p.sisa_manual) : null };
}
const tglHari = tgl => { const [y, m, t] = String(tgl).slice(0, 10).split('-').map(Number); return `${HARI[new Date(Date.UTC(y, m - 1, t)).getUTCDay()]}, ${t} ${BLN[m - 1]} ${y}`; };
const tgl = () => new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

// Menggambar surat; k = skala ukuran huruf/jarak. Dokumen ditahan di memori (bufferPages) supaya jumlah halaman bisa dicek sebelum disimpan.
function gambarPDF(p, k) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 38, bottom: 34, left: 46, right: 46 }, bufferPages: true, info: { Title: 'Surat Perjanjian Utang Piutang ' + p.kode } });
  const L = 46, W = 503, B = 9.8 * k, dok = p.dok, gap = n => { doc.y += n * k; };
  doc.font('Helvetica-Bold').fontSize(13.5 * k).text('SURAT PERJANJIAN UTANG PIUTANG', L, 38, { width: W, align: 'center' });
  doc.font('Helvetica').fontSize(9 * k).text('No. ' + p.kode, L, doc.y + 1, { width: W, align: 'center' });
  gap(3); doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(0.8).stroke(); gap(6);
  doc.fontSize(B).text(dok.pembuka, L, doc.y, { width: W, align: 'justify' }); gap(5);
  // identitas para pihak: "Label : isi" dua kolom
  const baris = (label, nilai) => {
    const v = ': ' + nilai, h = Math.max(doc.heightOfString(label, { width: 88 }), doc.heightOfString(v, { width: 399 })), y0 = doc.y;
    doc.text(label, 62, y0, { width: 88 }); doc.text(v, 150, y0, { width: 399 }); doc.y = y0 + h + 1.5 * k;
  };
  const pihak = (no, rows, sebutan) => {
    const y0 = doc.y; doc.text(no + '.', L, y0, { width: 16 }); doc.y = y0;
    rows.forEach(([l, v]) => baris(l, v));
    doc.text('Untuk selanjutnya disebut ', 62, doc.y, { continued: true, width: 487 }).font('Helvetica-Bold').text(sebutan, { continued: false }).font('Helvetica'); gap(5);
  };
  pihak(1, dok.pihak1, 'Pihak Pertama'); pihak(2, dok.pihak2, 'Pihak Kedua');
  doc.text(dok.sambungan, L, doc.y, { width: W, align: 'justify' }); gap(4);
  // ketentuan bernomor 1., 2., ...
  dok.klausul.forEach((t, n) => { const y0 = doc.y; doc.text(`${n + 1}.`, L + 4, y0, { width: 18 }); doc.text(t, L + 24, y0, { width: W - 24, align: 'justify' }); gap(2.5); });
  gap(2); doc.text(dok.penutup, L, doc.y, { width: W, align: 'justify' }); gap(8);
  // tanda tangan: Pihak Pertama (peminjam) kiri, Pihak Kedua (pemberi pinjaman) kanan
  const y = doc.y;
  doc.font('Helvetica-Bold').text('Pihak Pertama', 80, y).text('Pihak Kedua', 380, y).font('Helvetica').fontSize(8.2 * k).text('(Peminjam)', 80, y + 12 * k).text('(Pemberi pinjaman)', 380, y + 12 * k);
  try { doc.image(Buffer.from(p.sig.split(',')[1], 'base64'), 72, y + 24 * k, { fit: [130, 46 * k] }); } catch (e) {}
  const yn = y + 74 * k; doc.fontSize(B);
  doc.text(p.nama, 80, yn, { width: 230 }).text(E.OWNER_NAME || '', 380, yn, { width: 165 });
  const tn = Math.max(doc.heightOfString(p.nama, { width: 230 }), doc.heightOfString(E.OWNER_NAME || ' ', { width: 165 }));
  doc.fontSize(7.6 * k).fillColor('#555').text('Waktu pengajuan (dicatat sistem): ' + tglTeks(p.dibuat), L, yn + tn + 7 * k, { width: W, align: 'center' });
  return doc;
}
function buatPDF(p) {
  return new Promise((ok, fail) => {
    const file = path.join(DATA, 'pdf', p.pdf_token + '.pdf');
    try {
      // surat dipadatkan ke SATU halaman: coba ukuran normal dulu, kecilkan bertahap bila isi (alamat/nama) panjang; paling kecil tetap boleh lebih dari satu halaman
      let doc; for (const k of [1, .95, .9, .85, .8, .75, .7]) { doc = gambarPDF(p, k); if (doc.bufferedPageRange().count === 1) break; }
      const potongan = [];   // PDF dibuat di memori lalu langsung ditulis TERENKRIPSI: tidak pernah ada PDF polos di disk
      doc.on('data', c => potongan.push(c)); doc.on('error', fail);
      doc.on('end', () => { try { K.tulisFile(file, Buffer.concat(potongan)); ok(file); } catch (e) { fail(e); } });
      doc.end();
    } catch (e) { fail(e); }
  });
}

// ---------- pengiriman surat via WhatsApp (Fonnte) ----------
const FONNTE_URL = E.FONNTE_URL || 'https://api.fonnte.com/send';
const urlPublik = /^https:\/\/(?!localhost|127\.|192\.168\.|10\.)/i.test(BASE);   // link PDF hanya berguna kalau alamatnya publik

async function kirimWA({ target, pesan, file, link }) {
  if (!E.FONNTE_TOKEN) return { ok: false, info: 'FONNTE_TOKEN belum diisi di .env' };
  const teks = pesan + (link && urlPublik ? '\nUnduh surat PDF: ' + link : '');
  const panggil = async fd => {
    const r = await fetch(FONNTE_URL, { method: 'POST', headers: { Authorization: E.FONNTE_TOKEN }, body: fd });
    const j = await r.json().catch(() => ({}));
    return { ok: j.status === true, reason: String(j.reason || (j.detail ? JSON.stringify(j.detail) : '') || ('HTTP ' + r.status)) };
  };
  const arti = rs => /token/i.test(rs) ? 'Token Fonnte salah/kedaluwarsa (cek FONNTE_TOKEN)'
    : /disconnect/i.test(rs) ? 'Perangkat WhatsApp belum tersambung di dashboard Fonnte (scan QR dulu)'
    : /target|number|invalid/i.test(rs) ? 'Nomor WhatsApp tujuan tidak valid: ' + rs : rs;
  try {
    let alasanFile = '';
    // Cara 1 (sama seperti contoh API Fonnte): kirim PDF lewat parameter url + filename. Butuh BASE_URL publik https agar Fonnte bisa mengunduh PDF-nya.
    if (file && link && urlPublik) {
      const fu = new FormData();
      fu.append('target', target); fu.append('message', pesan); fu.append('url', link); fu.append('filename', file.nama);
      const u = await panggil(fu);
      if (u.ok) return { ok: true, info: 'Terkirim ke Fonnte beserta lampiran PDF (metode url). Jika PDF tidak muncul di HP penerima, paket Fonnte belum mendukung media.' };
      if (/token|disconnect/i.test(u.reason)) return { ok: false, info: arti(u.reason) };
      console.error('WA lampiran via url gagal, mencoba unggah file:', u.reason);
    }
    // Cara 2: unggah file langsung (dipakai bila BASE_URL belum publik atau cara 1 ditolak)
    if (file) {
      const fd = new FormData();
      fd.append('target', target); fd.append('message', teks); fd.append('filename', file.nama);
      fd.append('file', new Blob([file.buf], { type: 'application/pdf' }), file.nama);
      const a = await panggil(fd);
      if (a.ok) return { ok: true, info: 'Terkirim ke Fonnte beserta lampiran PDF' + (link && urlPublik ? ' dan link unduh' : '') + '. Jika PDF tidak muncul di HP penerima, paket Fonnte belum mendukung media.' };
      if (/token|disconnect/i.test(a.reason)) return { ok: false, info: arti(a.reason) };
      console.error('WA lampiran gagal:', a.reason); alasanFile = a.reason;
    }
    const fd2 = new FormData();
    fd2.append('target', target); fd2.append('message', teks);
    const b = await panggil(fd2);
    if (b.ok) return { ok: true, info: file ? 'Terkirim sebagai teks saja, lampiran ditolak Fonnte (' + alasanFile + ')' + (link && urlPublik ? '; link unduh PDF disertakan.' : '. Lampiran PDF butuh paket Fonnte yang mendukung media.') : 'Terkirim' };
    console.error('WA gagal:', b.reason);
    return { ok: false, info: arti(b.reason) };
  } catch (e) {
    console.error('WA error:', e.message);
    return { ok: false, info: 'Tidak bisa terhubung ke Fonnte (cek internet): ' + e.message };
  }
}

// ---------- tujuan pembayaran (bisa diganti lewat .env: PEMBAYARAN_BANK, PEMBAYARAN_REKENING, PEMBAYARAN_ATAS_NAMA) ----------
const BAYAR_BANK = (E.PEMBAYARAN_BANK || 'BCA').trim(), BAYAR_REK = (E.PEMBAYARAN_REKENING || '7125323146').trim(), BAYAR_NAMA = (E.PEMBAYARAN_ATAS_NAMA || 'Robecca Ester Mariana').trim();
const INFO_BAYAR = () => `💳 Lakukan pembayaran langsung ke bank ${BAYAR_BANK} ${BAYAR_REK} a/n ${BAYAR_NAMA}.`;
// ringkasan tagihan yang dihitung otomatis saat pesan dikirim (denda, sudah dibayar, sisa)
function blokTagihan(h) {
  const b = ['📊 STATUS TAGIHAN SAAT PESAN INI DIKIRIM'];
  const capDenda = DENDA_MAKS > 0 ? Math.round(h.pokok * DENDA_MAKS / 100) : 0;
  b.push(h.telat > 0 ? `⏳ Terlambat: ${h.telat} hari` : '⏳ Belum terlambat');
  b.push(`💸 Denda keterlambatan: ${rp(h.denda)}${h.telat > 0 && capDenda > 0 && h.denda >= capDenda ? ' (sudah mencapai batas maksimal denda)' : ''}`);
  if (!h.manual) b.push(`🧾 Total tagihan (pokok + bunga + denda): ${rp(h.tagihan)}`);
  if (h.dibayar > 0) b.push(`✅ Sudah dibayar: ${rp(h.dibayar)}`);
  b.push(`📌 SISA TAGIHAN: ${rp(h.sisa)}${h.manual ? ' (telah disesuaikan admin)' : ''}`);
  return b;
}
// ---------- notifikasi WhatsApp: HANYA (1) pengajuan disetujui, (2) H-1 jatuh tempo, (3) hari H jatuh tempo ----------
function pesanWA(p) {   // pesan persetujuan + simulasi pinjaman
  const h = hitung(p);
  const b = [`Kabar baik, ${p.nama}! Pengajuan DanaEmergency kamu (${p.kode}) sudah DISETUJUI. ✅`, '',
    `📅 Diajukan: ${tglTeks(p.dibuat)}`];
  if (p.disetujui_pada) b.push(`✅ Disetujui: ${tglTeks(p.disetujui_pada)}`);
  b.push('', '🧮 SIMULASI PINJAMAN', `💰 Pinjaman (pokok): ${rp(h.pokok)}`, `📆 Tenor: ${teksTenor(p)}`,
    `📈 Bunga ${h.bungaPersen}%: ${rp(h.bunga)}`, `💵 Total yang harus dikembalikan: ${rp(h.total)}`);
  if (p.jatuh_tempo) b.push(`🗓️ Jatuh tempo: ${tglHari(p.jatuh_tempo)}`);
  b.push('', ...blokTagihan(h));
  b.push('', PERINGATAN_SIMULASI());
  if (DENDA > 0) b.push(`Contoh: tiap hari telat = tambahan ${rp(DENDA)}.`.toUpperCase());
  b.push('', INFO_BAYAR());
  b.push('', 'Admin akan menghubungimu untuk langkah pencairan. Surat perjanjian terlampir.', '', '⏰ Kami akan mengingatkan lewat WhatsApp pada H-1 dan pada hari jatuh tempo.');
  return b.join('\n');
}
async function kirimWAPengajuan(id) {
  const p = dek(db.prepare('select * from pengajuan where id=?').get(id));
  if (!p) return { w: 0, wa_info: 'Pengajuan tidak ditemukan' };
  if (!AKTIFTEMPO.includes(p.status)) return { w: 0, wa_info: 'Notifikasi hanya dikirim untuk pengajuan yang sudah disetujui.' };
  if (p.bunga_persen == null) return { w: 0, wa_info: 'Bunga belum ditentukan Admin.' };
  const lampir = true;   // pesan persetujuan selalu menyertakan surat perjanjian PDF
  let buf; if (lampir) try { buf = K.bacaFile(path.join(DATA, 'pdf', p.pdf_token + '.pdf')); } catch (e) {}
  const w = await kirimWA({ target: fmtWA(p.wa), pesan: pesanWA(p), file: buf && { buf, nama: `Perjanjian-${p.kode}.pdf` }, link: lampir ? `${BASE}/pdf/${p.pdf_token}.pdf` : '' });
  db.prepare('update pengajuan set wa_terkirim=?, wa_info=? where id=?').run(w.ok ? 1 : 0, w.info, id);
  return { w: w.ok ? 1 : 0, wa_info: w.info };
}

// ---------- pengingat jatuh tempo otomatis (WhatsApp ke peminjam) ----------
const JAM_PENGINGAT = E.PENGINGAT_JAM === undefined || E.PENGINGAT_JAM === '' ? 9 : +E.PENGINGAT_JAM;   // jam WIB mulai mengirim
function pesanPengingat(p, sisa) {
  const h = hitung(p);
  const kop = sisa === 0 ? `⏰ Halo ${p.nama}, HARI INI jatuh tempo pengembalian DanaEmergency kamu (${p.kode}).`
    : `⏰ Halo ${p.nama}, pengingat: pengembalian DanaEmergency kamu (${p.kode}) jatuh tempo BESOK (H-1).`;
  const b = [kop, '', `🗓️ Tanggal jatuh tempo: ${tglHari(p.jatuh_tempo)}`, `💵 Total pengembalian: ${rp(h.total)}`];
  if (h.denda > 0) b.push(`💸 Denda keterlambatan: ${rp(h.denda)}`);
  if (h.dibayar > 0) b.push(`💳 Sudah dibayar: ${rp(h.dibayar)}`);
  b.push(`📌 Sisa tagihan: ${rp(h.sisa)}${h.manual ? ' (telah disesuaikan admin)' : ''}`, '', PERINGATAN_SIMULASI());
  b.push('', INFO_BAYAR());
  b.push('', 'Mohon lakukan pengembalian tepat waktu. Jika sudah membayar, konfirmasikan ke admin.');
  return b.join('\n');
}
const jenisPengingat = sisa => sisa === 0 ? 'H0' : sisa === 1 ? 'H-1' : null;   // hanya H-1 dan hari jatuh tempo
let pengingatJalan = false;
async function cekPengingat() {
  if (pengingatJalan) return; pengingatJalan = true;
  try {
    const wib = sekarangWIB(); if (+wib.slice(11, 13) < JAM_PENGINGAT) return;
    const hari = wib.slice(0, 10);
    for (const p of db.prepare("select * from pengajuan where status in ('disetujui','menunggu_pencairan','dicairkan','masa_pembayaran') and jatuh_tempo is not null and jatuh_tempo <> ''").all().map(dek)) {
      const sisa = selisih(hari, p.jatuh_tempo), jenis = jenisPengingat(sisa);
      if (!jenis || db.prepare('select 1 from pengingat where pengajuan_id = ? and jenis = ?').get(p.id, jenis)) continue;
      const w = await kirimWA({ target: fmtWA(p.wa), pesan: pesanPengingat(p, sisa) });
      db.prepare('insert or ignore into pengingat(pengajuan_id, jenis, dikirim, info) values(?,?,?,?)').run(p.id, jenis, wib, w.ok ? 'Terkirim' : w.info);
      versiData++;
      console.log(`Pengingat ${jenis} untuk ${p.kode}: ${w.ok ? 'terkirim' : 'GAGAL - ' + w.info}`);
    }
  } catch (e) { console.error('Pengingat error:', e.message); } finally { pengingatJalan = false; }
}
setTimeout(cekPengingat, 15000).unref();
setInterval(cekPengingat, 30 * 60e3).unref();

// ---------- cadangan otomatis terenkripsi: (1) tiap pengajuan baru berhasil disimpan, (2) tiap hari 00.00 WIB. Perlu BACKUP_PASS di .env ----------
const cadangan = require('./cadangan-otomatis').mulai({ db, DATA, E, catat });

// Teks surat perjanjian dibuat di server dari data yang sudah divalidasi. Sebelumnya teks ini dikirim dari browser, sehingga peminjam bisa mengubah isi
// perjanjian (misal menghapus denda) sebelum ditandatangani. Kalimatnya sama dengan pratinjau di form.
// ---------- isi Surat Perjanjian Utang Piutang (struktur dokumen; digambar jadi PDF oleh buatPDF) ----------
// Susunan mengikuti contoh surat: PIHAK PERTAMA = peminjam, PIHAK KEDUA = pemberi pinjaman (owner). Isi memakai data pengajuan + aturan yang berlaku (denda dari .env). Teks dari browser TIDAK dipakai.
const ANGKA = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
const tb = n => n < 12 ? ANGKA[n] : n < 20 ? tb(n - 10) + ' belas' : n < 100 ? tb(Math.floor(n / 10)) + ' puluh' + (n % 10 ? ' ' + tb(n % 10) : '')
  : n < 200 ? 'seratus' + (n - 100 ? ' ' + tb(n - 100) : '') : n < 1000 ? tb(Math.floor(n / 100)) + ' ratus' + (n % 100 ? ' ' + tb(n % 100) : '')
  : n < 2000 ? 'seribu' + (n - 1000 ? ' ' + tb(n - 1000) : '') : n < 1e6 ? tb(Math.floor(n / 1e3)) + ' ribu' + (n % 1e3 ? ' ' + tb(n % 1e3) : '')
  : n < 1e9 ? tb(Math.floor(n / 1e6)) + ' juta' + (n % 1e6 ? ' ' + tb(n % 1e6) : '') : n < 1e12 ? tb(Math.floor(n / 1e9)) + ' miliar' + (n % 1e9 ? ' ' + tb(n % 1e9) : '')
  : tb(Math.floor(n / 1e12)) + ' triliun' + (n % 1e12 ? ' ' + tb(n % 1e12) : '');
const terbilang = n => { n = Math.floor(Number(n) || 0); return (n === 0 ? 'nol' : tb(n)) + ' rupiah'; };
const bagianWaktu = sql => { const [d, j = '00:00'] = String(sql || sekarangWIB()).split(' '), [y, m, t] = d.split('-').map(Number); return { hari: HARI[new Date(Date.UTC(y, m - 1, t)).getUTCDay()], tgl: t, bln: BLN[m - 1], thn: y, jam: j.slice(0, 5).replace(':', '.') }; };
const dokumenSurat = (r, lama = false) => {
  const w = bagianWaktu(r.dibuat);
  const denda = lama ? (DENDA_LAMA > 0 ? `${koma(DENDA_LAMA)}% per hari dari jumlah pinjaman (maksimal ${koma(DENDA_MAKS)}%)` : '')
    : DENDA > 0 ? `${rp(DENDA)} per hari keterlambatan${DENDA_MAKS > 0 ? ` (maksimal ${koma(DENDA_MAKS)}% dari jumlah pinjaman)` : ''}` : '';
  const klausul = [
    `PIHAK PERTAMA akan menerima uang sebesar ${rp(r.jumlah)},- (${terbilang(r.jumlah)}) dari PIHAK KEDUA setelah pengajuan disetujui dan dana dicairkan, yang mana uang tersebut adalah utang atau pinjaman.`,
    `PIHAK PERTAMA berjanji akan melunasi uang pinjaman kepada PIHAK KEDUA beserta bunga dengan tenggang waktu selama ${teksTenor(r)} terhitung sejak pengajuan disetujui. Tanggal jatuh tempo diinformasikan melalui WhatsApp saat pengajuan disetujui.`,
    'Besar bunga dan total yang harus dikembalikan ditetapkan PIHAK KEDUA dan diinformasikan melalui WhatsApp saat pengajuan disetujui. Pembayaran dilakukan PIHAK PERTAMA langsung kepada PIHAK KEDUA melalui rekening yang diinformasikan melalui WhatsApp.'];
  if (denda) klausul.push(`Apabila PIHAK PERTAMA terlambat membayar, PIHAK PERTAMA dikenakan denda ${denda}. Simulasi pinjaman hanya perkiraan; total jika telat bayar bertambah sesuai denda tersebut.`);
  klausul.push('Seluruh data dan dokumen yang dikirim PIHAK PERTAMA adalah benar dan milik PIHAK PERTAMA sendiri, dan PIHAK PERTAMA bersedia dihubungi melalui nomor pribadi dan dua kontak yang dicantumkan.',
    'Apabila di kemudian hari PIHAK PERTAMA tidak dapat membayar utang tersebut, penyelesaiannya dilakukan secara musyawarah untuk mufakat; apabila tidak tercapai kesepakatan, diselesaikan melalui jalur hukum yang berlaku di Indonesia.',
    'Surat Perjanjian ini dibuat secara elektronik dalam 2 (dua) salinan tanpa materai yang mempunyai kekuatan hukum yang sama, masing-masing untuk PIHAK PERTAMA dan PIHAK KEDUA, dan berlaku berdasarkan tanda tangan yang dilampirkan PIHAK PERTAMA.',
    'Surat Perjanjian ini dibuat dan ditandatangani secara sadar dan tanpa tekanan dari pihak manapun pada hari, tanggal, dan waktu seperti tersebut di atas; PIHAK PERTAMA menyatakan telah membaca, memahami, dan menyetujui seluruh isinya.');
  return {
    pembuka: `Pada hari ini ${w.hari} Tanggal ${w.tgl} Bulan ${w.bln} Tahun ${w.thn} (pukul ${w.jam} WIB), kami yang bertanda tangan di bawah ini setuju mengadakan Perjanjian Utang Piutang yaitu:`,
    pihak1: [['Nama', r.nama], ['NIK', r.nik], ['No. HP', r.wa], ['Alamat', r.alamat_rumah], ['Tempat kerja', r.alamat_kerja]],
    pihak2: [['Nama', E.OWNER_NAME || '-'], ...(E.OWNER_PEKERJAAN ? [['Pekerjaan', E.OWNER_PEKERJAAN]] : []), ...(E.OWNER_ALAMAT ? [['Alamat', E.OWNER_ALAMAT]] : []), ['Sebagai', 'Pemberi pinjaman (owner @emergencydana)']],
    sambungan: 'Maka melalui surat perjanjian ini disetujui oleh Kedua Belah Pihak ketentuan-ketentuan sebagaimana tercantum di bawah ini:',
    klausul,
    penutup: 'Demikianlah surat perjanjian utang-piutang ini dibuat dalam keadaan sehat jasmani dan rohani dan untuk dijadikan sebagai pegangan hukum bagi masing-masing pihak.' };
};
const PINJAMAN_MIN = 50000, PINJAMAN_MAKS = +E.PINJAMAN_MAKS || 1e9, TENOR_MAKS = { hari: 365, minggu: 52, bulan: 12 };   // batas yang sama dengan form (min Rp 50.000; tenor harian 1-365, mingguan 1-52, bulanan 1-12) tapi dipaksa di server
const teks = (v, min, maks) => { if (typeof v !== 'string') return null; v = v.trim(); return v.length >= min && v.length <= maks ? v : null; };

// ---------- publik ----------
app.get('/api/konfigurasi', (q, r) => r.json({ bungaOpsi: BUNGA_OPSI, denda: DENDA, dendaMaks: DENDA_MAKS, owner: E.OWNER_NAME || '', ownerPekerjaan: E.OWNER_PEKERJAAN || '', ownerAlamat: E.OWNER_ALAMAT || '', gmapsKey: E.GOOGLE_MAPS_API_KEY || '' }));   // untuk simulasi & peta di form
// ---- daftar wilayah (provinsi -> kota/kab -> kecamatan -> kelurahan) untuk pencarian di form alamat manual.
// Diambil server dari API wilayah Indonesia lalu disimpan di memori, jadi browser tidak terkena masalah CORS/CSP dan tidak mengunduh berulang.
const WIL_SUMBER = ['https://emsifa.github.io/api-wilayah-indonesia/api/', 'https://www.emsifa.com/api-wilayah-indonesia/api/'], wilCache = new Map();
app.get('/api/wilayah', batas(600, 10 * 60e3), async (q, r) => {
  const p = String(q.query.p || '');
  if (!/^(provinces|(regencies|districts|villages)\/\d{1,10})$/.test(p)) return r.status(400).json({ error: 'Permintaan wilayah tidak valid.' });
  const c = wilCache.get(p);
  if (c && Date.now() - c.t < 7 * 864e5) return r.set('Cache-Control', 'public, max-age=86400').json(c.d);
  for (const s of WIL_SUMBER) {
    try {
      const x = await fetch(s + p + '.json', { signal: AbortSignal.timeout(8000) });
      if (!x.ok) continue;
      const d = await x.json();
      if (!Array.isArray(d) || !d.length) continue;
      const bersih = d.slice(0, 5000).map(o => ({ id: String(o.id), name: String(o.name) }));
      wilCache.set(p, { d: bersih, t: Date.now() });
      return r.set('Cache-Control', 'public, max-age=86400').json(bersih);
    } catch (e) { /* coba sumber berikutnya */ }
  }
  r.status(502).json({ error: 'Daftar wilayah belum bisa dimuat dari server.' });
});
app.get('/pdf/:t.pdf', batas(60, 10 * 60e3), (q, r) => {   // tautan rahasia (token acak 128-bit); berkas tersimpan terenkripsi
  if (!/^[a-f0-9]{32}$/.test(q.params.t)) return r.sendStatus(404);
  try { r.set({ 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline', 'X-Robots-Tag': 'noindex' }).send(K.bacaFile(path.join(DATA, 'pdf', q.params.t + '.pdf'))); }
  catch (e) { r.sendStatus(404); }
});
app.get('/api/captcha', batas(150, 10 * 60e3), (q, r) => {
  const c = captcha.baru();
  r.set('Cache-Control', 'no-store').json({ id: c.id, svg: c.svg });   // jawaban tidak ikut dikirim
});
app.post('/api/ajukan', batas(30, 10 * 60e3), async (q, r) => {
  try {
    const b = q.body || {};
    if (b.kolom_jebakan) return r.status(400).json({ error: 'Permintaan ditolak.' });   // kolom tersembunyi diisi = bot
    if (sudahBanyak(q.ip)) return r.status(429).json({ error: 'Terlalu banyak pengajuan dari jaringan ini. Coba lagi nanti.' });
    const wajib = ['nama', 'nik', 'wa', 'kontak1_nama', 'kontak1_telp', 'kontak2_nama', 'kontak2_telp', 'alamat_rumah', 'alamat_kerja', 'jumlah', 'tenor', 'foto_ktp', 'foto_selfie', 'tanda_tangan'];   // titik peta (gmaps_*) tidak wajib: alamat yang tidak ada di peta boleh diketik manual
    if (wajib.some(k => !b[k])) return r.status(400).json({ error: 'Semua data, foto, alamat, dan tanda tangan wajib diisi.' });
    if (typeof b.nik !== 'string' || !/^\d{16}$/.test(b.nik)) return r.status(400).json({ error: 'NIK harus 16 digit.' });
    // validasi di server (sebelumnya hanya di browser): tipe, panjang, format, dan batas angka
    const f = { nama: teks(b.nama, 3, 100), wa: teks(b.wa, 8, 20), kontak1_nama: teks(b.kontak1_nama, 1, 100), kontak1_telp: teks(b.kontak1_telp, 8, 20),
      kontak2_nama: teks(b.kontak2_nama, 1, 100), kontak2_telp: teks(b.kontak2_telp, 8, 20), alamat_rumah: teks(b.alamat_rumah, 5, 500), alamat_kerja: teks(b.alamat_kerja, 5, 500) };
    if (Object.values(f).some(v => v === null) || ![f.wa, f.kontak1_telp, f.kontak2_telp].every(v => /^\+?[\d\s-]{8,20}$/.test(v))) return r.status(400).json({ error: 'Ada isian yang tidak valid atau terlalu panjang. Periksa nama, nomor telepon, dan alamat.' });
    const email = b.email ? teks(b.email, 3, 254) : '';
    if (b.email && (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return r.status(400).json({ error: 'Format email tidak valid.' });
    const jumlah = Number(b.jumlah), tenorJumlah = Number(b.tenor), tenorSatuan = b.tenor_satuan == null || b.tenor_satuan === '' ? 'hari' : String(b.tenor_satuan);
    if (!Number.isInteger(jumlah) || jumlah < PINJAMAN_MIN || jumlah > PINJAMAN_MAKS) return r.status(400).json({ error: `Jumlah pinjaman harus bilangan bulat antara ${rp(PINJAMAN_MIN)} dan ${rp(PINJAMAN_MAKS)}.` });
    if (!TENOR_MAKS[tenorSatuan]) return r.status(400).json({ error: 'Jenis tenor harus harian, mingguan, atau bulanan.' });
    if (!Number.isInteger(tenorJumlah) || tenorJumlah < 1 || tenorJumlah > TENOR_MAKS[tenorSatuan]) return r.status(400).json({ error: `Tenor harus 1 sampai ${TENOR_MAKS[tenorSatuan]} ${tenorSatuan === 'hari' ? 'hari' : tenorSatuan === 'minggu' ? 'minggu' : 'bulan'}.` });
    const tenor = tenorSatuan === 'hari' ? tenorJumlah : tenorSatuan === 'minggu' ? 7 * tenorJumlah : 30 * tenorJumlah;   // setara hari
    const okMap = u => /^https:\/\/www\.google\.com\/maps\?q=-?[\d.]+,-?[\d.]+$/.test(u + '');
    // titik peta boleh kosong (alamat diketik manual); kalau diisi harus berupa tautan titik yang sah
    const titik = u => (u === undefined || u === null || u === '') ? '' : (okMap(u) ? u : null), gmapsRumah = titik(b.gmaps_rumah), gmapsKerja = titik(b.gmaps_kerja);
    if (gmapsRumah === null || gmapsKerja === null) return r.status(400).json({ error: 'Titik lokasi tidak valid.' });
    // tanpa titik peta, alamat harus ditulis lengkap (jalan/no, RT/RW, kelurahan, kecamatan, kota, provinsi): minimal 20 karakter
    if ((!gmapsRumah && f.alamat_rumah.length < 20) || (!gmapsKerja && f.alamat_kerja.length < 20)) return r.status(400).json({ error: 'Alamat yang diketik manual harus lengkap: jalan/nomor, RT/RW, kelurahan, kecamatan, kota, dan provinsi.' });
    const ce = captcha.cek(b.captcha_id, b.captcha);   // dicek setelah isian valid, supaya kode tidak terpakai sia-sia
    if (ce) return r.status(400).json({ error: ce === 'kedaluwarsa' ? 'Captcha kedaluwarsa, kode baru sudah dimuat. Silakan ketik ulang.' : 'Kode captcha salah, kode baru sudah dimuat.', captchaBaru: true });
    // tanggal pengajuan dipilih dari kalender (boleh bulan sebelumnya, tidak boleh masa depan); jam tetap jam server (WIB)
    const wibSkrg = sekarangWIB(); let tglAjuan = wibSkrg.slice(0, 10);
    if (b.tanggal !== undefined && b.tanggal !== '') {
      const t = String(b.tanggal), v = /^\d{4}-\d{2}-\d{2}$/.test(t) && new Date(t + 'T00:00:00Z').toISOString().slice(0, 10) === t;
      if (!v || t < '2020-01-01' || t > tglAjuan) return r.status(400).json({ error: 'Tanggal pengajuan tidak valid (tidak boleh melewati hari ini).' });
      tglAjuan = t;
    }
    const kode = 'DE-' + Date.now().toString(36).toUpperCase(), token = crypto.randomBytes(16).toString('hex');
    const row = { kode, nama: f.nama, nik: b.nik, email, wa: f.wa, kontak1_nama: f.kontak1_nama, kontak1_telp: f.kontak1_telp,
      kontak2_nama: f.kontak2_nama, kontak2_telp: f.kontak2_telp, alamat_rumah: f.alamat_rumah, gmaps_rumah: gmapsRumah,
      alamat_kerja: f.alamat_kerja, gmaps_kerja: gmapsKerja, jumlah, tenor, tenor_satuan: tenorSatuan, tenor_jumlah: tenorJumlah,
      foto_ktp: saveImg(b.foto_ktp), foto_selfie: saveImg(b.foto_selfie), tanda_tangan: saveImg(b.tanda_tangan), pdf_token: token, dibuat: tglAjuan + ' ' + wibSkrg.slice(11) };
    await buatPDF({ ...row, sig: b.tanda_tangan, dok: dokumenSurat(row) });
    row.pdf = token + '.pdf';
    const ks = Object.keys(row);
    const id = db.prepare(`insert into pengajuan(${ks}) values(${ks.map(() => '?')})`).run(...ks.map(k => SENS.includes(k) ? K.encT(String(row[k])) : row[k])).lastInsertRowid;
    catatSukses(q.ip);   // tidak ada WA saat pengajuan masuk: WA hanya dikirim saat disetujui, H-1, dan hari H jatuh tempo
    r.json({ ok: true, kode, waktu: tglTeks(row.dibuat) });
    cadangan.pengajuan();   // (1) cadangan otomatis setiap pengajuan baru tersimpan; berjalan di latar belakang, gagal pun pengajuan tetap sukses
  } catch (e) {
    console.error('\n!! PENGAJUAN GAGAL DISIMPAN. Penyebab sebenarnya:', e && (e.code ? e.code + ' - ' : '') + (e && e.message), '\n', e && e.stack);
    if (e && e.message === 'Foto tidak valid') return r.status(400).json({ error: 'Foto tidak valid (harus PNG/JPEG, maksimal 8 MB). Coba foto lain.' });
    const rinci = process.env.NODE_ENV !== 'production' ? ' [' + (e && e.code ? e.code + ': ' : '') + String(e && e.message).slice(0, 200) + ']' : '';   // penyebab asli hanya ditampilkan di komputer lokal, tidak di server production
    r.status(500).json({ error: 'Terjadi kesalahan server.' + rinci });
  }
});

// ---------- admin (login + sesi) ----------
const SESI_MS = (+E.SESI_JAM || 8) * 3600e3, IDLE_MS = (+E.SESI_IDLE_MENIT || 30) * 60e3, HTTPS = BASE.startsWith('https');
const COOKIE = (HTTPS ? '__Host-' : '') + 'de_sesi';   // awalan __Host- = hanya berlaku untuk domain ini, wajib HTTPS
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const cookies = q => Object.fromEntries((q.headers.cookie || '').split(';').map(c => {
  const i = c.indexOf('='); if (i < 0) return null;
  try { return [c.slice(0, i).trim(), decodeURIComponent(c.slice(i + 1).trim())]; } catch (e) { return null; }
}).filter(Boolean));
const adminAktif = (q, perpanjang = true) => {   // sesi habis otomatis bila tidak dipakai (SESI_IDLE_MENIT, bawaan 30) atau lewat SESI_JAM (bawaan 8)
  const t = cookies(q)[COOKIE]; if (!t) return null; const now = Date.now(), h = sha(t);
  const a = db.prepare('select a.id, a.username from sesi s join admin a on a.id = s.admin_id where s.token_hash = ? and s.kadaluarsa > ? and (s.terakhir is null or s.terakhir > ?)').get(h, now, now - IDLE_MS);
  if (a && perpanjang) db.prepare('update sesi set terakhir = ? where token_hash = ?').run(now, h);
  return a || null;
};
function auth(q, r, n) {
  r.set('Cache-Control', 'no-store');
  // auto-refresh (/api/admin/versi dan ?auto=1) TIDAK memperpanjang waktu tidak aktif; kalau ya, tab admin yang ditinggalkan tidak akan pernah logout otomatis
  const a = adminAktif(q, !(q.path === '/api/admin/versi' || q.query.auto === '1'));
  if (a) { q.admin = a; return n(); }
  if (q.method === 'GET' && !q.path.startsWith('/api/')) return r.redirect('/login');
  r.status(401).json({ error: 'Belum login' });
}

// batasi percobaan login: 5x salah -> diblokir 15 menit per IP
const gagal = new Map(), DUMMY = hashPass('dummy-agar-waktu-sama');
setInterval(() => {
  db.prepare('delete from sesi where kadaluarsa < ?').run(Date.now());
  for (const [ip, g] of gagal) if (Date.now() - g.t > 15 * 60e3) gagal.delete(ip);
}, 10 * 60e3).unref();

app.get('/login', (q, r) => {
  r.set('Cache-Control', 'no-store');
  adminAktif(q) ? r.redirect('/admin') : r.sendFile(path.join(__dirname, 'login.html'));
});
app.post('/api/login', batas(40, 10 * 60e3), (q, r) => {
  const { username, password, kode } = q.body || {}, u = String(username || '').trim().toLowerCase().slice(0, 80);
  const kunci = ['ip:' + q.ip, 'u:' + u];   // dikunci per IP DAN per username (serangan dari banyak IP tetap tertahan)
  const blok = kunci.map(k => gagal.get(k)).find(g => g && g.sampai > Date.now());
  if (blok) return r.status(429).json({ error: `Terlalu banyak percobaan. Coba lagi ${Math.ceil((blok.sampai - Date.now()) / 60000)} menit lagi.` });
  const salah = (alasan, pesan) => {
    for (const k of kunci) { const g = gagal.get(k) || { n: 0, sampai: 0, t: 0 }; g.n++; g.t = Date.now(); if (g.n >= 5) { g.sampai = Date.now() + 15 * 60e3; g.n = 0; } gagal.set(k, g); }
    catat(q, 'login_gagal', alasan, u || '-'); return r.status(401).json({ error: pesan });
  };
  const akun = db.prepare('select * from admin where username = ? collate nocase').all(String(username || '').trim());
  // Bila ada akun kembar yang hanya beda huruf besar/kecil ("admin" dan "Admin") dengan password sama, pilih yang BER-2FA:
  // dulu akun tanpa 2FA bisa terpilih lebih dulu sehingga 2FA terlewati.
  const cocok = akun.filter(x => cekPass(String(password || ''), x.pass_hash)), a = cocok.find(x => x.totp_secret) || cocok[0];
  if (!akun.length) cekPass(String(password || ''), DUMMY);   // waktu respons tetap sama
  if (!a) return salah('password salah', 'Username atau password salah.');
  if (a.totp_secret) {   // 2FA: password benar saja belum cukup
    if (!kode) return r.status(401).json({ perlu2fa: true, error: 'Masukkan kode 6 digit dari aplikasi Authenticator.' });
    let rahasia; try { rahasia = K.decT(a.totp_secret); } catch (e) { return r.status(500).json({ error: '2FA tidak bisa dibaca. Periksa DATA_KEY.' }); }
    if (!totpCek(rahasia, kode, a.id)) return salah('kode 2FA salah', 'Kode 2FA salah atau kedaluwarsa.');
  }
  kunci.forEach(k => gagal.delete(k));
  const token = crypto.randomBytes(32).toString('hex'), now = Date.now();
  db.prepare('insert into sesi(token_hash, admin_id, kadaluarsa, terakhir) values(?,?,?,?)').run(sha(token), a.id, now + SESI_MS, now);
  r.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: HTTPS, maxAge: SESI_MS, path: '/' });
  catat(q, 'login', a.totp_secret ? 'dengan 2FA' : 'tanpa 2FA', a.username);
  r.json({ ok: true });
});
app.post('/api/logout', (q, r) => {
  const t = cookies(q)[COOKIE];
  if (t) { const a = adminAktif(q); if (a) catat({ ip: q.ip }, 'logout', '', a.username); db.prepare('delete from sesi where token_hash = ?').run(sha(t)); }
  r.clearCookie(COOKIE, { path: '/', httpOnly: true, sameSite: 'strict', secure: HTTPS }); r.json({ ok: true });
});

app.use('/api/admin', batas(900, 60e3));   // cegah penarikan data massal lewat sesi yang bocor
app.get('/admin', auth, (q, r) => r.sendFile(path.join(__dirname, 'admin.html')));
app.get('/api/admin/me', auth, (q, r) => r.json({ username: q.admin.username, total: db.prepare('select count(*) n from pengajuan').get().n }));
app.get('/api/admin/versi', auth, (q, r) => r.json({ v: versiData + ':' + sekarangWIB().slice(0, 10), total: db.prepare('select count(*) n from pengajuan').get().n, cadangan: cadangan.status() }));   // ringan: tanpa membuka data pribadi, tanpa log
app.get('/api/admin/list', auth, (q, r) => {
  try { if (q.query.auto !== '1') catat(q, 'buka_daftar', ''); r.json(db.prepare("select p.*, (select group_concat(jenis, ', ') from pengingat where pengajuan_id = p.id) as pengingat from pengajuan p order by p.id desc").all()
    .map(p => ({ ...dek(p), surat_teks: undefined, meterai_hash: undefined, hit: hitung(p), bayar: db.prepare('select jumlah, waktu from pembayaran where pengajuan_id = ? order by id').all(p.id) }))); }
  catch (e) { console.error('List gagal:', e.message); r.status(500).json({ error: 'Database error: ' + e.message }); }
});
// ---- ekspor Excel: ?dari=YYYY-MM-DD&sampai=YYYY-MM-DD&status=...&q=... (semua opsional)
app.get('/api/admin/export', auth, (q, r) => {
  try {
    const tgl = /^\d{4}-\d{2}-\d{2}$/, w = [], a = [];
    if (tgl.test(q.query.dari)) { w.push('substr(dibuat,1,10) >= ?'); a.push(q.query.dari); }
    if (tgl.test(q.query.sampai)) { w.push('substr(dibuat,1,10) <= ?'); a.push(q.query.sampai); }
    if (STATUS[q.query.status]) { w.push('status = ?'); a.push(q.query.status); }
    const kata = String(q.query.q || '').trim().toLowerCase();
    const data = db.prepare('select * from pengajuan' + (w.length ? ' where ' + w.join(' and ') : '') + ' order by dibuat asc, id asc').all(...a).map(dek)
      .filter(p => !kata || (p.nama + ' ' + p.nik + ' ' + p.kode).toLowerCase().includes(kata));   // data pribadi terenkripsi di DB, jadi dicari setelah dibuka
    catat(q, 'ekspor_excel', `${data.length} pengajuan`);
    const peta = (u, t) => u ? { link: u, teks: t } : '';
    const kolom = [
      { h: 'No', w: 5 }, { h: 'Kode', w: 15 }, { h: 'Hari', w: 9 }, { h: 'Tanggal', w: 18 }, { h: 'Jam (WIB)', w: 10 },
      { h: 'Nama', w: 22 }, { h: 'NIK', w: 19 }, { h: 'WhatsApp', w: 16 },
      { h: 'Jumlah Pinjaman', w: 18 }, { h: 'Tenor', w: 11 },
      { h: 'Kontak 1', w: 18 }, { h: 'No Kontak 1', w: 16 }, { h: 'Kontak 2', w: 18 }, { h: 'No Kontak 2', w: 16 },
      { h: 'Alamat Rumah', w: 38, gaya: 3 }, { h: 'Titik Rumah', w: 14 }, { h: 'Alamat Kerja', w: 38, gaya: 3 }, { h: 'Titik Kerja', w: 14 },
      { h: 'Status', w: 26 }, { h: 'Jatuh Tempo', w: 24 }, { h: 'Pesan WA', w: 12 },
      { h: 'Total Pengembalian', w: 19 }, { h: 'Denda', w: 12 }, { h: 'Dibayar', w: 14 }];
    const baris = data.map((p, i) => {
      const [d, j = ''] = String(p.dibuat || '').split(' '), [y, m, t] = d.split('-').map(Number);
      return [i + 1, p.kode, HARI[new Date(Date.UTC(y, m - 1, t)).getUTCDay()], `${t} ${BLN[m - 1]} ${y}`, j.slice(0, 5).replace(':', '.'),
        p.nama, String(p.nik), String(p.wa), Number(p.jumlah) || 0, teksTenor(p),
        p.kontak1_nama, String(p.kontak1_telp), p.kontak2_nama, String(p.kontak2_telp),
        p.alamat_rumah, peta(p.gmaps_rumah, 'Buka peta'), p.alamat_kerja, peta(p.gmaps_kerja, 'Buka peta'),
        (STATUS[p.status] || { label: p.status }).label, p.jatuh_tempo ? tglHari(p.jatuh_tempo) : '-', p.wa_terkirim ? 'Terkirim' : 'Belum',
        hitung(p).total, hitung(p).denda, hitung(p).dibayar];
    });
    const jumlah = data.reduce((s, p) => s + (Number(p.jumlah) || 0), 0), n = data.length;
    const total = new Array(kolom.length).fill('');
    total[5] = `TOTAL ${n} PENGAJUAN`; total[8] = n ? { rumus: `SUM(I2:I${n + 1})`, nilai: jumlah } : 0;
    const rentang = (q.query.dari || 'awal') + '_sd_' + (q.query.sampai || 'sekarang');
    const nama = `pengajuan-danaemergency_${rentang}.xlsx`.replace(/[^\w.\-]/g, '_');
    r.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${nama}"`, 'Cache-Control': 'no-store' });
    r.send(buatXlsx({ nama: 'Pengajuan', kolom, baris, total }));
  } catch (e) { console.error('Ekspor gagal:', e.message); r.status(500).send('Ekspor gagal: ' + e.message); }
});
app.get('/api/admin/file/:n', auth, (q, r) => {
  const n = String(q.params.n);
  if (!/^[a-f0-9]{24}\.(png|jpg)$/.test(n)) return r.sendStatus(400);
  try { r.set({ 'Content-Type': n.endsWith('.png') ? 'image/png' : 'image/jpeg', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline' }).send(K.bacaFile(path.join(DATA, 'uploads', n))); }
  catch (e) { r.sendStatus(404); }
});
app.post('/api/admin/:id/status', auth, async (q, r) => {
  const s = q.body.status, id = q.params.id;
  if (!STATUS[s]) return r.sendStatus(400);
  const p0 = db.prepare('select status, tenor, tenor_satuan, tenor_jumlah, jatuh_tempo, dicairkan_pada, lunas_pada, bunga_persen from pengajuan where id = ?').get(id);
  if (!p0) return r.sendStatus(404);
  if (BERTEMPO.includes(s) && p0.bunga_persen == null) return r.status(400).json({ error: 'Tentukan bunga dulu (10%, 20%, 25%, atau 30%) sebelum pengajuan disetujui.' });
  const now = sekarangWIB(), sudahTempo = BERTEMPO.includes(p0.status);
  db.prepare('update pengajuan set status = ? where id = ?').run(s, id);
  if (BERTEMPO.includes(s)) {   // jatuh tempo = tanggal disetujui + tenor, dihitung sekali dan tidak berubah di tahap berikutnya
    if (!sudahTempo || !p0.jatuh_tempo) db.prepare('update pengajuan set disetujui_pada = ?, jatuh_tempo = ? where id = ?').run(now, tambahTenor(now.slice(0, 10), p0), id);
  } else db.prepare('update pengajuan set disetujui_pada = null, jatuh_tempo = null where id = ?').run(id);
  if (['dicairkan', 'masa_pembayaran', 'lunas'].includes(s)) {
    if (!p0.dicairkan_pada && s !== 'lunas') db.prepare('update pengajuan set dicairkan_pada = ? where id = ?').run(now, id);
  } else {
    db.prepare('update pengajuan set dicairkan_pada = null where id = ?').run(id);
    db.prepare('delete from pengingat where pengajuan_id = ?').run(id);
  }
  if (s === 'lunas') { if (!p0.lunas_pada || p0.status !== 'lunas') db.prepare('update pengajuan set lunas_pada = ? where id = ?').run(now, id); }
  else db.prepare('update pengajuan set lunas_pada = null where id = ?').run(id);
  if (s === 'perbaikan' || s === 'ditolak') { if (typeof q.body.catatan === 'string') db.prepare('update pengajuan set catatan_admin = ? where id = ?').run(q.body.catatan.trim().slice(0, 500) || null, id); }
  else db.prepare('update pengajuan set catatan_admin = null where id = ?').run(id);
  catat(q, 'status', `#${id}: ${p0.status} -> ${s}`);
  // WhatsApp ke peminjam HANYA saat status diubah ke "Disetujui" (berisi simulasi pinjaman); status lain tidak mengirim apa pun
  r.json({ ok: true, wa: s === 'disetujui' ? await kirimWAPengajuan(id) : null });
});
// bunga hanya bisa ditentukan Admin: 10 / 20 / 25 / 30 %. Dikunci setelah dana dicairkan.
app.post('/api/admin/:id/bunga', auth, (q, r) => {
  const p = db.prepare('select * from pengajuan where id = ?').get(q.params.id);
  if (!p) return r.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
  const n = Number(q.body.persen);
  if (!BUNGA_OPSI.includes(n)) return r.status(400).json({ error: 'Bunga hanya boleh ' + BUNGA_OPSI.join('%, ') + '%.' });
  if (BERJALAN.includes(p.status) || p.status === 'lunas') return r.status(400).json({ error: 'Bunga tidak bisa diubah setelah dana dicairkan.' });
  db.prepare('update pengajuan set bunga_persen = ? where id = ?').run(n, p.id);
  catat(q, 'bunga', `${p.kode}: ${p.bunga_persen == null ? '-' : p.bunga_persen}% -> ${n}%`);
  r.json({ ok: true, hit: hitung({ ...p, bunga_persen: n }) });
});
// Admin mengubah tanggal pinjaman: tanggal pengajuan, tanggal pinjaman (disetujui), dan jatuh tempo. Wajib beralasan, tercatat di log keamanan.
const tglSah = t => /^\d{4}-\d{2}-\d{2}$/.test(t) && new Date(t + 'T00:00:00Z').toISOString().slice(0, 10) === t && t >= '2020-01-01';
app.post('/api/admin/:id/tanggal', auth, (q, r) => {
  const p = db.prepare('select * from pengajuan where id = ?').get(q.params.id);
  if (!p) return r.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
  const b = q.body || {}, hari = sekarangWIB().slice(0, 10), alasan = String(b.alasan || '').trim().slice(0, 200);
  if (alasan.length < 3) return r.status(400).json({ error: 'Alasan perubahan tanggal wajib diisi (min. 3 huruf).' });
  const ajuLama = String(p.dibuat || '').slice(0, 10), pinjLama = p.disetujui_pada ? String(p.disetujui_pada).slice(0, 10) : '', jtLama = p.jatuh_tempo || '';
  const aju = b.pengajuan ? String(b.pengajuan) : ajuLama, pinj = b.pinjaman ? String(b.pinjaman) : pinjLama;
  if (!tglSah(aju) || aju > hari) return r.status(400).json({ error: 'Tanggal pengajuan tidak valid (tidak boleh melewati hari ini).' });
  if (b.pinjaman && !BERTEMPO.includes(p.status)) return r.status(400).json({ error: 'Tanggal pinjaman baru ada setelah pengajuan disetujui.' });
  if (pinj && (!tglSah(pinj) || pinj > hari)) return r.status(400).json({ error: 'Tanggal pinjaman tidak valid (tidak boleh melewati hari ini).' });
  if (pinj && pinj < aju) return r.status(400).json({ error: 'Tanggal pinjaman tidak boleh sebelum tanggal pengajuan.' });
  let jt = jtLama;
  if (b.jatuh_tempo) jt = String(b.jatuh_tempo); else if (b.pinjaman && pinj !== pinjLama) jt = tambahTenor(pinj, p);   // otomatis = tanggal pinjaman + tenor
  if (jt) { if (!tglSah(jt)) return r.status(400).json({ error: 'Tanggal jatuh tempo tidak valid.' }); if (pinj && jt < pinj) return r.status(400).json({ error: 'Jatuh tempo tidak boleh sebelum tanggal pinjaman.' }); if (jt > tambahHari(hari, 3650)) return r.status(400).json({ error: 'Jatuh tempo terlalu jauh.' }); }
  const jam = x => (String(x || '').split(' ')[1] || '09:00:00');
  db.transaction(() => {
    if (aju !== ajuLama) db.prepare('update pengajuan set dibuat = ? where id = ?').run(aju + ' ' + jam(p.dibuat), p.id);
    if (b.pinjaman && pinj !== pinjLama) db.prepare('update pengajuan set disetujui_pada = ? where id = ?').run(pinj + ' ' + jam(p.disetujui_pada), p.id);
    if (jt !== jtLama) db.prepare('update pengajuan set jatuh_tempo = ? where id = ?').run(jt || null, p.id);
    if (jt !== jtLama) db.prepare('delete from pengingat where pengajuan_id = ?').run(p.id);   // jadwal H-1 / H dihitung ulang dari tanggal baru
  })();
  catat(q, 'ubah_tanggal', `${p.kode}: pengajuan ${ajuLama}->${aju}; pinjaman ${pinjLama || '-'}->${pinj || '-'}; jatuh tempo ${jtLama || '-'}->${jt || '-'}; alasan: ${alasan}`);
  const p2 = db.prepare('select * from pengajuan where id = ?').get(p.id);
  r.json({ ok: true, dibuat: p2.dibuat, disetujui_pada: p2.disetujui_pada, jatuh_tempo: p2.jatuh_tempo, hit: hitung(p2) });
});
app.get('/api/admin/audit/cek', auth, (q, r) => r.json(K.cekRantai(db.prepare('select id, waktu, admin, aksi, rincian, ip, hash from audit where hash is not null order by id asc').all())));
app.get('/api/admin/audit', auth, (q, r) => r.json(db.prepare('select waktu, admin, aksi, rincian, ip from audit order by id desc limit 300').all()));
// catat pembayaran dari peminjam: otomatis lunas bila sisa tagihan habis (tidak mengirim WhatsApp)
app.post('/api/admin/:id/bayar', auth, async (q, r) => {
  const p = db.prepare('select * from pengajuan where id = ?').get(q.params.id);
  if (!p) return r.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
  if (!BERJALAN.includes(p.status)) return r.status(400).json({ error: 'Pembayaran hanya dicatat untuk status "Dana telah dicairkan" atau "Dalam masa pembayaran".' });
  const n = Math.round(Number(q.body.jumlah));
  if (!(n > 0) || n > 1e10) return r.status(400).json({ error: 'Nominal pembayaran tidak valid.' });
  const now = sekarangWIB();
  db.prepare('insert into pembayaran(pengajuan_id, jumlah, waktu, admin) values(?,?,?,?)').run(p.id, n, now, q.admin.username);
  if (hitung(p).sisa <= 0) db.prepare("update pengajuan set status = 'lunas', lunas_pada = ? where id = ?").run(now, p.id);
  else if (p.status === 'dicairkan') db.prepare("update pengajuan set status = 'masa_pembayaran' where id = ?").run(p.id);
  const p2 = db.prepare('select * from pengajuan where id = ?').get(p.id), h = hitung(p2);
  catat(q, 'pembayaran', `${p2.kode}: ${rp(n)}; status ${p2.status}`);
  r.json({ ok: true, status: p2.status, lunas: p2.status === 'lunas', sisa: h.sisa });
});
// Admin menetapkan / mengoreksi SISA pinjaman (mis. setelah kesepakatan, pembayaran di luar sistem, atau salah catat). Wajib beralasan; nilai lama -> baru tercatat di log keamanan berantai.
// body: { sisa: <angka>, alasan: '...' }  atau  { reset: true, alasan: '...' } untuk kembali ke hitungan otomatis.
app.post('/api/admin/:id/sisa', auth, (q, r) => {
  const p = db.prepare('select * from pengajuan where id = ?').get(q.params.id);
  if (!p) return r.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
  if (!BERTEMPO.includes(p.status) || p.status === 'lunas') return r.status(400).json({ error: 'Sisa pinjaman bisa diubah setelah pengajuan disetujui dan sebelum lunas.' });
  const b = q.body || {}, alasan = String(b.alasan || '').trim().slice(0, 200);
  if (alasan.length < 3) return r.status(400).json({ error: 'Alasan perubahan sisa wajib diisi (min. 3 huruf).' });
  const lama = hitung(p), now = sekarangWIB();
  if (b.reset === true) {
    if (!lama.manual) return r.status(400).json({ error: 'Sisa belum pernah ditetapkan manual.' });
    db.prepare('update pengajuan set sisa_manual = null, sisa_manual_basis = null where id = ?').run(p.id);
    const h = hitung({ ...p, sisa_manual: null, sisa_manual_basis: null });
    catat(q, 'ubah_sisa', `${p.kode}: penetapan manual dihapus; sisa ${rp(lama.sisa)} -> ${rp(h.sisa)} (hitungan otomatis); alasan: ${alasan}`);
    return r.json({ ok: true, status: p.status, sisa: h.sisa, hit: h });
  }
  const n = Math.round(Number(b.sisa));
  if (!Number.isFinite(n) || n < 0 || n > 1e10) return r.status(400).json({ error: 'Nominal sisa tidak valid (angka 0 atau lebih).' });
  if (n === 0 && !BERJALAN.includes(p.status)) return r.status(400).json({ error: 'Sisa 0 (lunas) hanya untuk pinjaman yang dananya sudah dicairkan. Ubah status ke "Dana telah dicairkan" dulu.' });
  db.transaction(() => {
    db.prepare('update pengajuan set sisa_manual = ?, sisa_manual_basis = ? where id = ?').run(n, lama.dibayar, p.id);
    if (n === 0) db.prepare("update pengajuan set status = 'lunas', lunas_pada = ? where id = ?").run(now, p.id);
  })();
  const p2 = db.prepare('select * from pengajuan where id = ?').get(p.id), h = hitung(p2);
  catat(q, 'ubah_sisa', `${p2.kode}: sisa ${rp(lama.sisa)} -> ${rp(n)}${n === 0 ? ' (status menjadi lunas)' : ''}; alasan: ${alasan}`);
  r.json({ ok: true, status: p2.status, lunas: p2.status === 'lunas', sisa: h.sisa, hit: h });
});
// kirim pengingat jatuh tempo manual (di luar jadwal otomatis)
app.post('/api/admin/:id/pengingat', auth, async (q, r) => {
  const p = dek(db.prepare('select * from pengajuan where id = ?').get(q.params.id));
  if (!p || !AKTIFTEMPO.includes(p.status) || !p.jatuh_tempo) return r.status(400).json({ error: 'Pengingat hanya untuk pinjaman yang sudah disetujui dan belum lunas.' });
  const sisa = selisih(sekarangWIB().slice(0, 10), p.jatuh_tempo);
  if (!jenisPengingat(sisa)) return r.status(400).json({ error: 'Pengingat hanya dikirim pada H-1 dan hari jatuh tempo.' });
  catat(q, 'pengingat_manual', p.kode);
  r.json({ sisa, ...(await kirimWA({ target: fmtWA(p.wa), pesan: pesanPengingat(p, sisa) })) });
});
// hapus pengajuan (data dummy / sudah lunas): baris database + foto KTP, selfie, tanda tangan + PDF ikut dihapus permanen
app.post('/api/admin/:id/hapus', auth, (q, r) => {
  try {
    const p = dek(db.prepare('select * from pengajuan where id = ?').get(q.params.id));
    if (!p) return r.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
    db.transaction(() => {
      db.prepare('delete from pengingat where pengajuan_id = ?').run(p.id);
      db.prepare('delete from pembayaran where pengajuan_id = ?').run(p.id);
      db.prepare('delete from pengajuan where id = ?').run(p.id);
    })();
    const buang = (sub, n) => { if (n) try { fs.unlinkSync(path.join(DATA, sub, path.basename(String(n)))); } catch (e) {} };
    ['foto_ktp', 'foto_selfie', 'tanda_tangan', 'meterai_file'].forEach(k => buang('uploads', p[k]));
    buang('pdf', p.pdf || (p.pdf_token ? p.pdf_token + '.pdf' : ''));
    catat(q, 'hapus', `${p.kode} (status ${p.status})`);
    console.log(`Admin ${q.admin.username} menghapus pengajuan ${p.kode} (status ${p.status})`);
    r.json({ ok: true });
  } catch (e) { console.error('Hapus gagal:', e.message); r.status(500).json({ error: 'Gagal menghapus: ' + e.message }); }
});
app.post('/api/admin/:id/kirim-ulang', auth, async (q, r) => { catat(q, 'kirim_ulang_wa', '#' + q.params.id); r.json(await kirimWAPengajuan(q.params.id)); });
// Tes pengiriman: kirim PDF contoh ke nomor WA yang diisi admin; hasilnya menampilkan alasan jika gagal
app.post('/api/admin/tes-kirim', auth, async (q, r) => {
  const wa = String(q.body.wa || '').trim();
  const buf = await new Promise(ok => { const d = new PDFDocument(), c = []; d.on('data', x => c.push(x)); d.on('end', () => ok(Buffer.concat(c))); d.fontSize(14).text('Tes pengiriman DanaEmergency'); d.moveDown().fontSize(11).text('Jika kamu menerima file ini, lampiran PDF WhatsApp berfungsi.\n' + tglTeks(sekarangWIB())); d.end(); });
  const hasil = { baseUrlPublik: urlPublik, fonnteToken: !!E.FONNTE_TOKEN };
  if (wa) hasil.wa = await kirimWA({ target: fmtWA(wa), pesan: 'Tes pengiriman DanaEmergency. Jika file PDF terlampir bisa dibuka, lampiran WhatsApp sudah berfungsi.', file: { buf, nama: 'Tes-DanaEmergency.pdf' }, link: '' });
  r.json(hasil);
});



app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'ignore', index: 'index.html' }));
app.use((e, q, r, n) => { console.error(e && e.message); r.status(500).json({ error: 'Terjadi kesalahan server.' }); });

const PORT = E.PORT || 3000;

const server = app.listen(PORT, () => {
    console.log('DanaEmergency jalan di port ' + PORT);

    // Membuka browser otomatis setelah server aktif
    if (process.env.NODE_ENV !== 'production') {
        const url = `http://localhost:${PORT}`;

        setTimeout(() => {
            exec(`start "" "${url}"`, (error) => {
                if (error) {
                    console.error('Gagal membuka browser:', error.message);
                } else {
                    console.log('Browser berhasil dibuka:', url);
                }
            });
        }, 1000);
    }
});
