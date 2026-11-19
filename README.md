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
| `ADMIN_PASS` | Password admin pertama, **minimal 8 karakter** dan bukan password contoh |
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
| `Belum ada akun admin` saat start | `ADMIN_PASS` masih password contoh atau kurang dari 8 karakter. Ubah di `.env`, atau jalankan `npm run admin -- user pass` |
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
  - `CAPTCHA_TTL_DETIK=300` : masa berlaku kode captcha.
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

- `DENDA_PERSEN_PER_HARI=0.5` : denda per hari terlambat, dari jumlah pinjaman (pokok).
- `DENDA_MAKS_PERSEN=100` : batas total denda, dari jumlah pinjaman.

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
