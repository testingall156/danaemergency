// Ekspor database ke file .sql supaya mudah dicek di phpMyAdmin / DBeaver / HeidiSQL / DB Browser for SQLite.
//   npm run ekspor-sql                 hasil di folder ekspor-sql/ : danaemergency-mysql.sql (MySQL/MariaDB) dan danaemergency-sqlite.sql (SQLite)
//                                      Kolom data pribadi (nama, NIK, HP, alamat...) TETAP terenkripsi; hash password & kunci 2FA admin tidak diekspor; tabel sesi dikosongkan.
//   npm run ekspor-sql -- --terbuka    kolom data pribadi dibuka (didekripsi) supaya terbaca. HANYA untuk dicek di komputer sendiri, lalu HAPUS file-nya.
// Ekspor ini BUKAN cadangan. Untuk cadangan/pemulihan tetap pakai: npm run cadangan
// Selain tabel, file memuat tampilan (view) v_tagihan: pokok, bunga, total, hari telat, denda, dibayar, dan sisa tiap pengajuan, dihitung dengan aturan yang sama dengan aplikasi.
require('./env');
const fs = require('fs'), path = require('path');
const Database = require('better-sqlite3'), { init } = require('./kripto');
const E = process.env, DATA = E.DATA_DIR || path.join(__dirname, 'data'), OUT = path.join(__dirname, 'ekspor-sql');
const terbuka = process.argv.includes('--terbuka');
const ang = (v, d) => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : d; };
const DENDA = ang(E.DENDA_RUPIAH_PER_HARI, 15000), MAKS = ang(E.DENDA_MAKS_PERSEN, 100);
const K = init(DATA, E);
const db = new Database(path.join(DATA, 'db.sqlite'), { readonly: true, fileMustExist: true });
const SKIP_DATA = new Set(['sesi']);                                        // token login aktif: tidak diekspor
const BUANG = { admin: { pass_hash: 'DIHAPUS', totp_secret: null } };       // kredensial admin: tidak diekspor
const tabel = db.prepare("select name, sql from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").all();
const ada = {};                                                             // tabel -> daftar kolom
for (const t of tabel) ada[t.name] = db.prepare(`pragma table_info("${t.name}")`).all();
const punya = (t, k) => !!(ada[t] || []).some(c => c.name === k);

const nilai = (t, k, v) => {                                                // nilai yang diekspor: buang kredensial; buka enkripsi bila --terbuka
  if (BUANG[t] && k in BUANG[t]) return BUANG[t][k];
  if (terbuka && typeof v === 'string' && v.startsWith('enc1:')) { try { return K.decT(v); } catch (e) { return v; } }
  return v;
};
const qMy = v => v == null ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'bigint' ? String(v) : Buffer.isBuffer(v) ? "X'" + v.toString('hex') + "'"
  : "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\0/g, '\\0').replace(/\x1a/g, '\\Z') + "'";
