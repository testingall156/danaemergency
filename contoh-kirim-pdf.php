<?php
// Contoh kirim surat perjanjian PDF lewat WhatsApp (Fonnte), parameter url + filename.
// Jalankan: FONNTE_TOKEN=tokenmu php contoh-kirim-pdf.php 08123456789 https://domainmu.com/pdf/TOKEN.pdf
// JANGAN menulis token langsung di file / screenshot. Simpan di environment atau .env.
$token  = getenv('FONNTE_TOKEN') ?: die("Isi environment FONNTE_TOKEN dulu\n");
$target = $argv[1] ?? die("Pakai: php contoh-kirim-pdf.php NOMOR_WA URL_PDF\n");
$pdf    = $argv[2] ?? die("Pakai: php contoh-kirim-pdf.php NOMOR_WA URL_PDF\n");   // harus URL publik https

$curl = curl_init();
curl_setopt_array($curl, [
  CURLOPT_URL => 'https://api.fonnte.com/send',
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_TIMEOUT => 30,
  CURLOPT_CUSTOMREQUEST => 'POST',
  CURLOPT_POSTFIELDS => [
    'target'   => $target,
    'message'  => 'Pengajuan kamu sudah DISETUJUI. Surat perjanjian terlampir.',
    'url'      => $pdf,
    'filename' => 'Surat-Perjanjian.pdf',
  ],
  CURLOPT_HTTPHEADER => ["Authorization: $token"],
]);
$response = curl_exec($curl);
curl_close($curl);
echo $response, "\n";
