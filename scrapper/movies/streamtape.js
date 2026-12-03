// streamtape.js — DRAFT resolver untuk embed streamtape.com/.net/.to.
// Riset + draft 03 Des 2026 (Zona Cinema, 8 judul DEAD-SOURCE zonafilm).
// STATUS: DRAFT — BELUM di-deploy, BELUM di-push. Wajib cross-review Hermes
// dulu sebelum dipakai (sesuai keputusan Bos). Jangan ganti resolver yang
// sudah ada; ini SATU JALUR LAGI di zonafilmStream, langkah (4d).
//
// Cara Streamtape menyajikan video (terbukti dari HTML embed langsung):
// - Halaman embed https://streamtape.net/e/<id>/ (atau /v/<id>/) berisi
//   TIGA div tersembunyi dengan URL video final yang SUDAH JADI:
//     #ideoolink, #botlink, #robotlink  ->  /get_video?id=<id>
//       &expires=<unix>&ip=<token>&token=<token>
//   Ketiganya berisi URL yang sama; JS di halaman hanya menulis ulang
//   ketiganya lewat substring() (obfuscation anti-scraper) ke nilai yang
//   sama — jadi regex atas HTML mentah SUDAH cukup, tanpa eksekusi JS.
// - Player memakai #botlink + '&stream=1' sebagai src <video> saat play:
//     srclink = $('#botlink').text() + '&stream=1'
//   (lihat <script> jQuery di akhir halaman embed).
// - URL final = MP4 progresif (SATU file per embed; bukan HLS, bukan
//   playlist). Tiap embed = satu kualitas: mis. Bird Box punya 2 embed,
//   720p (wVpqXr080rcJ11P) dan 1080p (G2QOaVdB3zFZLm).
// - Token: expires ~19 jam dari saat embed di-fetch (observasi 03 Des:
//   mint ~09:12 UTC -> expires 2026-12-04 04:39 UTC). JANGAN cache URL
//   hasil resolve melewati expires (warmPlayCache TIDAK dipakai untuk
//   hasil zonafilm — sudah sesuai di route /play).
// - TIDAK ADA PoW/captcha/API-key seperti byse: cukup GET halaman embed
//   dengan UA browser + Referer halaman post, lalu regex.
//
// BATASAN KRITIS — baca NOTES sebelum deploy:
// - get_video TIDAK BISA diverifikasi dari sandbox ini: semua percobaan
//   (proxy/direct, keep-alive 1 socket, cookie, header browser lengkap,
//   Range/no-Range, 3 file berbeda incl. file kontrol segar 4 hari)
//   mengembalikan HTTP 200 + {"status":500,"msg":"Sorry, error on our
//   side!"}, sementara HTML embed selalu 200. Dugaan: penolakan IP
//   datacenter di layer delivery Streamtape. Karena itu resolver ini
//   mengikuti preseden repo (vidhide/gdriveplayer di wpsource.js):
//   kembalikan URL hasil ekstraksi TANPA cek hidup — /play 200 = URL
//   berhasil diekstrak, BUKAN bukti mutlak bisa diputar dari HP.
//   Uji putar dari HP Bos (IP residential/XL) adalah penentu.
// - URL get_video TIDAK mengandung ".mp4", jadi streamKind() di
//   server-app.js akan salah mengira 'hls' — karena itu hasil resolve
//   HARUS membawa kind: "mp4" eksplisit (sudah di sini + di hook 4d).
"use strict";

