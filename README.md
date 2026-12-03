# Dana Emergency

Form pengajuan (publik) + panel admin dengan login.

| Halaman | Alamat | Siapa |
|---|---|---|
| Form pengajuan | `/` | Publik |
| Login admin | `/login` | Admin |
| Panel admin | `/admin` | Harus login |

---

## Menjalankan di komputer sendiri

### 1. Pasang Node.js
Unduh versi **LTS (20 ke atas)** dari https://nodejs.org lalu pasang. Cek di terminal:

```
node -v
```
Harus muncul `v20.x` atau lebih baru.

### 2. Ekstrak dan masuk ke folder
Ekstrak zip, lalu buka terminal di folder `danaemergency`
(Windows: buka foldernya, klik kolom alamat, ketik `cmd`, Enter).

### 3. Pasang dependency
```
npm install
```

### 4. Buat file `.env`
Salin file contoh:

- Windows: `copy .env.example .env`
- Mac / Linux: `cp .env.example .env`

Buka `.env` dengan Notepad / editor teks lalu isi:

| Isi | Keterangan |
|---|---|
| `ADMIN_USER` | Username admin pertama, misal `admin` |
| `ADMIN_PASS` | Password admin pertama, **minimal 12 karakter**, memuat 3 dari 4 jenis (huruf kecil/besar, angka, simbol), dan bukan password contoh |
| `OWNER_NAME` | Nama pemberi dana, tercetak di surat perjanjian |
| `BASE_URL` | Alamat situs. Lokal: `http://localhost:3000` |
| `FONNTE_TOKEN` | Token dari dashboard Fonnte (untuk kirim WhatsApp) |
| `SMTP_USER` / `SMTP_PASS` | Email pengirim. Untuk Gmail, `SMTP_PASS` harus **App Password** 16 karakter (aktifkan verifikasi 2 langkah dulu), bukan password biasa |

WhatsApp dan email boleh dikosongkan dulu. Pengajuan tetap tersimpan, hanya pengiriman suratnya yang gagal, dan bisa dikirim ulang dari panel admin.

### 5. Jalankan
```
npm start
```
Muncul `Akun admin pertama dibuat: ...` dan `DanaEmergency jalan di port 3000`.

### 6. Buka di browser
- Form pengajuan: http://localhost:3000
- Admin: http://localhost:3000/admin (otomatis diarahkan ke halaman login)

Masuk dengan `ADMIN_USER` dan `ADMIN_PASS` dari `.env`. Tombol **Keluar** ada di pojok kanan atas panel.

Untuk menghentikan server, tekan `Ctrl + C` di terminal.

---

## Mengelola akun admin

Dijalankan di terminal, di folder proyek. Server boleh tetap menyala.

```
npm run admin -- budi passwordbudi123       # tambah admin baru
npm run admin -- budi passwordbaru456       # ganti password (username sudah ada)
npm run admin -- --daftar                   # lihat semua admin
npm run admin -- --hapus budi               # hapus admin
```

- Username 3-32 karakter (huruf, angka, `.`, `-`, `_`). Password minimal 8 karakter.
- Setelah password diganti, semua sesi login akun itu otomatis keluar.
- Admin terakhir tidak bisa dihapus.
- `ADMIN_USER` / `ADMIN_PASS` di `.env` **hanya dipakai sekali** untuk membuat admin pertama. Mengubahnya setelah itu tidak mengganti password. Pakai perintah di atas.
- **Lupa password?** Jalankan `npm run admin -- usernamemu passwordbaru`.

---

## Keamanan login

- Password disimpan ter-hash (scrypt), bukan teks asli.
- Sesi login berlaku 12 jam, memakai cookie `HttpOnly`, dan berhenti total saat Keluar.
- 5 kali salah password: IP itu diblokir 15 menit.
- Semua data admin (daftar, foto KTP/selfie, ubah status) hanya bisa diakses setelah login.

---

## Menaruh di server / hosting (online)

