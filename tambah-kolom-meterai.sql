-- Kolom untuk fitur meterai per pengajuan + teks surat (SQLite, data/db.sqlite)
-- server.js versi baru menjalankan ini OTOMATIS saat npm start; file ini hanya untuk cara manual / pengecekan.
ALTER TABLE pengajuan ADD COLUMN meterai_file TEXT;
ALTER TABLE pengajuan ADD COLUMN meterai_serial TEXT;
ALTER TABLE pengajuan ADD COLUMN meterai_hash TEXT;
ALTER TABLE pengajuan ADD COLUMN meterai_pada TEXT;
ALTER TABLE pengajuan ADD COLUMN meterai_oleh TEXT;
ALTER TABLE pengajuan ADD COLUMN surat_teks TEXT;
PRAGMA table_info(pengajuan);
