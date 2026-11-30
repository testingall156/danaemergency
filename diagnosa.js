// Diagnosa masalah di komputer ini:  npm run diagnosa
// Memeriksa (1) kenapa BACKUP_PASS / isi .env tidak terbaca, (2) kenapa pengajuan "Gagal kirim: Terjadi kesalahan server".
// Aman dijalankan kapan saja: tidak mengubah data (hanya berkas percobaan kecil yang langsung dihapus) dan TIDAK menampilkan isi rahasia apa pun.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), http = require('http');
const sebelum = { ...process.env };   // nilai yang sudah ada dari Windows/sistem SEBELUM .env dibaca
require('./env');
const E = process.env, DATA = E.DATA_DIR || path.join(__dirname, 'data');
let bad = 0, warn = 0;
const ok = t => console.log('  ✔ ' + t), tdk = (t, s) => { bad++; console.log('  ✖ ' + t + (s ? '\n      → ' + s : '')); }, per = (t, s) => { warn++; console.log('  ⚠ ' + t + (s ? '\n      → ' + s : '')); };
const judul = t => console.log('\n' + t);
console.log('Diagnosa DanaEmergency\nFolder proyek: ' + __dirname);

// ---------------------------------------------------------------- 1. .env
judul('1. File .env dan BACKUP_PASS');
const envPath = path.join(__dirname, '.env');
for (const salah of ['.env.txt', '.env.example.txt', 'env', 'env.txt']) if (fs.existsSync(path.join(__dirname, salah)) && salah !== 'env') per('Ada file "' + salah + '"', salah.endsWith('.txt') ? 'Notepad sering menambahkan .txt. Nama file harus persis ".env" (tanpa .txt). Di File Explorer aktifkan View > Show > File name extensions.' : '');
if (!fs.existsSync(envPath)) tdk('File .env tidak ada di folder proyek', 'Salin .env.example menjadi .env (persis bernama ".env") di folder: ' + __dirname);
else {
  const raw = fs.readFileSync(envPath), teks = raw.toString('utf8');
  ok('File .env ditemukan (' + raw.length + ' byte)' + (raw[0] === 0xEF && raw[1] === 0xBB ? ', berformat UTF-8 BOM (aman, sudah ditangani)' : ''));
  if (raw[0] === 0xFF || raw[0] === 0xFE) tdk('File .env disimpan sebagai UTF-16', 'Simpan ulang sebagai UTF-8 (Notepad: Save As > Encoding: UTF-8).');
  const baris = teks.split(/\r?\n/).map((l, i) => ({ l, n: i + 1 }));
  const mirip = baris.filter(x => /backup[\s_-]*pass/i.test(x.l));
  if (!mirip.length) tdk('Tidak ada baris BACKUP_PASS sama sekali di .env', 'Tambahkan satu baris persis seperti ini (tanpa spasi di depan, tanpa tanda #):\n        BACKUP_PASS=kata-sandi-panjang-minimal-12-karakter');
  else {
    const aktif = [];
    for (const { l, n } of mirip) {
      if (/^\s*#/.test(l)) { per('Baris ' + n + ' diawali tanda # sehingga dianggap komentar dan DIABAIKAN', 'Hapus tanda # di depan baris itu.'); continue; }
      const nm = /^\s*([^=\s]+)\s*=/.exec(l);
      if (nm && nm[1] !== 'BACKUP_PASS') { tdk('Baris ' + n + ' memakai nama "' + nm[1] + '", bukan BACKUP_PASS', 'Nama harus persis BACKUP_PASS (huruf besar, garis bawah _, bukan strip -).'); continue; }
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(l);
      if (!m) { tdk('Baris ' + n + ' tidak berbentuk NAMA=nilai', 'Pastikan ada tanda "=" dan tidak ada karakter aneh di depan nama.'); continue; }
      if (m[1] !== 'BACKUP_PASS') { tdk('Baris ' + n + ' memakai nama "' + m[1] + '", bukan BACKUP_PASS', 'Nama harus persis BACKUP_PASS (huruf besar, garis bawah, bukan strip).'); continue; }
      aktif.push({ n, kosong: m[2] === '' });
    }
    if (!aktif.length && mirip.every(x => /^\s*#/.test(x.l))) tdk('Semua baris BACKUP_PASS di .env berupa komentar (diawali #), jadi tidak ada yang aktif', 'Tambahkan satu baris tanpa # di depan: BACKUP_PASS=kata-sandi-panjang-minimal-12-karakter');
    if (aktif.length > 1) per('BACKUP_PASS muncul ' + aktif.length + ' kali (baris ' + aktif.map(a => a.n).join(', ') + ')', 'Sisakan hanya SATU baris. Versi terbaru memakai baris yang paling akhir, tetapi lebih rapi jika hanya satu.');
    if (aktif.length) {
      const p = E.BACKUP_PASS || '';
      if (sebelum.BACKUP_PASS !== undefined && sebelum.BACKUP_PASS !== p) tdk('BACKUP_PASS sudah diset di Windows (Environment Variables) sehingga isi .env diabaikan', 'Hapus variabel BACKUP_PASS di Windows (Settings > cari "environment variables"), atau tutup lalu buka ulang terminal.');
      else if (sebelum.BACKUP_PASS !== undefined) per('BACKUP_PASS berasal dari Environment Variables Windows, bukan dari .env', 'Boleh dipakai, tetapi jika nanti mengubah .env perubahan itu tidak berlaku.');
      if (!p) tdk('Baris BACKUP_PASS ada tetapi nilainya KOSONG', 'Isi setelah tanda =, misalnya BACKUP_PASS=abcdEFGH1234xyz');
      else if (p.length < 12) tdk('BACKUP_PASS terbaca tetapi hanya ' + p.length + ' karakter (minimal 12)', 'Pakai kata sandi yang lebih panjang.');
      else ok('BACKUP_PASS terbaca, panjang ' + p.length + ' karakter' + (E.ADMIN_PASS && p === E.ADMIN_PASS ? ' — TAPI sama dengan ADMIN_PASS (tidak boleh)' : ''));
      if (p && E.ADMIN_PASS && p === E.ADMIN_PASS) tdk('BACKUP_PASS sama dengan password admin', 'Pakai kata sandi yang berbeda.');
      if (/^\s*BACKUP_PASS\s*=.*\s#/m.test(teks) && !/^\s*BACKUP_PASS\s*=\s*(['"]).*\1/m.test(teks)) per('Ada " #" di baris BACKUP_PASS: bagian setelahnya dianggap catatan dan dibuang', 'Bila " #" memang bagian dari kata sandi, apit seluruh nilai dengan tanda kutip: BACKUP_PASS="..."');
    }
  }
  // kunci penting lain
  /^[0-9a-f]{64}$/i.test(E.DATA_KEY || '') ? ok('DATA_KEY terbaca (64 karakter heksadesimal)') : per('DATA_KEY tidak terbaca / formatnya bukan 64 heksadesimal', 'Server memakai data/.kunci-enkripsi bila ada. Lihat npm run periksa.');
  E.BACKUP_OTOMATIS === '0' && per('BACKUP_OTOMATIS=0: cadangan otomatis sengaja dimatikan');
}

// ---------------------------------------------------------------- 2. kelengkapan update
judul('2. Apakah semua file update sudah terpasang?');
const wajib = ['cadangan-lib.js', 'cadangan-otomatis.js', 'uji-otomatis.js', 'diagnosa.js', 'env.js', 'kripto.js', 'server.js', 'admin.html'];
const hilang = wajib.filter(f => !fs.existsSync(path.join(__dirname, f)));
hilang.length ? tdk('File belum ada: ' + hilang.join(', '), 'Ekstrak danaemergency-update.zip SELURUHNYA ke folder proyek dan pilih Replace/Timpa untuk semua file.') : ok('Semua file update ada');
const cekIsi = (f, kata, ket) => { try { fs.readFileSync(path.join(__dirname, f), 'utf8').includes(kata) ? ok(f + ': ' + ket) : tdk(f + ' masih VERSI LAMA (' + ket + ' belum ada)', 'Timpa file ' + f + ' dari zip terbaru.'); } catch (e) {} };
cekIsi('server.js', 'suratPerjanjian', 'surat perjanjian dibuat server'); cekIsi('server.js', 'cadangan-otomatis', 'cadangan otomatis terpasang');
cekIsi('server.js', 'api/admin/versi', 'auto-refresh terpasang'); cekIsi('kripto.js', 'const ganti', 'penulisan berkas tahan terkunci (Windows)');
cekIsi('admin.html', 'api/admin/versi', 'panel admin dengan auto-refresh');
if (/(^|[\\/])(downloads|desktop|onedrive|documents)([\\/]|$)/i.test(__dirname) || /one\s?drive|google drive|dropbox/i.test(__dirname)) per('Folder proyek berada di Downloads/Desktop/OneDrive/Documents', 'Folder seperti ini disinkronkan/dipindai terus-menerus sehingga berkas sering terkunci. Pindahkan ke C:\\danaemergency.');

// ---------------------------------------------------------------- 3. server yang sedang berjalan
judul('3. Server yang sedang berjalan di komputer ini');
const PORT = +E.PORT || 3000;
const tanya = new Promise(res => { const q = http.get({ host: '127.0.0.1', port: PORT, path: '/api/admin/versi', timeout: 3000 }, r => { r.resume(); res(r.statusCode); }); q.on('error', () => res(0)); q.on('timeout', () => { q.destroy(); res(-1); }); });

// ---------------------------------------------------------------- 4. folder data bisa ditulis (uji persis seperti saat menyimpan pengajuan)
function ujiTulis() {
  judul('4. Menyimpan berkas di folder data (penyebab paling umum "Gagal kirim" di Windows)');
  for (const sub of ['', 'uploads', 'pdf']) {
    const d = path.join(DATA, sub), nama = (sub || 'data') + '/';
    try {
      fs.mkdirSync(d, { recursive: true });
      const t = path.join(d, 'probe-' + crypto.randomBytes(4).toString('hex') + '.tmp'), f = t.replace(/\.tmp$/, '.probe');
      fs.writeFileSync(t, Buffer.alloc(2048, 1)); fs.renameSync(t, f);
      if (fs.readFileSync(f).length !== 2048) throw new Error('isi berkas berubah setelah ditulis');
      fs.unlinkSync(f); ok('Folder ' + nama + ': tulis, ganti nama, baca, hapus — lancar');
    } catch (e) {
      tdk('Folder ' + nama + ' GAGAL: ' + (e.code || e.message), /EPERM|EBUSY|EACCES/.test(e.code || '') ? 'Berkas terkunci/ditolak. Tutup antivirus real-time untuk folder ini (atau kecualikan folder proyek), tutup OneDrive/Explorer yang membuka folder data, dan pindahkan proyek ke C:\\danaemergency.' : (e.code === 'ENOSPC' ? 'Disk penuh.' : 'Periksa izin folder: ' + d));
    }
  }
}

// ---------------------------------------------------------------- 5. database
function ujiDb() {
  judul('5. Database');
  const file = path.join(DATA, 'db.sqlite');
  if (!fs.existsSync(file)) return per('data/db.sqlite belum ada', 'Akan dibuat saat npm start pertama kali.');
  let Database; try { Database = require('better-sqlite3'); } catch (e) { return tdk('better-sqlite3 tidak bisa dimuat: ' + e.message.split('\n')[0], 'Jalankan: npm install (hapus folder node_modules lebih dulu bila folder ini disalin dari komputer/OS lain).'); }
  try {
    const db = new Database(file); db.exec('pragma busy_timeout = 3000');
    db.exec('begin immediate'); db.exec('rollback'); ok('Database bisa ditulis (tidak sedang dikunci program lain)');
    const kolom = new Set(db.prepare('pragma table_info(pengajuan)').all().map(c => c.name));
    const perlu = 'kode nama nik email wa kontak1_nama kontak1_telp kontak2_nama kontak2_telp alamat_rumah gmaps_rumah alamat_kerja gmaps_kerja jumlah tenor foto_ktp foto_selfie tanda_tangan pdf_token dibuat pdf'.split(' ');
    const kurang = perlu.filter(k => !kolom.has(k));
    kurang.length ? tdk('Tabel pengajuan kekurangan kolom: ' + kurang.join(', '), 'Jalankan npm start sekali agar server memperbarui struktur database, lalu coba lagi.') : ok('Struktur tabel pengajuan lengkap');
    db.close();
  } catch (e) { tdk('Database bermasalah: ' + (e.code || e.message), /BUSY|locked/i.test(e.code + e.message) ? 'File db.sqlite sedang dipakai program lain. Tutup DB Browser/ekstensi SQLite dan matikan server lama: taskkill /F /IM node.exe' : ''); }
}

// ---------------------------------------------------------------- 6. kunci enkripsi + 7. pembuat PDF
function ujiKripto() {
  judul('6. Enkripsi');
  const adaKunci = /^[0-9a-f]{64}$/i.test(E.DATA_KEY || '') || fs.existsSync(path.join(DATA, '.kunci-enkripsi'));
  if (!adaKunci) return per('Belum ada kunci enkripsi (akan dibuat saat npm start pertama)');
  try {
    const K = require('./kripto').init(DATA, E), x = 'Nama Uji ' + crypto.randomBytes(3).toString('hex');
    const c = K.encT(x); K.decT(c) === x ? ok('Enkripsi/dekripsi teks berfungsi dengan kunci saat ini') : tdk('Hasil dekripsi tidak cocok');
    const b = Buffer.from('uji'); K.decF && K.decF(K.encF(b)).equals(b) ? ok('Enkripsi/dekripsi berkas berfungsi') : K.decF || ok('Enkripsi berkas tersedia');
    try { const db = new (require('better-sqlite3'))(path.join(DATA, 'db.sqlite'), { readonly: true }); const r = db.prepare('select nama from pengajuan where nama is not null limit 1').get(); if (r && /^enc1:/.test(r.nama)) { try { K.decT(r.nama); ok('Kunci ini COCOK dengan data yang sudah tersimpan'); } catch (e) { tdk('Kunci enkripsi TIDAK cocok dengan data di database', 'DATA_KEY di .env berbeda dengan kunci yang dipakai saat data dienkripsi. Pulihkan kunci yang benar (data/.kunci-enkripsi lama atau DATA_KEY yang dulu).'); } } db.close(); } catch (e) {}
  } catch (e) { tdk('Modul enkripsi gagal: ' + e.message.split('\n')[0], 'Periksa DATA_KEY di .env (harus 64 karakter heksadesimal).'); }
}
function ujiPdf() {
  judul('7. Pembuat PDF');
  return new Promise(res => {
    try {
      const PDFDocument = require('pdfkit'), doc = new PDFDocument({ margin: 60 }), p = [];
      doc.on('data', c => p.push(c)); doc.on('error', e => { tdk('PDF gagal dibuat: ' + e.message, 'Jalankan: npm install (hapus node_modules bila disalin dari komputer lain).'); res(); });
      doc.on('end', () => { Buffer.concat(p).subarray(0, 4).toString() === '%PDF' ? ok('PDF berhasil dibuat di memori') : tdk('Keluaran PDF tidak valid'); res(); });
      doc.font('Helvetica-Bold').fontSize(12).text('Uji PDF'); doc.end();
    } catch (e) { tdk('pdfkit tidak bisa dipakai: ' + e.message.split('\n')[0], 'Jalankan: npm install'); res(); }
  });
}

(async () => {
  const s = await tanya;
  if (s === 0) ok('Tidak ada server yang berjalan di port ' + PORT + ' (wajar bila belum npm start)');
  else if (s === -1) per('Port ' + PORT + ' menjawab tetapi sangat lambat');
  else if (s === 401) ok('Server di port ' + PORT + ' menjalankan KODE BARU');
  else tdk('Server di port ' + PORT + ' masih menjalankan KODE LAMA (jawaban ' + s + ')', 'Ada proses lama yang belum dimatikan, sehingga perbaikan tidak terpakai. Jalankan: taskkill /F /IM node.exe lalu npm start lagi.');
  ujiTulis(); ujiDb(); ujiKripto(); await ujiPdf();
  console.log('\nHasil: ' + bad + ' masalah, ' + warn + ' perlu perhatian.' + (bad ? '\nPerbaiki yang bertanda ✖ dari atas ke bawah, lalu jalankan npm run diagnosa lagi.' : '\nTidak ada masalah ditemukan di komputer ini. Jalankan npm start, coba kirim pengajuan: bila masih gagal, layar form sekarang menampilkan penyebab di dalam tanda [ ], dan terminal mencetak "!! PENGAJUAN GAGAL DISIMPAN".'));
  process.exit(bad ? 1 : 0);
})();
