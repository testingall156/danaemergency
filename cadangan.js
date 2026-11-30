// Cadangan TERENKRIPSI manual (AES-256-GCM, kunci dari kata sandi cadangan lewat scrypt). Berisi database + semua foto + PDF.
//   npm run cadangan                              buat cadangan ke folder ./cadangan
//   npm run cadangan -- --ke D:\CadanganAman      simpan ke folder lain (disarankan: flashdisk / drive lain / cloud)
//   npm run cadangan -- --pulihkan <file.debk> <folder-tujuan>   buka cadangan ke folder baru (tidak menimpa data yang berjalan)
// Cadangan OTOMATIS (tiap pengajuan baru + tiap hari 00.00 WIB) dijalankan oleh server sendiri: lihat cadangan-otomatis.js dan BACKUP_PASS di .env.
// Kata sandi: isi BACKUP_PASS di lingkungan, atau akan ditanya (tidak tampak saat diketik). Minimal 12 karakter.
// PENTING: kata sandi cadangan HARUS berbeda dari password admin, dan jangan disimpan di folder yang sama dengan cadangan.
// Kunci DATA_KEY (data/.kunci-enkripsi) TIDAK ikut dicadangkan; simpan terpisah.
require('./env');
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib'), readline = require('readline');
const lib = require('./cadangan-lib');
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data'), MAGIC = lib.MAGIC;
const args = process.argv.slice(2);

const tanya = () => new Promise(ok => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl.question('Kata sandi cadangan (tidak tampak saat diketik): ', a => { rl.close(); process.stdout.write('\n'); ok(a); });
  rl._writeToOutput = s => { if (s.includes('Kata sandi')) process.stdout.write(s); };
});
async function sandi() {
  const p = process.env.BACKUP_PASS || await tanya();
  if (!p || p.length < 12) { console.error('Kata sandi cadangan minimal 12 karakter.'); process.exit(1); }
  return p;
}

async function buat() {
  const i = args.indexOf('--ke'), tujuan = path.resolve(i >= 0 && args[i + 1] ? args[i + 1] : path.join(__dirname, 'cadangan'));
  const r = await lib.buat({ dataDir: DATA, tujuan, pass: await sandi(), jenis: '' });
  console.log(`Cadangan terenkripsi dibuat: ${r.file}\n  ${r.n} berkas, ${(r.bytes / 1048576).toFixed(1)} MB`);
  const simpan = +process.env.CADANGAN_SIMPAN || 14;
  for (const f of lib.pangkas(tujuan, '', simpan)) console.log('  cadangan lama dihapus: ' + f + ` (menyimpan ${simpan} terbaru)`);
  console.log('\nSalin file ini ke tempat LAIN (flashdisk / drive lain / cloud). Cadangan di server yang sama tidak menolong bila server rusak atau dicuri.');
}

async function pulihkan() {
  const [f, tujuan] = [args[args.indexOf('--pulihkan') + 1], args[args.indexOf('--pulihkan') + 2]];
  if (!f || !tujuan) { console.error('Pemakaian: npm run cadangan -- --pulihkan <file.debk> <folder-tujuan>'); process.exit(1); }
  const raw = fs.readFileSync(f);
  if (!raw.subarray(0, 5).equals(MAGIC)) { console.error('Bukan file cadangan DanaEmergency.'); process.exit(1); }
  if (fs.existsSync(tujuan) && fs.readdirSync(tujuan).length) { console.error('Folder tujuan harus kosong/baru supaya data yang sedang berjalan tidak tertimpa.'); process.exit(1); }
  const pass = await sandi(), d = crypto.createDecipheriv('aes-256-gcm', lib.kunciDari(pass, raw.subarray(5, 21)), raw.subarray(21, 33));
  d.setAuthTag(raw.subarray(raw.length - 16));
  let isi; try { isi = zlib.gunzipSync(Buffer.concat([d.update(raw.subarray(33, raw.length - 16)), d.final()])); }
  catch (e) { console.error('Gagal membuka: kata sandi salah atau file cadangan rusak/diubah.'); process.exit(1); }
  fs.mkdirSync(path.join(tujuan, 'uploads'), { recursive: true }); fs.mkdirSync(path.join(tujuan, 'pdf'), { recursive: true });
  let o = 0, n = 0;
  while (o < isi.length) {
    const nl = isi.readUInt16BE(o), sz = isi.readUInt32BE(o + 2), nama = isi.toString('utf8', o + 6, o + 6 + nl); o += 6 + nl;
    if (!/^(db\.sqlite|(uploads|pdf)\/[A-Za-z0-9._-]+)$/.test(nama)) { console.error('Nama berkas mencurigakan, dilewati: ' + nama); o += sz; continue; }
    fs.writeFileSync(path.join(tujuan, nama), isi.subarray(o, o + sz), { mode: 0o600 }); o += sz; n++;
  }
  console.log(`Dipulihkan ${n} berkas ke ${path.resolve(tujuan)}.\nUntuk memakainya: hentikan server, lalu salin isi folder itu ke folder data/ (bersama kunci DATA_KEY yang sama), lalu jalankan server.`);
}
(args.includes('--pulihkan') ? pulihkan() : buat()).catch(e => { console.error('Gagal:', e.message); process.exit(1); });