1. **Wajib HTTPS.** Tanpa HTTPS, password login dan data KTP lewat jaringan tanpa enkripsi.
2. Isi `BASE_URL` dengan alamat publik, misalnya `https://dana.contoh.com`. Fonnte mengambil PDF surat dari alamat ini, jadi harus bisa dibuka dari internet. Kalau cookie login bermasalah, pastikan `BASE_URL` memakai `https://`.
3. Kalau ada proxy di depan aplikasi (Nginx, Cloudflare, Railway, Render, dll), tambahkan `TRUST_PROXY=1` di `.env`.
4. Simpan data permanen. Foto, PDF, dan database ada di folder `data/`. Di hosting yang disknya hilang saat restart, arahkan `DATA_DIR` ke disk/volume permanen.
5. Jalankan terus-menerus dengan `pm2`:
   ```
   npm install -g pm2
   pm2 start server.js --name danaemergency
   pm2 save
   ```

## Jaga data

Folder `data/` berisi foto KTP, selfie, dan data pribadi peminjam. Jangan diunggah ke GitHub atau dibagikan (sudah ada di `.gitignore`), backup rutin, dan batasi siapa yang punya akun admin.

## Masalah umum

**Tidak bisa login padahal akun ada?** Password yang berlaku adalah yang tersimpan di database saat akun dibuat, bukan yang tertulis di README. Pasti benar dengan reset:
```
npm run admin -- admin PasswordBaru123
```
Lalu restart server. Username tidak peka huruf besar/kecil, password tetap peka.

**Data pengajuan tidak muncul di admin?** Lihat baris `Database :` dan `Isi :` yang tercetak saat `npm start`. Kalau jumlah pengajuan 0, server membaca folder `data/` yang berbeda dari tempat form menyimpan, jadi pastikan hanya satu server yang jalan dan dari folder yang sama (atau set `DATA_DIR`).


| Masalah | Solusi |
|---|---|
| `Belum ada akun admin` saat start | `ADMIN_PASS` masih password contoh, kurang dari 12 karakter, atau terlalu mudah ditebak. Ubah di `.env`, atau jalankan `npm run admin -- user pass` |
| Port sudah dipakai | Ganti `PORT` di `.env` |
| `npm install` gagal di `better-sqlite3` | Pakai Node.js LTS (20 atau 22). Di Windows kalau masih gagal, pasang "Desktop development with C++" dari Visual Studio Build Tools |
| Login selalu kembali ke halaman login di server online | `BASE_URL` belum `https://`, atau lupa `TRUST_PROXY=1` di belakang proxy |
| Diblokir "Terlalu banyak percobaan" | Tunggu 15 menit, atau restart server |
| WhatsApp / email tidak terkirim | Cek `FONNTE_TOKEN` dan `SMTP_*`, lalu klik **Kirim ulang surat** di panel admin |

## Keamanan form pengajuan

- **Captcha bawaan** (`captcha.js`): 5 karakter pada gambar, sekali pakai, kedaluwarsa 5 menit, maksimal 3 kali salah. Jawaban tidak pernah dikirim ke browser dan tidak memakai layanan pihak ketiga.
- **Kolom jebakan** tersembunyi untuk menjebak robot, serta batas permintaan per IP.
- **Header keamanan** (CSP, anti-iframe, dll.) dipasang otomatis di semua halaman.
- Pengaturan opsional di `.env`:
  - `MAKS_PENGAJUAN_PER_JAM=10` : batas pengajuan berhasil per IP per jam.
  - `CAPTCHA_TTL_DETIK=90` : masa berlaku kode captcha di server (browser mengganti kode otomatis tiap 20 detik).
  - `TRUST_PROXY=1` : wajib diisi bila server berada di belakang ngrok/hosting agar batas per IP membaca alamat pengunjung yang benar.

## Bunga, simulasi, dan notifikasi WhatsApp

**Bunga hanya ditentukan Admin.** Peminjam tidak bisa memilih atau mengubah bunga. Di panel admin, tiap pengajuan punya pilihan **Bunga (Admin): 10% / 20% / 25% / 30%** lalu **Simpan bunga**. Total yang harus dikembalikan = pokok + bunga (flat per tenor). Pengajuan **tidak bisa disetujui sebelum bunga dipilih**, dan bunga terkunci setelah dana dicairkan.

**Form peminjam** hanya menampilkan simulasi jumlah, tenor, perkiraan jatuh tempo, dan denda, plus peringatan: *SIMULASI PINJAMAN HANYA PERKIRAAN. TOTAL JIKA TELAT BAYAR akan dikenakan denda 0,5% per hari.*

