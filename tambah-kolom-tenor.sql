-- Kolom untuk tenor harian/mingguan/bulanan (SQLite, data/db.sqlite)
-- server.js versi baru menjalankan ini OTOMATIS saat npm start; file ini hanya untuk cara manual / pengecekan.
ALTER TABLE pengajuan ADD COLUMN tenor_satuan TEXT;     -- hari | minggu | bulan (kosong = pengajuan lama = hari)
ALTER TABLE pengajuan ADD COLUMN tenor_jumlah INTEGER;  -- angka tenor sesuai satuan
PRAGMA table_info(pengajuan);
