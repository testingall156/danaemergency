// Versi Node.js dari contoh di atas (Node 18+). Pakai: FONNTE_TOKEN=tokenmu node contoh-kirim-pdf.js 08123456789 https://domainmu.com/pdf/TOKEN.pdf
const [target, pdf] = process.argv.slice(2), token = process.env.FONNTE_TOKEN;
if (!token || !target || !pdf) { console.log('Pakai: FONNTE_TOKEN=... node contoh-kirim-pdf.js NOMOR_WA URL_PDF_PUBLIK'); process.exit(1); }
const fd = new FormData();
fd.append('target', target);
fd.append('message', 'Pengajuan kamu sudah DISETUJUI. Surat perjanjian terlampir.');
fd.append('url', pdf);
fd.append('filename', 'Surat-Perjanjian.pdf');
fetch('https://api.fonnte.com/send', { method: 'POST', headers: { Authorization: token }, body: fd })
  .then(r => r.text()).then(console.log).catch(e => console.error('Gagal:', e.message));