**WhatsApp hanya dikirim 3 kali**, tidak ada notifikasi lain (tidak saat pengajuan masuk, diverifikasi, ditolak, dicairkan, atau pembayaran dicatat):

1. **Pengajuan disetujui**: berisi simulasi pinjaman (pokok, bunga, **total yang harus dikembalikan**, jatuh tempo), peringatan denda, dan surat perjanjian PDF.
2. **H-1 jatuh tempo** (jam 09.00 WIB).
3. **Hari H jatuh tempo** (jam 09.00 WIB).

Pengingat H-1 dan H berlaku untuk status Disetujui, Menunggu pencairan, Dana telah dicairkan, dan Dalam masa pembayaran (selama belum Lunas). Tombol **Kirim ulang WA persetujuan** dan **Kirim pengingat (H-1 / H)** tersedia di panel admin untuk pengiriman manual.

Atur denda di `.env`:

- `DENDA_RUPIAH_PER_HARI=15000` : denda tetap per hari terlambat, dalam rupiah (default Rp 15.000).
- `PEMBAYARAN_BANK=BCA`, `PEMBAYARAN_REKENING=7125323146`, `PEMBAYARAN_ATAS_NAMA=Robecca Ester Mariana` : tujuan pembayaran yang dicantumkan di WhatsApp persetujuan dan pengingat (sudah terisi default; ubah di sini bila rekening ganti).
- `DENDA_MAKS_PERSEN=100` : batas total denda, dalam % dari jumlah pinjaman (0 = tanpa batas).
- `DENDA_BERLAKU_MULAI=2026-11-26` : (opsional) pengajuan yang dibuat sebelum tanggal ini tetap memakai denda lama (`DENDA_PERSEN_PER_HARI`, % pokok per hari) sesuai surat yang dulu ditandatangani. Kosongkan bila aturan baru berlaku untuk semua.

**Alur status** (panel admin, tombol **Lanjut** atau pilih manual):
Menunggu pemeriksaan → Sedang diverifikasi → (Membutuhkan perbaikan data) → Disetujui / Ditolak → Menunggu pencairan → Dana telah dicairkan → Dalam masa pembayaran → Lunas.

- Jatuh tempo = tanggal **Disetujui** + tenor, dihitung sekali dan tidak berubah di tahap berikutnya.
- **Catat pembayaran** (status Dana telah dicairkan / Dalam masa pembayaran): status otomatis **Lunas** bila total dibayar menutup tagihan (pokok + bunga + denda).

## Pencarian alamat Google Maps

Isi `GOOGLE_MAPS_API_KEY` di `.env` agar form memakai **Google Maps**: ketik nama jalan, gedung, atau tempat dan muncul saran seperti kolom cari di Google Maps, jadi semua jalan terdeteksi. Tanpa kunci, form otomatis memakai OpenStreetMap seperti sebelumnya.

Cara membuat kunci:
1. Buka https://console.cloud.google.com, buat project, dan aktifkan **billing** (Google memberi kuota gratis bulanan).
2. Di *APIs & Services > Library*, aktifkan **Maps JavaScript API**, **Places API (New)**, dan **Geocoding API**.
3. Di *Credentials*, buat **API key**, lalu batasi: *Application restrictions* = HTTP referrers (isi domain situsmu, misal `https://dana.contoh.com/*` dan `http://localhost:3000/*`), *API restrictions* = tiga API di atas.
4. Tempel ke `.env`: `GOOGLE_MAPS_API_KEY=kuncimu`, lalu restart server.

Kunci ini memang terlihat di browser (sifat Google Maps JavaScript), karena itu wajib dibatasi domain seperti langkah 3.

## Kirim surat perjanjian PDF otomatis (Fonnte)

Saat status berubah ke **Disetujui**, server mengirim PDF otomatis dengan parameter `url` + `filename` (cara yang sama seperti contoh API Fonnte). Syaratnya `BASE_URL` di `.env` berupa alamat publik `https://...` supaya Fonnte bisa mengunduh PDF. Kalau belum publik atau ditolak, server otomatis mencoba unggah file langsung, lalu teks + link.

