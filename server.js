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
    alamat_rumah: 'text', gmaps_rumah: 'text', alamat_kerja: 'text', gmaps_kerja: 'text', jumlah: 'integer', tenor: 'integer', foto_ktp: 'text', foto_selfie: 'text',
    tanda_tangan: 'text', pdf: 'text', pdf_token: 'text', wa_info: 'text', email_info: 'text', disetujui_pada: 'text', jatuh_tempo: 'text', status: "text default 'menunggu'", wa_terkirim: 'integer default 0', email_terkirim: 'integer default 0', dibuat: 'text',
    dicairkan_pada: 'text', lunas_pada: 'text', catatan_admin: 'text', bunga_persen: 'real' };
  for (const [k, tipe] of Object.entries(kol)) if (!ada.has(k)) db.exec(`alter table pengajuan add column ${k} ${tipe}`);
  db.exec("update pengajuan set status = 'menunggu' where status is null or status = ''");
}
migrasi(db);
db.exec('create table if not exists pengingat(id integer primary key autoincrement, pengajuan_id integer, jenis text, dikirim text, info text, unique(pengajuan_id, jenis))');
db.exec('create table if not exists pembayaran(id integer primary key autoincrement, pengajuan_id integer, jumlah integer, waktu text, admin text)');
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
if (E.TRUST_PROXY) app.set('trust proxy', 1);

// ---- header keamanan untuk semua halaman
const CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline' https://unpkg.com https://maps.googleapis.com https://maps.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com", "font-src https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://unpkg.com https://*.googleapis.com https://*.gstatic.com https://*.googleusercontent.com https://*.ggpht.com",
  "connect-src 'self' https://nominatim.openstreetmap.org https://maps.googleapis.com https://places.googleapis.com",
  "worker-src 'self' blob:", "child-src blob:",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
