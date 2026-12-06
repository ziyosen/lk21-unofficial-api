const serverless = require("serverless-http");
const app = require("../server-app");

// Respons binary (poster /img, segmen HLS /hls) harus dikirim base64 + isBase64Encoded,
// kalau tidak Netlify/Lambda mengubah body jadi string UTF-8 dan semua byte >0x7F
// rusak jadi U+FFFD (poster JPEG/WebP korup). Daftar eksplisit lebih aman daripada
// mengandalkan deteksi default serverless-http.
module.exports.handler = serverless(app, {
    binary: [
        "image/*",
        "audio/*",
        "video/*",
        "application/octet-stream",
        "application/vnd.apple.mpegurl",
        "application/x-mpegurl",
        "application/mp2t",
    ],
});