Contoh mandiri untuk uji coba: `contoh-kirim-pdf.php` dan `contoh-kirim-pdf.js`. Token diambil dari environment `FONNTE_TOKEN`, bukan ditulis di file.

## Kalender dan ubah tanggal pinjaman (admin)

Menu **🗓️ Kalender** di panel admin menampilkan per tanggal: jatuh tempo (⏰, merah ⚠️ bila sudah lewat), pengajuan masuk (📝), dan pinjaman disetujui (✅). Klik tanggal untuk melihat daftar peminjamnya.

Tombol **✏️ Ubah tanggal** (di kartu pengajuan maupun kalender) membuka form untuk mengubah tanggal pengajuan, tanggal pinjaman (disetujui), dan jatuh tempo. Jatuh tempo otomatis = tanggal pinjaman + tenor, tetapi boleh diubah. **Alasan wajib diisi** dan perubahan tercatat di Log keamanan. Setelah tanggal berubah, jadwal pengingat H-1 dan H dihitung ulang.

## Auto-refresh panel admin

Panel `/admin` memeriksa perubahan ke server **tiap 10 detik** dan memuat ulang daftar **hanya bila ada yang berubah** (pengajuan baru, status/bunga/tanggal/pembayaran diubah admin lain, atau pergantian hari yang mengubah denda). Pengajuan baru memunculkan pemberitahuan 🔔, dan judul tab diberi angka bila tab sedang di latar belakang.

- Kotak **🔄 Auto-refresh** bisa dimatikan sementara; tombol **Muat ulang sekarang** memaksa muat ulang.
- Ditunda otomatis selama kamu sedang memilih/mengisi sesuatu di kartu pengajuan atau dialog ubah tanggal, supaya pilihanmu tidak hilang.
- Pemeriksaan ini **tidak memperpanjang sesi** (tab admin yang ditinggalkan tetap logout setelah `SESI_IDLE_MENIT`) dan **tidak menambah baris di Log keamanan**.

## Cadangan otomatis

Server membuat cadangan terenkripsi (AES-256-GCM: database + semua foto + PDF) dengan dua mekanisme:

1. **Setiap kali pengajuan baru berhasil disimpan** (jenis `pengajuan`). Berjalan di latar belakang; bila beberapa pengajuan masuk bersamaan, cadangan digabung sehingga file terakhir selalu memuat semuanya. Gagal membuat cadangan tidak pernah menggagalkan pengajuan peminjam.
2. **Setiap hari pukul 00.00 WIB** (jenis `harian`). Bila server mati atau komputer tidur saat tengah malam, cadangan hari itu dibuat begitu server hidup lagi.

Nama file: `danaemergency-harian-YYYYMMDD-HHMMSS.debk` dan `danaemergency-pengajuan-YYYYMMDD-HHMMSS.debk` (WIB), di folder `cadangan/`. Cadangan harian dan per-pengajuan dihitung terpisah (`CADANGAN_SIMPAN`=14 dan `CADANGAN_PENGAJUAN_SIMPAN`=50), jadi banyaknya pengajuan tidak menghapus cadangan harian.

**Cara mengaktifkan:** isi `BACKUP_PASS` di `.env` (min. 12 karakter, beda dari password admin dan `DATA_KEY`), lalu restart. Tanpa itu server memberi peringatan dan cadangan otomatis tidak berjalan. Status terakhir tampil di header panel admin dan di Log keamanan (`backup_otomatis` / `backup_gagal`, pelaku `sistem`).

**Sangat disarankan:** isi `BACKUP_SALIN_KE` dengan folder di drive lain / folder sinkron cloud. Server menyalin tiap cadangan ke sana otomatis. Cadangan di server yang sama tidak menolong bila server rusak atau dicuri.

**Memulihkan:** `npm run cadangan -- --pulihkan <file.debk> <folder-baru>`. Butuh `BACKUP_PASS` **dan** `DATA_KEY` yang sama (kunci tidak ikut dicadangkan, simpan di tempat terpisah). `npm run cadangan` tetap bisa dipakai untuk cadangan manual.

Catatan ukuran: tiap cadangan memuat seluruh foto dan PDF. Bila data sudah ratusan MB, kecilkan `CADANGAN_PENGAJUAN_SIMPAN` atau matikan dengan `BACKUP_OTOMATIS=0`.

