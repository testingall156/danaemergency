// Cadangan OTOMATIS terenkripsi, dijalankan oleh server sendiri dengan dua mekanisme:
//   1) setiap kali pengajuan baru berhasil disimpan  -> jenis "pengajuan"
//   2) setiap hari pukul 00.00 WIB                   -> jenis "harian"
// Syarat: BACKUP_PASS di .env (min. 12 karakter, BEDA dari password admin). Tanpa itu, cadangan otomatis tidak jalan dan server memberi peringatan.
// Kunci DATA_KEY tidak ikut dicadangkan: simpan terpisah.
const fs = require('fs'), path = require('path');
const lib = require('./cadangan-lib');
const WIB = 7 * 3600e3, HARI_MS = 864e5;

function mulai({ db, DATA, E, catat }) {
  const mati = { pengajuan() {}, status: () => ({ aktif: false }) };
  if (E.BACKUP_OTOMATIS === '0') { console.log('Cadangan otomatis: dimatikan (BACKUP_OTOMATIS=0).'); return mati; }
  const pass = E.BACKUP_PASS || '';
  if (pass.length < 12) {
    console.warn('\n!! CADANGAN OTOMATIS TIDAK AKTIF: ' + (pass ? 'BACKUP_PASS hanya ' + pass.length + ' karakter (minimal 12).' : 'BACKUP_PASS tidak terbaca dari .env (kosong / tidak ada / diberi tanda #).') + '\n!! Jalankan:  npm run diagnosa   untuk melihat penyebab pastinya.\n'); return mati;
  }
  if (E.ADMIN_PASS && pass === E.ADMIN_PASS) { console.warn('\n!! CADANGAN OTOMATIS TIDAK AKTIF: BACKUP_PASS tidak boleh sama dengan password admin.\n'); return mati; }
  const tujuan = path.resolve(E.BACKUP_DIR || path.join(__dirname, 'cadangan')), salinKe = E.BACKUP_SALIN_KE ? path.resolve(E.BACKUP_SALIN_KE) : '';
  const dalam = (induk, anak) => { const r = path.relative(induk, anak); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
  if (dalam(path.join(__dirname, 'public'), tujuan) || (salinKe && dalam(path.join(__dirname, 'public'), salinKe))) {   // folder public dilayani ke internet
    console.warn('\n!! CADANGAN OTOMATIS TIDAK AKTIF: folder cadangan tidak boleh berada di dalam folder public/.\n'); return mati;
  }
  const simpan = { harian: +E.CADANGAN_SIMPAN || 14, pengajuan: +E.CADANGAN_PENGAJUAN_SIMPAN || 50 };
  try {   // folder cadangan tidak bisa dibuat/dibaca: jangan sampai server gagal start, cukup beri peringatan
    fs.mkdirSync(tujuan, { recursive: true, mode: 0o700 });
    for (const f of fs.readdirSync(tujuan)) if (f.endsWith('.tmp') || /^\.tmp-.*\.sqlite$/.test(f)) try { fs.unlinkSync(path.join(tujuan, f)); } catch (e) {}   // sisa cadangan yang terputus (server dimatikan di tengah jalan)
  } catch (e) { console.warn('\n!! CADANGAN OTOMATIS TIDAK AKTIF: folder cadangan (' + tujuan + ') tidak bisa dipakai: ' + e.message + '\n'); return mati; }

  const wibNow = () => Date.now() + WIB, hariIni = () => new Date(wibNow()).toISOString().slice(0, 10).replace(/-/g, '');
  const terakhirDi = jenis => { const re = lib.polaJenis(jenis), f = fs.readdirSync(tujuan).filter(x => re.test(x)).sort().pop(); if (!f) return null; const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.debk$/.exec(f); return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`; };
  const st = { harian: terakhirDi('harian'), pengajuan: terakhirDi('pengajuan'), galat: null };

  // antrean: satu cadangan berjalan pada satu waktu. Pengajuan yang masuk saat cadangan sedang jalan menyebabkan SATU cadangan lagi sesudahnya,
  // sehingga cadangan terakhir selalu memuat pengajuan terbaru, tanpa menumpuk proses.
  const antre = new Set(); let jalan = false, sedang = '';
  const gagalDicatat = {};
  async function proses() {
    if (jalan) return; jalan = true;
    try {
      while (antre.size) {
        const jenis = antre.values().next().value; antre.delete(jenis); sedang = jenis;
        try {
          const r = await lib.buat({ dataDir: DATA, tujuan, pass, jenis, db });
          lib.pangkas(tujuan, jenis, simpan[jenis]);
          let salinan = '';
          if (salinKe) try { fs.mkdirSync(salinKe, { recursive: true, mode: 0o700 }); fs.copyFileSync(r.file, path.join(salinKe, r.nama)); lib.pangkas(salinKe, jenis, simpan[jenis]); salinan = '; salinan ke lokasi kedua OK'; }
          catch (e) { salinan = '; SALINAN KEDUA GAGAL: ' + e.message; console.error('Salinan cadangan ke BACKUP_SALIN_KE gagal:', e.message); }
          st[jenis] = terakhirDi(jenis); st.galat = null;
          console.log(`Cadangan ${jenis}: ${r.nama} (${r.n} berkas, ${(r.bytes / 1048576).toFixed(1)} MB)${salinan}`);
          catat({}, 'backup_otomatis', `${jenis}: ${r.nama} (${r.n} berkas)${salinan}`, 'sistem');
        } catch (e) {
          st.galat = `${jenis}: ${e.message}`; console.error(`Cadangan ${jenis} GAGAL:`, e.message);
          const kunci = hariIni(); if (gagalDicatat[jenis] !== kunci) { gagalDicatat[jenis] = kunci; catat({}, 'backup_gagal', `${jenis}: ${e.message}`, 'sistem'); }
        } finally { sedang = ''; }
      }
    } finally { jalan = false; }
  }
  const picu = jenis => {
    if (jenis === 'harian' && (antre.has('harian') || sedang === 'harian')) return;   // jangan dobel
    antre.add(jenis); setImmediate(proses);
  };

  // (2) tiap hari 00.00 WIB. Pewaktu tepat + pemeriksa tiap 30 menit: bila server mati/komputer tidur saat tengah malam, cadangan hari itu dibuat begitu server hidup lagi.
  const adaHarianHariIni = () => fs.readdirSync(tujuan).some(f => f.startsWith(`danaemergency-harian-${hariIni()}-`) && f.endsWith('.debk'));
  const jadwal = () => setTimeout(() => { picu('harian'); jadwal(); }, HARI_MS - (wibNow() % HARI_MS) + 1000).unref();   // 00.00.01 WIB
  jadwal();
  const periksa = () => { try { if (!adaHarianHariIni()) picu('harian'); } catch (e) {} };
  setTimeout(periksa, 20000).unref(); setInterval(periksa, 30 * 60e3).unref();

  console.log(`Cadangan otomatis: AKTIF (tiap pengajuan baru + tiap hari 00.00 WIB) -> ${tujuan}${salinKe ? ' + salinan ke ' + salinKe : ''}`);
  return {
    pengajuan: () => picu('pengajuan'),   // (1) dipanggil setelah pengajuan baru tersimpan; tidak pernah melempar galat dan tidak menunda respons ke peminjam
    status: () => ({ aktif: true, harian: st.harian, pengajuan: st.pengajuan, galat: st.galat, salinan: !!salinKe })
  };
}
module.exports = { mulai };
