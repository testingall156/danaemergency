// CAPTCHA buatan sendiri (tanpa layanan pihak ketiga, jadi data pengunjung tidak keluar ke mana-mana).
// - gambar SVG berisi 5 karakter acak yang diputar/dimiringkan + garis dan titik pengganggu
// - jawaban TIDAK pernah dikirim ke browser; server hanya menyimpan hash-nya
// - sekali pakai, kedaluwarsa 5 menit, maksimal 3 kali salah per kode
const crypto = require('crypto');
const ALFABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // tanpa I, O, 0, 1 agar tidak membingungkan
const angka = (v, d) => (v === undefined || v === '' || isNaN(+v) ? d : +v);
const TTL = angka(process.env.CAPTCHA_TTL_DETIK, 300) * 1000, MIN_MS = angka(process.env.CAPTCHA_MIN_MS, 2000), MAKS_SALAH = 3, MAKS_SIMPAN = 5000;
const GARAM = crypto.randomBytes(16), toko = new Map();
const r = (a, b) => crypto.randomInt(a, b + 1);
const hash = t => crypto.createHash('sha256').update(GARAM).update(String(t).trim().toLowerCase()).digest();

function gambar(teks) {
  const W = 190, H = 64, w = ['#7a2e4f', '#9b1c31', '#2f5d8a', '#2d6a4f', '#8a5a00', '#5b2a86'];
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#fff7f3"/>`;
  for (let i = 0; i < 5; i++)   // kurva pengganggu di belakang huruf
    s += `<path d="M${r(0, 30)} ${r(5, 58)} C ${r(40, 80)} ${r(0, 64)}, ${r(100, 140)} ${r(0, 64)}, ${r(160, 190)} ${r(5, 58)}" stroke="${w[r(0, 5)]}" stroke-opacity=".35" stroke-width="${(r(8, 16) / 10).toFixed(1)}" fill="none"/>`;
  [...teks].forEach((c, i) => {
    const x = 12 + i * 34 + r(-2, 2), y = 43 + r(-5, 5), rot = r(-24, 24), sk = r(-12, 12), fs = r(29, 35);
    s += `<text x="${x}" y="${y}" font-family="Verdana,Arial,sans-serif" font-size="${fs}" font-weight="700" fill="${w[r(0, 5)]}" transform="rotate(${rot} ${x} ${y}) skewX(${sk})">${c}</text>`;
  });
  for (let i = 0; i < 3; i++)   // garis di atas huruf
    s += `<line x1="${r(0, 40)}" y1="${r(8, 56)}" x2="${r(150, 190)}" y2="${r(8, 56)}" stroke="${w[r(0, 5)]}" stroke-opacity=".45" stroke-width="1.2"/>`;
  for (let i = 0; i < 45; i++) s += `<circle cx="${r(0, W)}" cy="${r(0, H)}" r="${(r(5, 12) / 10).toFixed(1)}" fill="${w[r(0, 5)]}" fill-opacity=".5"/>`;
  return s + '</svg>';
}

function baru() {
  const teks = Array.from({ length: 5 }, () => ALFABET[r(0, ALFABET.length - 1)]).join('');
  const id = crypto.randomBytes(16).toString('hex');
  if (toko.size >= MAKS_SIMPAN) toko.delete(toko.keys().next().value);   // cegah memori penuh karena diserbu
  toko.set(id, { h: hash(teks), exp: Date.now() + TTL, lahir: Date.now(), salah: 0 });
  return { id, svg: gambar(teks), teks };   // 'teks' hanya untuk pengujian, tidak dikirim ke browser oleh server.js
}

// null = benar; selain itu: 'kedaluwarsa' | 'salah'
function cek(id, jawab) {
  const e = toko.get(String(id || ''));
  if (!e) return 'kedaluwarsa';
  if (Date.now() > e.exp) { toko.delete(id); return 'kedaluwarsa'; }
  e.salah++;
  const benar = Date.now() - e.lahir >= MIN_MS && crypto.timingSafeEqual(hash(jawab), e.h);   // terlalu cepat = bot
  if (benar) { toko.delete(id); return null; }
  if (e.salah >= MAKS_SALAH) toko.delete(id);
  return 'salah';
}
setInterval(() => { const n = Date.now(); for (const [k, v] of toko) if (n > v.exp) toko.delete(k); }, 60e3).unref();
module.exports = { baru, cek, _ukuran: () => toko.size };