## Keamanan

**Apakah captcha sudah mengamankan data?** Tidak. Captcha hanya mencegah robot membanjiri form pengajuan. Ia tidak melindungi data yang sudah tersimpan, panel admin, atau file. Perlindungan data ada di lapisan di bawah ini.

| Lapisan | Yang dilakukan |
|---|---|
| Enkripsi data | Nama, NIK, WA, email, kontak darurat, alamat, titik peta, foto KTP/selfie/tanda tangan, dan PDF disimpan **terenkripsi AES-256-GCM**. Bila file database atau folder `data/` bocor, isinya tidak terbaca tanpa kunci. Data lama otomatis dienkripsi saat server pertama kali dijalankan. |
| Kunci enkripsi | `DATA_KEY` di `.env` (64 hex). Bila kosong, dibuat otomatis di `data/.kunci-enkripsi`. **Cadangkan kunci terpisah dari cadangan database.** Tanpa kunci data tidak bisa dipulihkan. |
| Login admin | Password di-hash scrypt, blokir 15 menit setelah 5 kali salah (per IP **dan** per username), sesi habis otomatis setelah 30 menit tidak aktif (`SESI_IDLE_MENIT`) atau 8 jam (`SESI_JAM`). |
| 2FA (kode 6 digit) | `npm run 2fa -- <username>` lalu masukkan kunci ke Google Authenticator/Authy. Kode sekali pakai, tidak bisa dipakai ulang. Matikan: `npm run 2fa -- --matikan <username>`. **Sangat disarankan untuk semua admin.** |
| Cookie dan CSRF | Cookie `HttpOnly`, `SameSite=Strict`, awalan `__Host-` dan `Secure` di HTTPS. Permintaan ubah data dari situs lain ditolak. |
| Input form | Server memaksa tipe, panjang, dan format semua isian, jumlah pinjaman bulat Rp 50.000 sampai `PINJAMAN_MAKS`, tenor harian 1-365 / mingguan 1-52 / bulanan 1-12. **Teks surat perjanjian dibuat server**, bukan diterima dari browser, jadi isi perjanjian tidak bisa diubah peminjam. |
| Berkas | Foto hanya bisa dibuka admin yang login, divalidasi isi aslinya (PNG/JPEG), maks 8 MB, nama berkas acak. PDF hanya lewat tautan rahasia 128-bit dan dibatasi laju. |
| Log keamanan | Login, login gagal, ubah status/bunga/tanggal, pembayaran, ekspor, hapus tercatat (menu 🔐). |
| Header | CSP, HSTS (HTTPS), X-Frame-Options, COOP/CORP, `no-store` untuk data admin. |

Yang tetap harus kamu lakukan di server: pakai **HTTPS** (`BASE_URL=https://...`), jalankan di belakang Nginx/Caddy, **cadangkan** `data/` dan kunci secara terpisah, dan setelah migrasi enkripsi pertama **hapus** `data/db.sqlite.cadangan-sebelum-enkripsi` setelah yakin data tampil normal di `/admin`.

## Langkah mengamankan data (urut)

