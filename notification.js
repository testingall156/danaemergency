
const axios = require("axios");
const nodemailer = require("nodemailer");

// Konfigurasi Gmail SMTP
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    }
});

// Fungsi mengirim WhatsApp
async function sendWhatsApp(target, message) {
    try {
        const response = await axios.post(
            "https://api.fonnte.com/send",
            {
                target: target,
                message: message
            },
            {
                headers: {
                    Authorization: process.env.FONNTE_TOKEN
                }
            }
        );

        return response.data;
    } catch (error) {
        console.error(
            "WhatsApp Error:",
            error.response?.data || error.message
        );
        throw error;
    }
}

// Fungsi mengirim Email
async function sendEmail(to, subject, message) {
    try {
        const result = await transporter.sendMail({
            from: process.env.EMAIL_FROM,
            to: to,
            subject: subject,
            text: message
        });

        return result;
    } catch (error) {
        console.error("Email Error:", error.message);
        throw error;
    }
}

module.exports = {
    sendWhatsApp,
    sendEmail
};
