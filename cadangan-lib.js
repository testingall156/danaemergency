// Pembuat cadangan TERENKRIPSI (AES-256-GCM, kunci dari kata sandi lewat scrypt, isi di-gzip).
// Dipakai oleh `npm run cadangan` (cadangan.js) dan cadangan otomatis di server (cadangan-otomatis.js).
// Format file .debk TIDAK berubah, jadi cadangan lama tetap bisa dipulihkan dengan `npm run cadangan -- --pulihkan`.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const Database = require('better-sqlite3');
const MAGIC = Buffer.from('DEBK1');
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

const kunciDari = (p, salt) => crypto.scryptSync(p, salt, 32, SCRYPT);                       // dipakai saat memulihkan
const kunciAsync = (p, salt) => new Promise((ok, no) => crypto.scrypt(p, salt, 32, SCRYPT, (e, k) => e ? no(e) : ok(k)));   // tidak memblokir server

// Stempel waktu WIB: YYYYMMDD-HHMMSS
const stempelWIB = (t = Date.now()) => { const s = new Date(t + 7 * 3600e3).toISOString(); return s.slice(0, 10).replace(/-/g, '') + '-' + s.slice(11, 19).replace(/:/g, ''); };
// jenis: '' (manual) | 'harian' | 'pengajuan'
const namaFile = (jenis, t) => `danaemergency-${jenis ? jenis + '-' : ''}${stempelWIB(t)}.debk`;
const polaJenis = jenis => new RegExp(`^danaemergency-${jenis ? jenis + '-' : ''}\\d{8}-\\d{6}\\.debk$`);

async function buat({ dataDir, tujuan, pass, jenis = '', db }) {
  fs.mkdirSync(tujuan, { recursive: true, mode: 0o700 });
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', await kunciAsync(pass, salt), iv);
  const file = path.join(tujuan, namaFile(jenis)), tmp = file + '.tmp';
  // salinan sementara database ditaruh di folder tujuan (izin 700), bukan di /tmp yang bisa dibaca user lain
  const tmpDb = path.join(tujuan, '.tmp-' + crypto.randomBytes(6).toString('hex') + '.sqlite');
  const bersih = () => { for (const f of [tmpDb, tmp]) try { fs.unlinkSync(f); } catch (e) {} };
  try {
    const sumber = db || new Database(path.join(dataDir, 'db.sqlite'));
    try { if (!db) sumber.exec('pragma busy_timeout = 8000'); sumber.exec(`vacuum into '${tmpDb.replace(/'/g, "''")}'`); }   // salinan konsisten walau server sedang jalan
    finally { if (!db) sumber.close(); }
    try { fs.chmodSync(tmpDb, 0o600); } catch (e) {}
    const t = new Database(tmpDb); t.exec('delete from sesi'); t.close();   // sesi login tidak perlu dicadangkan

    const gz = zlib.createGzip(), out = fs.createWriteStream(tmp, { mode: 0o600 });
    const selesai = new Promise((ok, gagal) => { c.on('end', () => { out.write(c.getAuthTag()); out.end(); }); out.on('finish', ok); [gz, c, out].forEach(s => s.on('error', gagal)); });
    out.write(Buffer.concat([MAGIC, salt, iv])); gz.pipe(c); c.pipe(out, { end: false });
    const w = b => new Promise(ok => gz.write(b) ? ok() : gz.once('drain', ok));
    let n = 0;
    const tambah = async (nama, isi) => { const nm = Buffer.from(nama), h = Buffer.alloc(6); h.writeUInt16BE(nm.length, 0); h.writeUInt32BE(isi.length, 2); await w(Buffer.concat([h, nm])); await w(isi); n++; };
    await tambah('db.sqlite', await fs.promises.readFile(tmpDb)); fs.unlinkSync(tmpDb);
    for (const sub of ['uploads', 'pdf']) {
      const d = path.join(dataDir, sub); if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d)) {
        if (f.endsWith('.tmp')) continue;
        let isi; try { isi = await fs.promises.readFile(path.join(d, f)); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }   // berkas dihapus admin saat cadangan berjalan: lewati
        await tambah(sub + '/' + f, isi);
      }
    }
    gz.end(); await selesai;
    fs.renameSync(tmp, file);   // baru tampil sebagai .debk setelah selesai utuh
    return { file, nama: path.basename(file), n, bytes: fs.statSync(file).size };
  } catch (e) { bersih(); throw e; }
}

// Simpan hanya `simpan` cadangan terbaru untuk jenis itu; yang lebih lama dihapus.
function pangkas(folder, jenis, simpan) {
  const re = polaJenis(jenis), lama = fs.readdirSync(folder).filter(f => re.test(f)).sort(), hapus = lama.slice(0, Math.max(0, lama.length - simpan));
  for (const f of hapus) fs.unlinkSync(path.join(folder, f));
  return hapus;
}

module.exports = { MAGIC, kunciDari, stempelWIB, namaFile, polaJenis, buat, pangkas };