1. `npm start` sekali: data lama otomatis terenkripsi. Cek `/admin`, pastikan semua data dan foto tampil normal.
2. `npm run periksa`: daftar ✔ / ⚠ / ✖ beserta cara memperbaiki. Ulangi sampai tidak ada ✖.
3. Pindahkan kunci: salin isi `data/.kunci-enkripsi` ke `.env` sebagai `DATA_KEY=...`, simpan salinan di tempat lain (pengelola password / flashdisk), lalu hapus file kuncinya dari `data/`.
4. Hapus `data/db.sqlite.cadangan-sebelum-enkripsi` (masih data asli tanpa enkripsi).
5. Aktifkan 2FA: `npm run 2fa -- <username>`, masukkan kunci ke Google Authenticator/Authy.
6. Buat admin kedua sebagai cadangan, hapus `ADMIN_PASS` dari `.env`, pakai password panjang (min. 12) yang unik.
7. Pasang HTTPS (Caddy/Nginx + Let's Encrypt), isi `BASE_URL=https://...`, `NODE_ENV=production`, dan `TRUST_PROXY=1` bila di belakang proxy.
8. Cadangan terenkripsi: `npm run cadangan` (kata sandi cadangan berbeda dari password admin), salin file `.debk` ke tempat lain. Uji sekali dengan `npm run cadangan -- --pulihkan <file.debk> <folder-baru>`.
9. Isi `BACKUP_PASS` (dan sebaiknya `BACKUP_SALIN_KE`) di `.env` supaya cadangan otomatis jalan (lihat bagian Cadangan otomatis). Jadwalkan `npm run periksa` mingguan.

**Log audit berantai:** tiap baris log memuat HMAC yang mencakup baris sebelumnya. Bila ada baris yang diubah atau dihapus penyusup, menu 🔐 Log keamanan dan `npm run periksa` menandainya.


## Pemeriksaan dan perbaikan keamanan
- `npm run periksa` : memeriksa konfigurasi (✔ aman, ⚠ perlu perhatian, ✖ berbahaya).
- `npm run perbaiki` : simulasi perbaikan otomatis. `npm run perbaiki -- --ya` menghapus cadangan lama tanpa enkripsi (hanya bila database sekarang terbukti terbaca) dan baris `ADMIN_PASS` dari `.env`. Tambah `--produksi` untuk mengisi `NODE_ENV=production`.
- Akun admin yang hanya beda huruf besar/kecil ("admin" dan "Admin") dianggap berbahaya: login kini memilih akun ber-2FA, dan `npm run admin -- --hapus <username>` hanya menghapus yang persis sama hurufnya. Lihat daftar + status 2FA: `npm run admin -- --daftar`.

## Tenor harian, mingguan, bulanan
Peminjam memilih jenis tenor (Harian / Mingguan / Bulanan) dan lamanya. Batas yang dipaksa server: harian 1-365, mingguan 1-52, bulanan 1-12. Jatuh tempo = tanggal Disetujui + tenor; tenor bulanan memakai kalender (31 Jan + 1 bulan = 28/29 Feb). Pengajuan lama otomatis dianggap harian. Bunga tetap pilihan Admin per pengajuan (tidak bergantung jenis tenor).

## Surat Perjanjian Hutang Piutang
PDF surat dibuat server (bukan dari teks browser) dengan susunan: judul, identitas PIHAK PERTAMA (owner, dari `OWNER_NAME` di `.env`) dan PIHAK KEDUA (nama, NIK, No. HP, alamat rumah, alamat tempat kerja), lalu Pasal 1-8 (jumlah pinjaman, jangka waktu, bunga dan total pengembalian, cara pembayaran, denda keterlambatan, pernyataan dan kontak, penyelesaian perselisihan, penutup), kemudian kolom tanda tangan kedua pihak. Isi denda mengikuti `.env`. PDF lama tidak diubah (tetap seperti saat ditandatangani). Teksnya ada di fungsi `dokumenSurat` di `server.js`; pratinjau di form ada di `suratData` di `public/index.html` dan harus disamakan bila teks diubah.

## Ekspor SQL untuk dicek (npm run ekspor-sql)
Database aplikasi adalah SQLite (`data/db.sqlite`), yaitu database SQL sungguhan, tetapi berupa satu berkas dan data pribadinya terenkripsi sehingga sulit dilihat langsung. `npm run ekspor-sql` membuat folder `ekspor-sql/` berisi `danaemergency-mysql.sql` (untuk phpMyAdmin/MySQL/MariaDB) dan `danaemergency-sqlite.sql` (untuk DB Browser for SQLite).
- Kolom data pribadi tetap terenkripsi, hash password dan kunci 2FA admin tidak diekspor, tabel `sesi` dikosongkan. `npm run ekspor-sql -- --terbuka` membuka data pribadi (hanya untuk dicek di komputer sendiri; `npm run periksa` menandai file seperti ini sebagai bahaya sampai dihapus).
- Tampilan `v_tagihan` menghitung pokok, bunga, total, hari telat, denda, dibayar, dan sisa tiap pengajuan dengan aturan yang sama dengan aplikasi: `SELECT * FROM v_tagihan;`
- Ini bukan cadangan; cadangan dan pemulihan tetap lewat `npm run cadangan`. Aplikasi sendiri tetap berjalan di SQLite.
