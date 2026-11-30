// Uji otomatis: npm run uji   (butuh ~45 detik)
// Berjalan di folder SEMENTARA dengan kunci uji sendiri: data asli, .env, dan cadangan asli Anda tidak disentuh dan tidak ada WhatsApp/email terkirim.
const P = __dirname + '/', os = require('os'), path = require('path'), fsx = require('fs');
const TMP = fsx.mkdtempSync(path.join(os.tmpdir(), 'de-uji-')), PORT = process.env.UJI_PORT || '3911';
Object.assign(process.env, { PORT, DATA_DIR: TMP + '/data', BACKUP_DIR: TMP + '/cad', BACKUP_SALIN_KE: '', FONNTE_TOKEN: '', SMTP_USER: '', SMTP_PASS: '', BACKUP_OTOMATIS: '1',
  BACKUP_PASS: 'Cadangan-Uji-Panjang-77!', ADMIN_USER: 'admin', ADMIN_PASS: 'Zx9!kLm2#pQ7vRt', NODE_ENV: 'production', BASE_URL: 'http://localhost:' + PORT, SESI_IDLE_MENIT: '0.05', DATA_KEY: 'ab'.repeat(32), TRUST_PROXY: '' });
delete process.env.TRUST_PROXY;
fsx.mkdirSync(TMP + '/data', { recursive: true });
const cap = require(P + 'captcha'), asli = cap.baru, jawab = {};
cap.baru = () => { const c = asli(); jawab[c.id] = c.teks; return c; };
require(P + 'server.js');
const fs = require('fs'), U = 'http://localhost:' + PORT, tunggu = ms => new Promise(r => setTimeout(r, ms));
const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(400, 7)]).toString('base64');
const img = 'data:image/png;base64,' + png;
let gagal = 0; const cek = (nama, ok, info = '') => { console.log((ok ? 'LULUS ' : 'GAGAL ') + nama + (info ? '  [' + info + ']' : '')); if (!ok) gagal++; };
async function ajukan(ubah = {}, capOk = true) {
  const c = await (await fetch(U + '/api/captcha')).json(); await tunggu(2100);
  const b = { nama: 'Budi Uji', nik: '3171234567890001', wa: '081234567890', kontak1_nama: 'A', kontak1_telp: '081111111111', kontak2_nama: 'B', kontak2_telp: '082222222222',
    alamat_rumah: 'Jl. Uji No. 1 Jakarta', gmaps_rumah: 'https://www.google.com/maps?q=-6.2,106.8', alamat_kerja: 'Jl. Kerja No. 2', gmaps_kerja: 'https://www.google.com/maps?q=-6.21,106.81',
    jumlah: '100000', tenor: '14', foto_ktp: img, foto_selfie: img, tanda_tangan: img, captcha_id: c.id, captcha: jawab[c.id], surat: 'SURAT PALSU: TIDAK ADA DENDA', ...ubah };
  const r = await fetch(U + '/api/ajukan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { s: r.status, j: await r.json() };
}
(async () => {
  await tunggu(1500);
  // --- validasi server
  for (const [nama, ubah] of [['jumlah negatif', { jumlah: '-5000' }], ['jumlah pecahan', { jumlah: '60000.5' }], ['jumlah teks', { jumlah: 'abc' }], ['tenor 0', { tenor: '0' }], ['tenor 9999', { tenor: '9999' }], ['nama objek', { nama: { a: 1 } }], ['nama 5000 huruf', { nama: 'x'.repeat(5000) }], ['wa aneh', { wa: '<script>alert(1)</script>' }], ['email salah', { email: 'bukan-email' }]]) {
    const r = await ajukan(ubah); cek('tolak ' + nama, r.s === 400, r.j.error);
  }
  cek('belum ada cadangan dari pengajuan ditolak', !fs.existsSync('' + TMP + '/cad') || !fs.readdirSync('' + TMP + '/cad').some(f => f.includes('pengajuan')));
  // --- pengajuan sah -> cadangan otomatis
  const r1 = await ajukan(); cek('pengajuan sah diterima', r1.s === 200 && r1.j.ok, r1.j.kode);
  await tunggu(2500);
  let f = fs.readdirSync('' + TMP + '/cad'); console.log('   isi folder cadangan:', f);
  cek('cadangan "pengajuan" #1 dibuat', f.filter(x => /^danaemergency-pengajuan-\d{8}-\d{6}\.debk$/.test(x)).length >= 1);
  cek('tidak ada sisa .tmp', !f.some(x => x.includes('.tmp')));
  // --- 3 pengajuan beruntun: cadangan jalan satu-satu dan yang terakhir memuat semuanya
  const hasil = await Promise.all([ajukan(), ajukan(), ajukan()]); cek('3 pengajuan beruntun diterima', hasil.every(x => x.s === 200));
  await tunggu(4000);
  f = fs.readdirSync('' + TMP + '/cad'); console.log('   isi folder cadangan:', f);
  cek('tidak ada .tmp setelah beruntun', !f.some(x => x.includes('.tmp')));
  // --- masuk admin
  const lg = await fetch(U + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASS }) });
  const ck = lg.headers.get('set-cookie').split(';')[0]; cek('login admin', lg.status === 200);
  const H = { Cookie: ck };
  const v1 = await (await fetch(U + '/api/admin/versi', { headers: H })).json(); console.log('   versi:', JSON.stringify(v1));
  cek('versi memuat status cadangan aktif', v1.cadangan.aktif && !!v1.cadangan.pengajuan && !v1.cadangan.galat);
  const v1b = await (await fetch(U + '/api/admin/versi', { headers: H })).json(); cek('versi stabil bila tidak ada perubahan', v1.v === v1b.v);
  const list = await (await fetch(U + '/api/admin/list?auto=1', { headers: H })).json();
  cek('daftar terbaca & terdekripsi', list.length === 4 && list[0].nama === 'Budi Uji');
  const log0 = await (await fetch(U + '/api/admin/audit', { headers: H })).json();
  cek('list?auto=1 tidak menulis log buka_daftar', !log0.some(x => x.aksi === 'buka_daftar'));
  // --- perubahan admin menaikkan versi
  const b = await fetch(U + '/api/admin/' + list[0].id + '/bunga', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ persen: 10 }) });
  const v2 = await (await fetch(U + '/api/admin/versi', { headers: H })).json(); cek('aksi admin menaikkan versi', b.status === 200 && v2.v !== v1.v);
  // --- PDF memakai teks server, bukan teks palsu dari klien
  const pdf = fs.readdirSync('' + TMP + '/data/pdf')[0]; const K = require(P + 'kripto').init('' + TMP + '/data', process.env);
  const txt = K.bacaFile('' + TMP + '/data/pdf/' + pdf).toString('latin1');
  cek('PDF ada (terenkripsi di disk)', K.isEncF(fs.readFileSync('' + TMP + '/data/pdf/' + pdf)));
  cek('teks palsu dari klien tidak masuk surat', !/SURAT PALSU/.test(txt));
  // --- sesi: polling tidak memperpanjang batas tidak aktif (idle diset 3 detik)
  const l2 = await fetch(U + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASS }) });
  const H2 = { Cookie: l2.headers.get('set-cookie').split(';')[0] };
  for (let i = 0; i < 4; i++) { await tunggu(1000); await fetch(U + '/api/admin/versi', { headers: H2 }); }   // 4 detik polling
  const sesudah = await fetch(U + '/api/admin/versi', { headers: H2 }); cek('polling TIDAK menjaga sesi tetap hidup (401 setelah idle)', sesudah.status === 401, 'status ' + sesudah.status);
  const l3 = await fetch(U + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASS }) });
  const H3 = { Cookie: l3.headers.get('set-cookie').split(';')[0] };
  for (let i = 0; i < 4; i++) { await tunggu(1000); await fetch(U + '/api/admin/me', { headers: H3 }); }   // aktivitas nyata
  cek('aktivitas nyata tetap memperpanjang sesi', (await fetch(U + '/api/admin/me', { headers: H3 })).status === 200);
  // --- log audit utuh dan mencatat cadangan
  const l4 = await fetch(U + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASS }) });
  const H4 = { Cookie: l4.headers.get('set-cookie').split(';')[0] };
  const au = await (await fetch(U + '/api/admin/audit', { headers: H4 })).json(), rant = await (await fetch(U + '/api/admin/audit/cek', { headers: H4 })).json();
  cek('log audit mencatat backup_otomatis oleh "sistem"', au.some(x => x.aksi === 'backup_otomatis' && x.admin === 'sistem'));
  cek('rantai log audit tetap utuh', rant.utuh, rant.total + ' baris');
  // --- alamat: titik peta tidak wajib, alamat manual harus lengkap
  const lengkapManual = 'Jalan Salembaran Jaya, RT 002, Kel. Salembaran Jaya, Kec. Kosambi, Kabupaten Tangerang, Banten, 15213';
  const am1 = await ajukan({ gmaps_rumah: '', gmaps_kerja: '', alamat_rumah: lengkapManual, alamat_kerja: 'Gedung Mawar Lt 3, Jl. Raya Kosambi, Kel. Kosambi Timur, Kec. Kosambi, Kab. Tangerang, Banten' });
  cek('alamat manual lengkap TANPA titik peta diterima', am1.s === 200 && am1.j.ok, am1.j.error || am1.j.kode);
  const am2 = await ajukan({ gmaps_rumah: '', alamat_rumah: 'Jl. Mawar 5' }); cek('alamat manual terlalu singkat ditolak', am2.s === 400, am2.j.error);
  const am3 = await ajukan({ gmaps_rumah: 'https://evil.example/maps?q=1,2' }); cek('titik peta palsu/tidak sah ditolak', am3.s === 400, am3.j.error);
  const am4 = await ajukan({ gmaps_rumah: '', gmaps_kerja: '', alamat_rumah: '', alamat_kerja: '' }); cek('alamat kosong ditolak', am4.s === 400, am4.j.error);
  const l5 = await fetch(U + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASS }) });   // sesi uji sengaja pendek (3 detik): login ulang
  const H5 = { Cookie: l5.headers.get('set-cookie').split(';')[0] };
  const daftar = await (await fetch(U + '/api/admin/list?auto=1', { headers: H5 })).json(), manualRow = daftar.find(x => x.alamat_rumah === lengkapManual);
  cek('admin membaca alamat manual (terdekripsi, titik peta kosong)', !!manualRow && manualRow.gmaps_rumah === '' && manualRow.gmaps_kerja === '');
  try { fsx.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
  console.log(gagal ? '\n' + gagal + ' UJI GAGAL: jangan dipasang ke server dulu.' : '\nSEMUA UJI LULUS'); process.exit(gagal ? 1 : 0);
})().catch(e => { console.error('ERROR UJI', e); process.exit(2); });
