// Enkripsi data saat disimpan (at rest) + 2FA TOTP.
// - Teks (NIK, WA, alamat, dll) dan berkas (foto KTP, selfie, tanda tangan, PDF) dienkripsi AES-256-GCM.
//   GCM juga mendeteksi data yang diubah/dirusak (ada tag autentikasi).
// - Kunci 32 byte diambil dari DATA_KEY di .env (64 karakter hex). Jika kosong, dibuat otomatis di data/.kunci-enkripsi.
//   PENTING: simpan cadangan kunci di tempat TERPISAH dari cadangan database. Tanpa kunci, data tidak bisa dibuka lagi.
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const AWAL_T = 'enc1:', AWAL_F = Buffer.from('DEF1');

function init(DATA, E) {
  let hex = String(E.DATA_KEY || '').trim(), sumber = '.env (DATA_KEY)';
  if (!hex) {
    const f = path.join(DATA, '.kunci-enkripsi'); sumber = f;
    if (fs.existsSync(f)) hex = fs.readFileSync(f, 'utf8').trim();
    else {
      hex = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(f, hex, { mode: 0o600 });
      console.warn('\n!! Kunci enkripsi baru dibuat di: ' + f);
      console.warn('!! Salin isinya ke .env sebagai DATA_KEY=... lalu CADANGKAN di tempat aman, terpisah dari cadangan database.');
      console.warn('!! Jika kunci hilang, data terenkripsi TIDAK bisa dipulihkan.\n');
    }
  }
  if (!/^[0-9a-f]{64}$/i.test(hex)) { console.error('DATA_KEY tidak valid: harus 64 karakter hex (32 byte). Buat dengan: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'); process.exit(1); }
  const KEY = Buffer.from(hex, 'hex');

  const sandi = buf => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv), ct = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]); };
  const buka = buf => { const d = crypto.createDecipheriv('aes-256-gcm', KEY, buf.subarray(0, 12)); d.setAuthTag(buf.subarray(12, 28)); return Buffer.concat([d.update(buf.subarray(28)), d.final()]); };

  const encT = t => (t == null || t === '' || String(t).startsWith(AWAL_T)) ? t : AWAL_T + sandi(Buffer.from(String(t), 'utf8')).toString('base64');
  const decT = t => { if (typeof t !== 'string' || !t.startsWith(AWAL_T)) return t; return buka(Buffer.from(t.slice(AWAL_T.length), 'base64')).toString('utf8'); };
  const isEncF = b => b.length > 28 && b.subarray(0, 4).equals(AWAL_F);
  const encF = b => Buffer.concat([AWAL_F, sandi(b)]);
  const decF = b => isEncF(b) ? buka(b.subarray(4)) : b;   // berkas lama (belum terenkripsi) tetap bisa dibaca
  const bacaFile = f => decF(fs.readFileSync(f));
  // Windows: antivirus / OneDrive / Explorer kadang mengunci berkas sesaat sehingga rename gagal (EPERM/EBUSY). Coba ulang, lalu tulis langsung bila tetap terkunci.
  const tidur = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const ganti = (a, b) => {
    for (let i = 0; ; i++) try { return fs.renameSync(a, b); } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      if (i >= 5) { fs.writeFileSync(b, fs.readFileSync(a), { mode: 0o600 }); try { fs.unlinkSync(a); } catch (x) {} return; }
      tidur(100 * (i + 1));
    }
  };
  const tulisFile = (f, buf) => { const t = f + '.tmp'; fs.writeFileSync(t, encF(buf), { mode: 0o600 }); ganti(t, f); };
  const sandiFile = f => { const b = fs.readFileSync(f); if (!isEncF(b)) tulisFile(f, b); };
  // log audit berantai: tiap baris memuat HMAC yang mencakup baris sebelumnya, jadi baris yang diubah/dihapus/disisipkan ketahuan
  const KUNCI_LOG = Buffer.from(crypto.hkdfSync('sha256', KEY, Buffer.alloc(0), 'audit-log', 32));
  const hmac = t => crypto.createHmac('sha256', KUNCI_LOG).update(t).digest('hex');
  const gabungLog = (prev, r) => [prev, r.waktu, r.admin, r.aksi, r.rincian, r.ip].join('|');
  const cekRantai = rows => {   // rows urut naik (id asc), hanya yang punya hash
    let prev = '';
    for (const r of rows) { if (hmac(gabungLog(prev, r)) !== r.hash) return { utuh: false, total: rows.length, rusakId: r.id }; prev = r.hash; }
    return { utuh: true, total: rows.length };
  };
  return { encT, decT, encF, decF, isEncF, bacaFile, tulisFile, sandiFile, sumber, hmac, gabungLog, cekRantai };
}

// ---- TOTP (RFC 6238) untuk 2FA: cocok dengan Google Authenticator / Authy / Microsoft Authenticator
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32e = buf => { let bits = 0, v = 0, o = ''; for (const b of buf) { v = ((v << 8) | b) & 0xfffff; bits += 8; while (bits >= 5) { o += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) o += B32[(v << (5 - bits)) & 31]; return o; };
const b32d = s => { let bits = 0, v = 0; const o = []; for (const c of String(s).replace(/[=\s]/g, '').toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; v = ((v << 5) | i) & 0xfffff; bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const hotp = (secretB32, counter, digit = 6) => {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', b32d(secretB32)).update(c).digest(), o = h[19] & 15;
  return String(((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 10 ** digit).padStart(digit, '0');
};
const terakhir = new Map();   // satu kode hanya boleh dipakai sekali (anti replay)
function totpCek(secretB32, kode, uid, t = Date.now()) {
  kode = String(kode || '').replace(/\s/g, ''); if (!/^\d{6}$/.test(kode)) return false;
  const c = Math.floor(t / 30000);
  for (const d of [-1, 0, 1]) {
    const a = Buffer.from(hotp(secretB32, c + d)), b = Buffer.from(kode);
    if (crypto.timingSafeEqual(a, b) && (c + d) > (terakhir.get(uid) || 0)) { terakhir.set(uid, c + d); return true; }
  }
  return false;
}
const rahasiaBaru = () => b32e(crypto.randomBytes(20));
module.exports = { init, totpCek, rahasiaBaru, hotp, b32e, b32d };
