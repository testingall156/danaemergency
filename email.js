
require('dotenv').config();
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: false,
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    }
});

async function testEmail() {
    try {
        await transporter.verify();
        console.log('SMTP berhasil terhubung!');

        const result = await transporter.sendMail({
            from: process.env.EMAIL_FROM,
            to: 'emailpenerima@gmail.com',
            subject: 'Tes Email Localhost',
            text: 'Pengujian pengiriman email dari Node.js.'
        });

        console.log('Email berhasil dikirim:', result.messageId);
    } catch (error) {
        console.error('Email gagal:', error.message);
    }
}

testEmail();