const ST_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Embed dikenali dari URL iframe detail zonafilm (host dibaca dari URL,
// jangan hardcode — Streamtape rajin ganti domain: .com/.net/.to).
const ST_EMBED_RE = /^https?:\/\/([^\/]*streamtape\.(?:com|net|to|pe)|streamta\.pe)\/(?:e|v)\/([A-Za-z0-9_-]+)/i;

function streamtapeEmbedInfo(embedUrl) {
    const m = ST_EMBED_RE.exec(embedUrl || "");
    if (!m) return null;
    // Normalisasi ke host asal URL itu sendiri (bukan hardcode .net).
    const host = (embedUrl.match(/^https?:\/\/[^\/]+/i) || [])[0];
    return { origin: host, code: m[2] };
}

// Ekstraksi murni dari HTML embed (tanpa network) — bisa di-unit-test
// terhadap HTML embed yang tersimpan. Urutan: #botlink dulu (itulah yang
// dipakai player sebagai src), lalu #ideoolink, #robotlink, lalu pola
// /get_video?... di mana saja di HTML. Mengembalikan URL absolut
// https://<host>/get_video?...&stream=1 atau null.
function extractStreamtapeUrl(html, embedOrigin) {
    if (!html) return null;
    const host = embedOrigin || "https://streamtape.net";
    const pickDiv = (id) => {
        // <div|span id="botlink" ...>/get_video?...</div|span>
        const re = new RegExp('id="' + id + '"[^>]*>([^<]*)<', "i");
        const m = re.exec(html);
        return m ? m[1].trim() : null;
    };
    let raw = pickDiv("botlink") || pickDiv("ideoolink") || pickDiv("robotlink");
    if (!raw) {
        const m = /\/get_video\?id=[A-Za-z0-9_-]+&expires=\d+&ip=[^&"'<\s]+&token=[^&"'<\s]+/.exec(html);
        if (m) raw = m[0];
    }
    if (!raw) return null;
    // Validasi: keempat parameter wajib ada, dan id harus cocok dengan
    // kode embed (menolak link nyasar dari iklan di halaman yang sama).
    const p = /^\/?\/?(?:[^\/]+\/)?get_video\?id=([A-Za-z0-9_-]+)&expires=(\d+)&ip=([^&"'<\s]+)&token=([^&"'<\s]+)/.exec(raw.trim());
    if (!p) return null;
    const url = `${host}/get_video?id=${p[1]}&expires=${p[2]}&ip=${p[3]}&token=${p[4]}&stream=1`;
    return { url, id: p[1], expiresAt: parseInt(p[2], 10) * 1000 };
}

// Label kualitas dari og:title halaman embed, mis.
// "[ZONAFILM.IN]-Bird.Box.2018.WEBDL_1080p.mp4" -> "1080p".
function _labelFromTitle(html) {
    // Streamtape memakai <meta name="og:title" ...> (bukan property=).
    const m = /<meta[^>]+(?:name|property)="og:title"[^>]+content="([^"]+)"/i.exec(html || "")
        || /<meta[^>]+content="([^"]+)"[^>]+(?:name|property)="og:title"/i.exec(html || "");
    const title = m ? m[1] : null;
    if (!title) return { title: null, label: null };
    const q = /(2160p|1080p|720p|480p|360p)/.exec(title);
    return { title, label: q ? q[1] : null };
}

// Verifikasi opsional (diagnostik SAJA, bukan gate produksi): Range GET
// 1 byte ke get_video. Sukses -> 206/200 + video/*.
// Dari IP server/sandbox saat ini SELALU gagal (500 JSON) — lihat header
// file. Karena itu verify default-nya TIDAK menggagalkan resolve.
async function _verifyMp4(url, parentUrl, timeoutMs) {
    try {
        const r = await fetch(url, {
            signal: AbortSignal.timeout(timeoutMs || 8000),
            method: "GET",
            headers: { "User-Agent": ST_UA, "Referer": parentUrl || "https://streamtape.net/", "Range": "bytes=0-0" },
        });
        const ct = (r.headers.get("content-type") || "").toLowerCase();
        if ((r.status === 206 || r.status === 200) && ct.indexOf("video/") === 0) return true;
        return false;
    } catch (e) {
        return false;
    }
}

// Entry utama: embed URL -> MP4 progresif.
// embedUrl: https://streamtape.net/e/<code>/ (atau /v/<code>/, .com/.to).
// parentUrl: URL post zonafilm (untuk header Referer).
// opts: { timeoutMs, verify ("off"|"soft"|"strict", default "soft") }.
//   "soft" (default): coba verifikasi; gagal -> tetap kembalikan URL
//     dengan verified:false (preseden vidhide/gdriveplayer: URL hasil
//     ekstraksi dikembalikan apa adanya, HP yang menentukan).
//   "strict": verifikasi gagal -> throw (untuk tes diagnostik).
//   "off": lewati verifikasi.
// Mengembalikan { file, kind:"mp4", provider:"streamtape", label, title,
//   expiresAt, verified } atau throw (pemanggil jatuhkan ke jalur berikut).
async function streamtapeResolve(embedUrl, parentUrl, opts) {
    const info = streamtapeEmbedInfo(embedUrl);
    if (!info) throw new Error("streamtape: embed URL tidak dikenali");
    const timeoutMs = (opts && opts.timeoutMs) || 8000;

    const embedPage = info.origin + "/e/" + info.code;
    const r = await fetch(embedPage, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": ST_UA, "Referer": parentUrl || info.origin },
    });
    if (!r.ok) throw new Error("streamtape embed HTTP " + r.status);
    const html = await r.text();

    const found = extractStreamtapeUrl(html, info.origin);
    if (!found) throw new Error("streamtape: tidak ada /get_video di halaman embed");
    if (found.id !== info.code) throw new Error("streamtape: id get_video != kode embed");

    const { title, label } = _labelFromTitle(html);
    const verifyMode = (opts && opts.verify) || "soft";
    let verified = false;
    if (verifyMode !== "off") {
        verified = await _verifyMp4(found.url, embedPage, Math.min(timeoutMs, 8000));
        if (!verified && verifyMode === "strict") {
            throw new Error("streamtape: get_video tidak terverifikasi (bukan video)");
        }
    }
    return {
        file: found.url,
        mp4: found.url,
        kind: "mp4", // WAJIB eksplisit: streamKind() salah kira 'hls'
        provider: "streamtape",
        label: label || "SD",
        title: title,
        expiresAt: found.expiresAt,
        verified: verified,
    };
}

module.exports = { streamtapeResolve, streamtapeEmbedInfo, extractStreamtapeUrl };