app.use((q, r, n) => {
  r.set({ 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'geolocation=(self)' });
  if (BASE.startsWith('https')) r.set('Strict-Transport-Security', 'max-age=15552000');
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
const saveImg = d => {
  const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(d || '');
  if (!m) throw new Error('Foto tidak valid');
  const n = crypto.randomBytes(12).toString('hex') + (m[1] === 'png' ? '.png' : '.jpg');
  fs.writeFileSync(path.join(DATA, 'uploads', n), Buffer.from(m[2], 'base64')); return n;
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
const selisih = (a, b) => Math.round((ut(b) - ut(a)) / 864e5);   // jumlah hari dari a ke b
// ---------- aturan pinjaman: bunga HANYA ditentukan Admin per pengajuan (10/20/25/30%); denda di .env: DENDA_PERSEN_PER_HARI, DENDA_MAKS_PERSEN ----------
const BUNGA_OPSI = [10, 20, 25, 30];
const ang = (v, d) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : d; };
const DENDA = ang(E.DENDA_PERSEN_PER_HARI, 0.5), DENDA_MAKS = ang(E.DENDA_MAKS_PERSEN, 100);
const koma = n => String(n).replace('.', ',');   // 0.5 -> "0,5"
const PERINGATAN_SIMULASI = () => `⚠️ SIMULASI PINJAMAN HANYA PERKIRAAN. TOTAL JIKA TELAT BAYAR akan dikenakan denda ${koma(DENDA)}% per hari dari pokok pinjaman${DENDA_MAKS > 0 ? ` (maks ${koma(DENDA_MAKS)}%)` : ''}. Mohon jangan meremehkan pinjaman ini, kembalikan tepat waktu.`;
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
  const denda = Math.min(Math.round(pokok * DENDA / 100 * telat), Math.round(pokok * DENDA_MAKS / 100));
  const dibayar = p.id ? db.prepare('select coalesce(sum(jumlah), 0) n from pembayaran where pengajuan_id = ?').get(p.id).n : 0;
  const tagihan = total + denda;
  return { pokok, bungaPersen, bunga, total, telat, denda, tagihan, dibayar, sisa: p.status === 'lunas' ? 0 : Math.max(0, tagihan - dibayar) };
}
const tglHari = tgl => { const [y, m, t] = String(tgl).slice(0, 10).split('-').map(Number); return `${HARI[new Date(Date.UTC(y, m - 1, t)).getUTCDay()]}, ${t} ${BLN[m - 1]} ${y}`; };
const tgl = () => new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

function buatPDF(p) {
  return new Promise((ok, fail) => {
    const file = path.join(DATA, 'pdf', p.pdf_token + '.pdf');
    const doc = new PDFDocument({ margin: 60 }), s = fs.createWriteStream(file);
    doc.pipe(s);
    doc.fontSize(15).text('SURAT PERJANJIAN PINJAMAN', { align: 'center' }).fontSize(10)
      .text('No. ' + p.kode, { align: 'center' }).text(tglTeks(p.dibuat), { align: 'center' }).moveDown(1.2).fontSize(10.5);
    doc.text(`Pihak Pertama (Pemberi Dana): ${E.OWNER_NAME || '-'}`).moveDown(.6);
    doc.text(String(p.surat || '').slice(0, 3500)).moveDown(.6);
    doc.fontSize(9.5).text('Waktu pengajuan (dicatat sistem): ' + tglTeks(p.dibuat)).fontSize(10.5).moveDown(1);
    if (doc.y > 560) doc.addPage();
    doc.moveDown(2).text('Pihak Pertama', 80, doc.y, { continued: false });
    const y = doc.y; doc.text('Pihak Kedua', 380, y - 13);
    try { doc.image(Buffer.from(p.sig.split(',')[1], 'base64'), 360, y + 5, { fit: [160, 80] }); } catch (e) {}
    doc.text(E.OWNER_NAME || '', 80, y + 90).text(p.nama, 380, y + 90);
    doc.end(); s.on('finish', () => ok(file)); s.on('error', fail);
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

// ---------- notifikasi WhatsApp: HANYA (1) pengajuan disetujui, (2) H-1 jatuh tempo, (3) hari H jatuh tempo ----------
function pesanWA(p) {   // pesan persetujuan + simulasi pinjaman
  const h = hitung(p);
  const b = [`Kabar baik, ${p.nama}! Pengajuan DanaEmergency kamu (${p.kode}) sudah DISETUJUI. ✅`, '',
    `📅 Diajukan: ${tglTeks(p.dibuat)}`];
  if (p.disetujui_pada) b.push(`✅ Disetujui: ${tglTeks(p.disetujui_pada)}`);
  b.push('', '🧮 SIMULASI PINJAMAN', `💰 Pinjaman (pokok): ${rp(h.pokok)}`, `📆 Tenor: ${p.tenor} hari`,
    `📈 Bunga ${h.bungaPersen}%: ${rp(h.bunga)}`, `💵 Total yang harus dikembalikan: ${rp(h.total)}`);
  if (p.jatuh_tempo) b.push(`🗓️ Jatuh tempo: ${tglHari(p.jatuh_tempo)}`);
  b.push('', PERINGATAN_SIMULASI());
  if (DENDA > 0) b.push(`Contoh: tiap hari telat = tambahan ${rp(Math.round(h.pokok * DENDA / 100))}.`);
  b.push('', 'Admin akan menghubungimu untuk langkah pencairan. Surat perjanjian terlampir.', '', '⏰ Kami akan mengingatkan lewat WhatsApp pada H-1 dan pada hari jatuh tempo.');
  return b.join('\n');
}
async function kirimWAPengajuan(id) {
  const p = db.prepare('select * from pengajuan where id=?').get(id);
  if (!p) return { w: 0, wa_info: 'Pengajuan tidak ditemukan' };
  if (!AKTIFTEMPO.includes(p.status)) return { w: 0, wa_info: 'Notifikasi hanya dikirim untuk pengajuan yang sudah disetujui.' };
  if (p.bunga_persen == null) return { w: 0, wa_info: 'Bunga belum ditentukan Admin.' };
  const lampir = true;   // pesan persetujuan selalu menyertakan surat perjanjian PDF
  let buf; if (lampir) try { buf = fs.readFileSync(path.join(DATA, 'pdf', p.pdf_token + '.pdf')); } catch (e) {}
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
  if (h.dibayar > 0) b.push(`💳 Sudah dibayar: ${rp(h.dibayar)}`);
  b.push(`📌 Sisa tagihan: ${rp(h.sisa)}`, '', PERINGATAN_SIMULASI());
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
    for (const p of db.prepare("select * from pengajuan where status in ('disetujui','menunggu_pencairan','dicairkan','masa_pembayaran') and jatuh_tempo is not null and jatuh_tempo <> ''").all()) {
      const sisa = selisih(hari, p.jatuh_tempo), jenis = jenisPengingat(sisa);
      if (!jenis || db.prepare('select 1 from pengingat where pengajuan_id = ? and jenis = ?').get(p.id, jenis)) continue;
      const w = await kirimWA({ target: fmtWA(p.wa), pesan: pesanPengingat(p, sisa) });
      db.prepare('insert or ignore into pengingat(pengajuan_id, jenis, dikirim, info) values(?,?,?,?)').run(p.id, jenis, wib, w.ok ? 'Terkirim' : w.info);
      console.log(`Pengingat ${jenis} untuk ${p.kode}: ${w.ok ? 'terkirim' : 'GAGAL - ' + w.info}`);
    }
  } catch (e) { console.error('Pengingat error:', e.message); } finally { pengingatJalan = false; }
}
setTimeout(cekPengingat, 15000).unref();
setInterval(cekPengingat, 30 * 60e3).unref();

// ---------- publik ----------
app.get('/api/konfigurasi', (q, r) => r.json({ bungaOpsi: BUNGA_OPSI, denda: DENDA, dendaMaks: DENDA_MAKS, gmapsKey: E.GOOGLE_MAPS_API_KEY || '' }));   // untuk simulasi & peta di form
app.get('/pdf/:t.pdf', (q, r) => {
  const f = path.join(DATA, 'pdf', path.basename(q.params.t) + '.pdf');
  fs.existsSync(f) ? r.sendFile(f) : r.sendStatus(404);
});
app.get('/api/captcha', batas(40, 10 * 60e3), (q, r) => {
  const c = captcha.baru();
  r.set('Cache-Control', 'no-store').json({ id: c.id, svg: c.svg });   // jawaban tidak ikut dikirim
});
app.post('/api/ajukan', batas(30, 10 * 60e3), async (q, r) => {
  try {
    const b = q.body || {};
    if (b.kolom_jebakan) return r.status(400).json({ error: 'Permintaan ditolak.' });   // kolom tersembunyi diisi = bot
    if (sudahBanyak(q.ip)) return r.status(429).json({ error: 'Terlalu banyak pengajuan dari jaringan ini. Coba lagi nanti.' });
    const wajib = ['nama', 'nik', 'wa', 'kontak1_nama', 'kontak1_telp', 'kontak2_nama', 'kontak2_telp', 'alamat_rumah', 'gmaps_rumah', 'alamat_kerja', 'gmaps_kerja', 'jumlah', 'tenor', 'foto_ktp', 'foto_selfie', 'tanda_tangan'];
    if (wajib.some(k => !b[k])) return r.status(400).json({ error: 'Semua data, foto, titik lokasi, dan tanda tangan wajib diisi.' });
    if (!/^\d{16}$/.test(b.nik)) return r.status(400).json({ error: 'NIK harus 16 digit.' });
    const okMap = u => /^https:\/\/www\.google\.com\/maps\?q=-?[\d.]+,-?[\d.]+$/.test(u + '');
    if (!okMap(b.gmaps_rumah) || !okMap(b.gmaps_kerja)) return r.status(400).json({ error: 'Titik lokasi tidak valid.' });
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
    const row = { kode, nama: b.nama, nik: b.nik, email: b.email || '', wa: b.wa, kontak1_nama: b.kontak1_nama, kontak1_telp: b.kontak1_telp,
      kontak2_nama: b.kontak2_nama, kontak2_telp: b.kontak2_telp, alamat_rumah: b.alamat_rumah, gmaps_rumah: b.gmaps_rumah,
      alamat_kerja: b.alamat_kerja, gmaps_kerja: b.gmaps_kerja, jumlah: +b.jumlah, tenor: +b.tenor,
      foto_ktp: saveImg(b.foto_ktp), foto_selfie: saveImg(b.foto_selfie), tanda_tangan: saveImg(b.tanda_tangan), pdf_token: token, dibuat: tglAjuan + ' ' + wibSkrg.slice(11) };
    await buatPDF({ ...row, sig: b.tanda_tangan, surat: b.surat });
    row.pdf = token + '.pdf';
    const ks = Object.keys(row);
    const id = db.prepare(`insert into pengajuan(${ks}) values(${ks.map(() => '?')})`).run(...ks.map(k => row[k])).lastInsertRowid;
    catatSukses(q.ip);   // tidak ada WA saat pengajuan masuk: WA hanya dikirim saat disetujui, H-1, dan hari H jatuh tempo
    r.json({ ok: true, kode, waktu: tglTeks(row.dibuat) });
  } catch (e) { console.error(e); r.status(500).json({ error: 'Terjadi kesalahan server.' }); }
});

// ---------- admin (login + sesi) ----------
const COOKIE = 'de_sesi', SESI_MS = 12 * 3600e3, HTTPS = BASE.startsWith('https');
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const cookies = q => Object.fromEntries((q.headers.cookie || '').split(';').map(c => {
  const i = c.indexOf('='); if (i < 0) return null;
  try { return [c.slice(0, i).trim(), decodeURIComponent(c.slice(i + 1).trim())]; } catch (e) { return null; }
}).filter(Boolean));
const adminAktif = q => {
  const t = cookies(q)[COOKIE]; if (!t) return null;
  return db.prepare('select a.id, a.username from sesi s join admin a on a.id = s.admin_id where s.token_hash = ? and s.kadaluarsa > ?').get(sha(t), Date.now()) || null;
};
function auth(q, r, n) {
  r.set('Cache-Control', 'no-store');
  const a = adminAktif(q);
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
app.post('/api/login', (q, r) => {
  const g = gagal.get(q.ip) || { n: 0, sampai: 0, t: 0 };
  if (g.sampai > Date.now()) return r.status(429).json({ error: `Terlalu banyak percobaan. Coba lagi ${Math.ceil((g.sampai - Date.now()) / 60000)} menit lagi.` });
  const { username, password } = q.body || {};
  const akun = db.prepare('select * from admin where username = ? collate nocase').all(String(username || '').trim());
  const a = akun.find(x => cekPass(String(password || ''), x.pass_hash));
  if (!akun.length) cekPass(String(password || ''), DUMMY);   // waktu respons tetap sama
  const ok = !!a;
  if (!ok) {
    g.n++; g.t = Date.now(); if (g.n >= 5) { g.sampai = Date.now() + 15 * 60e3; g.n = 0; }
    gagal.set(q.ip, g);
    return r.status(401).json({ error: 'Username atau password salah.' });
  }
  gagal.delete(q.ip);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('insert into sesi(token_hash, admin_id, kadaluarsa) values(?,?,?)').run(sha(token), a.id, Date.now() + SESI_MS);
  r.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: HTTPS, maxAge: SESI_MS, path: '/' });
  r.json({ ok: true });
});
app.post('/api/logout', (q, r) => {
  const t = cookies(q)[COOKIE];
  if (t) db.prepare('delete from sesi where token_hash = ?').run(sha(t));
  r.clearCookie(COOKIE, { path: '/' }); r.json({ ok: true });
});

app.get('/admin', auth, (q, r) => r.sendFile(path.join(__dirname, 'admin.html')));
app.get('/api/admin/me', auth, (q, r) => r.json({ username: q.admin.username, total: db.prepare('select count(*) n from pengajuan').get().n }));
app.get('/api/admin/list', auth, (q, r) => {
  try { r.json(db.prepare("select p.*, (select group_concat(jenis, ', ') from pengingat where pengajuan_id = p.id) as pengingat from pengajuan p order by p.id desc").all()
    .map(p => ({ ...p, hit: hitung(p), bayar: db.prepare('select jumlah, waktu from pembayaran where pengajuan_id = ? order by id').all(p.id) }))); }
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
    if (kata) { w.push("lower(nama || ' ' || nik || ' ' || kode) like ?"); a.push('%' + kata.replace(/[%_]/g, '') + '%'); }
    const data = db.prepare('select * from pengajuan' + (w.length ? ' where ' + w.join(' and ') : '') + ' order by dibuat asc, id asc').all(...a);
    const peta = (u, t) => u ? { link: u, teks: t } : '';
    const kolom = [
      { h: 'No', w: 5 }, { h: 'Kode', w: 15 }, { h: 'Hari', w: 9 }, { h: 'Tanggal', w: 18 }, { h: 'Jam (WIB)', w: 10 },
      { h: 'Nama', w: 22 }, { h: 'NIK', w: 19 }, { h: 'WhatsApp', w: 16 },
      { h: 'Jumlah Pinjaman', w: 18 }, { h: 'Tenor (hari)', w: 11 },
      { h: 'Kontak 1', w: 18 }, { h: 'No Kontak 1', w: 16 }, { h: 'Kontak 2', w: 18 }, { h: 'No Kontak 2', w: 16 },
      { h: 'Alamat Rumah', w: 38, gaya: 3 }, { h: 'Titik Rumah', w: 14 }, { h: 'Alamat Kerja', w: 38, gaya: 3 }, { h: 'Titik Kerja', w: 14 },
      { h: 'Status', w: 26 }, { h: 'Jatuh Tempo', w: 24 }, { h: 'Pesan WA', w: 12 },
      { h: 'Total Pengembalian', w: 19 }, { h: 'Denda', w: 12 }, { h: 'Dibayar', w: 14 }];
    const baris = data.map((p, i) => {
      const [d, j = ''] = String(p.dibuat || '').split(' '), [y, m, t] = d.split('-').map(Number);
      return [i + 1, p.kode, HARI[new Date(Date.UTC(y, m - 1, t)).getUTCDay()], `${t} ${BLN[m - 1]} ${y}`, j.slice(0, 5).replace(':', '.'),
        p.nama, String(p.nik), String(p.wa), Number(p.jumlah) || 0, Number(p.tenor) || 0,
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
app.get('/api/admin/file/:n', auth, (q, r) => r.sendFile(path.join(DATA, 'uploads', path.basename(q.params.n))));
app.post('/api/admin/:id/status', auth, async (q, r) => {
  const s = q.body.status, id = q.params.id;
  if (!STATUS[s]) return r.sendStatus(400);
  const p0 = db.prepare('select status, tenor, jatuh_tempo, dicairkan_pada, lunas_pada, bunga_persen from pengajuan where id = ?').get(id);
  if (!p0) return r.sendStatus(404);
  if (BERTEMPO.includes(s) && p0.bunga_persen == null) return r.status(400).json({ error: 'Tentukan bunga dulu (10%, 20%, 25%, atau 30%) sebelum pengajuan disetujui.' });
  const now = sekarangWIB(), sudahTempo = BERTEMPO.includes(p0.status);
  db.prepare('update pengajuan set status = ? where id = ?').run(s, id);
  if (BERTEMPO.includes(s)) {   // jatuh tempo = tanggal disetujui + tenor, dihitung sekali dan tidak berubah di tahap berikutnya
    if (!sudahTempo || !p0.jatuh_tempo) db.prepare('update pengajuan set disetujui_pada = ?, jatuh_tempo = ? where id = ?').run(now, tambahHari(now.slice(0, 10), p0.tenor), id);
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
  console.log(`Admin ${q.admin.username} menetapkan bunga ${n}% untuk ${p.kode}`);
  r.json({ ok: true, hit: hitung({ ...p, bunga_persen: n }) });
});
// catat pembayaran dari peminjam: otomatis lunas bila sisa tagihan habis (tidak mengirim WhatsApp)
app.post('/api/admin/:id/bayar', auth, async (q, r) => {
  const p = db.prepare('select * from pengajuan where id = ?').get(q.params.id);
  if (!p) return r.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
  if (!BERJALAN.includes(p.status)) return r.status(400).json({ error: 'Pembayaran hanya dicatat untuk status "Dana telah dicairkan" atau "Dalam masa pembayaran".' });
  const n = Math.round(Number(q.body.jumlah));
  if (!(n > 0) || n > 1e10) return r.status(400).json({ error: 'Nominal pembayaran tidak valid.' });
  const now = sekarangWIB();
  db.prepare('insert into pembayaran(pengajuan_id, jumlah, waktu, admin) values(?,?,?,?)').run(p.id, n, now, q.admin.username);
  if (hitung(p).dibayar >= hitung(p).tagihan) db.prepare("update pengajuan set status = 'lunas', lunas_pada = ? where id = ?").run(now, p.id);
  else if (p.status === 'dicairkan') db.prepare("update pengajuan set status = 'masa_pembayaran' where id = ?").run(p.id);
  const p2 = db.prepare('select * from pengajuan where id = ?').get(p.id), h = hitung(p2);
  console.log(`Admin ${q.admin.username} mencatat pembayaran ${rp(n)} untuk ${p2.kode}; status ${p2.status}`);
  r.json({ ok: true, status: p2.status, lunas: p2.status === 'lunas', sisa: h.sisa });
});
// kirim pengingat jatuh tempo manual (di luar jadwal otomatis)
app.post('/api/admin/:id/pengingat', auth, async (q, r) => {
  const p = db.prepare('select * from pengajuan where id = ?').get(q.params.id);
  if (!p || !AKTIFTEMPO.includes(p.status) || !p.jatuh_tempo) return r.status(400).json({ error: 'Pengingat hanya untuk pinjaman yang sudah disetujui dan belum lunas.' });
  const sisa = selisih(sekarangWIB().slice(0, 10), p.jatuh_tempo);
  if (!jenisPengingat(sisa)) return r.status(400).json({ error: 'Pengingat hanya dikirim pada H-1 dan hari jatuh tempo.' });
  r.json({ sisa, ...(await kirimWA({ target: fmtWA(p.wa), pesan: pesanPengingat(p, sisa) })) });
});
// hapus pengajuan (data dummy / sudah lunas): baris database + foto KTP, selfie, tanda tangan + PDF ikut dihapus permanen
app.post('/api/admin/:id/hapus', auth, (q, r) => {
  try {
    const p = db.prepare('select * from pengajuan where id = ?').get(q.params.id);
    if (!p) return r.status(404).json({ error: 'Pengajuan tidak ditemukan.' });
    db.transaction(() => {
      db.prepare('delete from pengingat where pengajuan_id = ?').run(p.id);
      db.prepare('delete from pembayaran where pengajuan_id = ?').run(p.id);
      db.prepare('delete from pengajuan where id = ?').run(p.id);
    })();
    const buang = (sub, n) => { if (n) try { fs.unlinkSync(path.join(DATA, sub, path.basename(String(n)))); } catch (e) {} };
    ['foto_ktp', 'foto_selfie', 'tanda_tangan'].forEach(k => buang('uploads', p[k]));
    buang('pdf', p.pdf || (p.pdf_token ? p.pdf_token + '.pdf' : ''));
    console.log(`Admin ${q.admin.username} menghapus pengajuan ${p.kode} (${p.nama}, status ${p.status})`);
    r.json({ ok: true });
  } catch (e) { console.error('Hapus gagal:', e.message); r.status(500).json({ error: 'Gagal menghapus: ' + e.message }); }
});
app.post('/api/admin/:id/kirim-ulang', auth, async (q, r) => r.json(await kirimWAPengajuan(q.params.id)));
// Tes pengiriman: kirim PDF contoh ke nomor WA yang diisi admin; hasilnya menampilkan alasan jika gagal
app.post('/api/admin/tes-kirim', auth, async (q, r) => {
  const wa = String(q.body.wa || '').trim();
  const buf = await new Promise(ok => { const d = new PDFDocument(), c = []; d.on('data', x => c.push(x)); d.on('end', () => ok(Buffer.concat(c))); d.fontSize(14).text('Tes pengiriman DanaEmergency'); d.moveDown().fontSize(11).text('Jika kamu menerima file ini, lampiran PDF WhatsApp berfungsi.\n' + tglTeks(sekarangWIB())); d.end(); });
  const hasil = { baseUrlPublik: urlPublik, fonnteToken: !!E.FONNTE_TOKEN };
  if (wa) hasil.wa = await kirimWA({ target: fmtWA(wa), pesan: 'Tes pengiriman DanaEmergency. Jika file PDF terlampir bisa dibuka, lampiran WhatsApp sudah berfungsi.', file: { buf, nama: 'Tes-DanaEmergency.pdf' }, link: '' });
  r.json(hasil);
});



app.use(express.static(path.join(__dirname, 'public')));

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