const qLite = v => v == null ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : Buffer.isBuffer(v) ? "X'" + v.toString('hex') + "'" : "'" + String(v).replace(/'/g, "''") + "'";

// ---- tampilan v_tagihan (denda/sisa dihitung seperti aplikasi; memakai DENDA_RUPIAH_PER_HARI dan DENDA_MAKS_PERSEN di .env saat diekspor)
const sisaManual = punya('pengajuan', 'sisa_manual');
function viewSql(my) {
  const capDenda = my ? `LEAST(y.telat_hari * ${DENDA}, ROUND(y.pokok * ${MAKS} / 100))` : `MIN(y.telat_hari * ${DENDA}, ROUND(y.pokok * ${MAKS} / 100.0))`;
  const denda = MAKS > 0 ? capDenda : `y.telat_hari * ${DENDA}`;
  const hariIni = my ? "DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR))" : "date('now', '+7 hours')";
  const akhir = `CASE WHEN p.status = 'lunas' AND p.lunas_pada IS NOT NULL THEN ${my ? 'DATE(p.lunas_pada)' : 'substr(p.lunas_pada, 1, 10)'} ELSE ${hariIni} END`;
  const telat = my ? `GREATEST(0, DATEDIFF(${akhir}, DATE(p.jatuh_tempo)))` : `MAX(0, CAST(julianday(${akhir}) - julianday(p.jatuh_tempo) AS INTEGER))`;
  const maks0 = my ? 'GREATEST' : 'MAX', sm = sisaManual ? 'p.sisa_manual, p.sisa_manual_basis' : 'NULL AS sisa_manual, NULL AS sisa_manual_basis';
  const sisa = `CASE WHEN x.status = 'lunas' THEN 0 WHEN x.sisa_manual IS NOT NULL THEN ${maks0}(0, x.sisa_manual - ${maks0}(0, x.dibayar - IFNULL(x.sisa_manual_basis, 0))) ELSE ${maks0}(0, x.total + x.denda - x.dibayar) END`;
  return `${my ? 'CREATE OR REPLACE VIEW' : 'CREATE VIEW'} v_tagihan AS
SELECT x.id, x.kode, x.status, x.pokok, x.bunga_persen, x.bunga, x.total, x.tenor, x.dibuat, x.disetujui_pada, x.jatuh_tempo, x.telat_hari, x.denda, x.dibayar,
       ${sisa} AS sisa, CASE WHEN x.sisa_manual IS NOT NULL AND x.status <> 'lunas' THEN 'ditetapkan admin' ELSE 'otomatis' END AS jenis_sisa
FROM (SELECT y.*, ${denda} AS denda FROM (
  SELECT p.id, p.kode, p.status, p.jumlah AS pokok, IFNULL(p.bunga_persen, 0) AS bunga_persen,
         ROUND(p.jumlah * IFNULL(p.bunga_persen, 0) / 100${my ? '' : '.0'}) AS bunga, p.jumlah + ROUND(p.jumlah * IFNULL(p.bunga_persen, 0) / 100${my ? '' : '.0'}) AS total,
         p.tenor, p.dibuat, p.disetujui_pada, p.jatuh_tempo, ${sm},
         IFNULL((SELECT SUM(b.jumlah) FROM pembayaran b WHERE b.pengajuan_id = p.id), 0) AS dibayar,
         CASE WHEN p.jatuh_tempo IS NOT NULL AND p.status IN ('dicairkan', 'masa_pembayaran', 'lunas') THEN ${telat} ELSE 0 END AS telat_hari
  FROM pengajuan p) y) x;`;
}

// ---- MySQL / MariaDB
const KUNCI = new Set(['kode', 'pdf_token', 'status', 'jenis', 'aksi', 'ip', 'hash', 'admin', 'token_hash', 'username', 'prev_hash']);
const TANGGAL = new Set(['waktu', 'dibuat', 'disetujui_pada', 'jatuh_tempo', 'dicairkan_pada', 'lunas_pada', 'dikirim', 'kadaluarsa_pada']);
const PANJANG = new Set(['surat_teks', 'rincian']);
function ddlMy(t) {
  const cols = ada[t], uniq = [];
  for (const ix of db.prepare(`pragma index_list("${t}")`).all()) if (ix.unique && ix.origin !== 'pk') uniq.push(db.prepare(`pragma index_info("${ix.name}")`).all().map(c => c.name));
  const kunciUnik = new Set(uniq.flat());
  const baris = cols.map(c => {
    const tp = String(c.type || '').toLowerCase(), pk = c.pk > 0;
    let T = pk && tp === 'integer' ? 'INT' : tp === 'integer' ? 'BIGINT' : tp === 'real' ? 'DOUBLE'
      : (KUNCI.has(c.name) || kunciUnik.has(c.name) || (pk && tp !== 'integer')) ? (c.name === 'username' ? 'VARCHAR(100) COLLATE utf8mb4_bin' : 'VARCHAR(191)')
      : TANGGAL.has(c.name) ? 'VARCHAR(32)' : PANJANG.has(c.name) ? 'LONGTEXT' : 'TEXT';
    let d = '';
    if (pk && tp === 'integer') d = ' NOT NULL AUTO_INCREMENT';
    else {
      if (c.notnull || pk) d += ' NOT NULL';
      if (c.dflt_value != null) {
        if (/datetime\(/i.test(c.dflt_value)) {   // DATETIME hanya bila semua isinya berbentuk YYYY-MM-DD HH:MM:SS (jika tidak, tetap teks agar impor tidak gagal)
          const salah = db.prepare(`select count(*) n from "${t}" where "${c.name}" is not null and "${c.name}" not glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]'`).get().n;
          if (T === 'VARCHAR(32)' && salah === 0) { T = 'DATETIME'; d += ' DEFAULT CURRENT_TIMESTAMP'; }
        }
        else d += ' DEFAULT ' + c.dflt_value;
      }
    }
    return `  \`${c.name}\` ${T}${d}`;
  });
  baris.push(`  PRIMARY KEY (${cols.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => '`' + c.name + '`').join(', ')})`);
  uniq.forEach((u, i) => baris.push(`  UNIQUE KEY \`uk_${t}_${i + 1}\` (${u.map(c => '`' + c + '`').join(', ')})`));
  if (t === 'pengajuan') for (const k of ['kode', 'pdf_token', 'status']) if (punya(t, k)) baris.push(`  KEY \`idx_${k}\` (\`${k}\`)`);
  if (t === 'pembayaran' && punya(t, 'pengajuan_id')) baris.push('  KEY `idx_pengajuan` (`pengajuan_id`)');
  return `DROP TABLE IF EXISTS \`${t}\`;\nCREATE TABLE \`${t}\` (\n${baris.join(',\n')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;\n`;
}
const seq = {}; try { for (const r of db.prepare('select name, seq from sqlite_sequence').all()) seq[r.name] = r.seq; } catch (e) {}
const baca = t => SKIP_DATA.has(t) ? [] : db.prepare(`select * from "${t}" order by 1`).all();
const peringatan = terbuka
  ? '-- !!! BERKAS INI BERISI DATA PRIBADI TANPA ENKRIPSI (nama, NIK, HP, alamat). Gunakan hanya di komputer sendiri lalu HAPUS. JANGAN dikirim/diunggah ke mana pun. !!!\n'
  : '-- Kolom data pribadi (nama, NIK, HP, alamat, dst.) TETAP terenkripsi (enc1:...). Hash password & kunci 2FA admin tidak diekspor. Tabel `sesi` dikosongkan.\n';
const kepala = n => `-- DanaEmergency ${n}, diekspor ${new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ')} WIB dari data/db.sqlite\n${peringatan}-- Ini ekspor untuk DICEK, bukan cadangan (cadangan: npm run cadangan). Tampilan v_tagihan memuat sisa tagihan per pengajuan.\n`;

const my = [kepala('(MySQL/MariaDB)'), "SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\nSET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';\n"];
const lite = [kepala('(SQLite)'), 'PRAGMA foreign_keys=OFF;\nBEGIN TRANSACTION;'];
let jumlahBaris = {};
for (const { name: t, sql } of tabel) {
  my.push(ddlMy(t)); lite.push(sql + ';');
  for (const ix of db.prepare("select sql from sqlite_master where type = 'index' and tbl_name = ? and sql is not null").all(t)) lite.push(ix.sql + ';');
  const nama = ada[t].map(c => c.name), rows = baca(t); jumlahBaris[t] = rows.length;
  const nilaiBaris = r => nama.map(k => nilai(t, k, r[k]));
  for (let i = 0; i < rows.length; i += 50) my.push(`INSERT INTO \`${t}\` (${nama.map(n => '`' + n + '`').join(', ')}) VALUES\n` + rows.slice(i, i + 50).map(r => '(' + nilaiBaris(r).map(qMy).join(', ') + ')').join(',\n') + ';\n');
  for (const r of rows) lite.push(`INSERT INTO "${t}" (${nama.map(n => '"' + n + '"').join(', ')}) VALUES (${nilaiBaris(r).map(qLite).join(', ')});`);
  if (seq[t] != null) { my.push(`ALTER TABLE \`${t}\` AUTO_INCREMENT = ${seq[t] + 1};\n`); lite.push(`UPDATE sqlite_sequence SET seq = ${seq[t]} WHERE name = '${t}';`); }
}
if (punya('pengajuan', 'jatuh_tempo') && punya('pembayaran', 'pengajuan_id')) { my.push(viewSql(true) + '\n'); lite.push(viewSql(false)); }
my.push('SET FOREIGN_KEY_CHECKS=1;\n'); lite.push('COMMIT;\n');
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'danaemergency-mysql.sql'), my.join('\n'));
fs.writeFileSync(path.join(OUT, 'danaemergency-sqlite.sql'), lite.join('\n'));
db.close();
console.log(`\nEkspor selesai ${terbuka ? '(DATA PRIBADI TERBUKA)' : '(data pribadi tetap terenkripsi)'} -> ${OUT}`);
console.log('  danaemergency-mysql.sql   untuk phpMyAdmin / MySQL / MariaDB');
console.log('  danaemergency-sqlite.sql  untuk DB Browser for SQLite / sqlite3');
console.log('  baris per tabel: ' + Object.entries(jumlahBaris).map(([t, n]) => `${t} ${n}`).join(', '));
if (terbuka) console.log('\n!! File ini berisi data pribadi tanpa enkripsi. HAPUS folder ekspor-sql setelah selesai dicek.');
console.log('\nCek isi cepat setelah diimpor:  SELECT * FROM v_tagihan;\n');
