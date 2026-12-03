-- Tambah kolom untuk fitur "Ubah sisa pinjaman" (SQLite, file data/db.sqlite)
-- CATATAN: server.js versi baru menjalankan dua perintah ini OTOMATIS saat npm start.
-- File ini hanya untuk cara manual / pengecekan.

ALTER TABLE pengajuan ADD COLUMN sisa_manual INTEGER;        -- sisa yang ditetapkan admin (kosong = hitungan otomatis)
ALTER TABLE pengajuan ADD COLUMN sisa_manual_basis INTEGER;  -- total pembayaran saat sisa ditetapkan

-- Cek: kedua kolom harus muncul di daftar ini
PRAGMA table_info(pengajuan);
