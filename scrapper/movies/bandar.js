// bandar.js — PROTOTYPE resolver bandarlayarkaca21.com -> HLS byse (SprintCDN).
// 04 Des 2026 (Zona Cinema). STATUS: PROTOTYPE — BELUM di-deploy, BELUM
// di-push. Wajib cross-review Hermes dulu sebelum dipakai (sesuai keputusan Bos).
// Jangan ganti resolver yang sudah ada; ini SATU JALUR LAGI di /play,
// setelah zonafilmStream, sebelum rantai lk21asia (lihat server-app.js).
//
// Rantai yang terbukti (probe 4 Des 2026, VM muse):
//   URL kanonik bandar -> halaman film (window.WS JSON blob) -> embed byse
//   (bysekoze.com /e/<code>) -> byseResolve -> HLS master owphbf24.com
//   -> verifikasi hidup (master 200 + variant 200 + segmen .ts 206).
//   Cat Demon: resolve 1,325 dtk (verifikasi) / 0,78 dtk (probe, token
//   hangat) -> master 647 byte, varian 854x480 (label "1080p" — JUJUR:
//   varian aslinya 480p), variant playlist 200 (110 KB), segmen 206.
//
// Fakta discovery (probe 1-2, VM muse — baca NOTES sebelum mengubah):
// - bandar BUKAN WordPress: /wp-json/* -> 404 nginx. TIDAK ada search:
//   /?s=<apa pun> selalu mengembalikan homepage (200, ~215 KB).
//   Jadi discovery HANYA via URL kanonik (varian slug, di bawah).
// - Halaman film yang tidak ada -> 404 NYATA (nginx 548 byte), bukan
//   soft-404 — diskriminator halaman adalah status + window.WS.
// - Slug bandar TIDAK konsisten soal stopword: "the-fabric-2022" dan
//   "the-pitt-2025" MEMPERTAHANKAN "the-", tapi Cat Demon membuang
//   semua stopword (Zona "the-legend-of-the-cat-demon-2024" -> bandar
//   "legend-cat-demon-2024"). Karena itu dicoba 3 varian berurutan:
//   (1) stem persis, (2) stem tanpa stopword {the,a,an,of},
//   (3) stem tanpa artikel depan saja. Varian (2) yang kena Cat Demon.
// - Series: window.WS type="series" + episodes berisi N episode
//   (fringe-2008: 100, the-pitt-2025: 30) -> scope patch ini FILM saja;
//   series -> NOT_FOUND beralasan (follow-up, lihat NOTES).
// - Embed: sejauh ini selalu SATU server ("p2p"), satu embed byse.
//   byse.js TIDAK perlu diubah (byseEmbedInfo domain-agnostic).
// - PoW bysekoze: difficulty 16 (probe 4, 2 kode segar) — BUKAN 24
//   seperti bysesayeveum. Solve inline ~0,3 dtk, jadi token dingin
//   BUKAN bottleneck di sini; warmer tidak wajib untuk bandar.
// - Referer master owphbf24: 200 dengan Referer layarkaca21.city,
//   TANPA Referer, maupun Referer bandar (probe 3, ketiganya 200 +
//   647 byte + #EXT-X-STREAM-INF). Pemetaan /hls + warmPlayCache yang
//   ada (owphbf24 -> https://layarkaca21.city/) SUDAH cocok —
//   TIDAK ada perubahan /hls di patch ini.
//
// Kontrak (sama seperti juraganfilm — lihat NOTES juraganfilm):
// - HANYA mengembalikan stream yang terverifikasi hidup (master +
//   variant + segmen pertama).
// - Gagal definitif (halaman 404 semua varian / tanpa window.WS /
//   series / tanpa embed byse / HLS 404-410) -> throw Error code
//   "NOT_FOUND" (pemanggil lanjut ke resolver berikut / 404 jujur).
// - Gagal ambigu (5xx / timeout / error jaringan / byseResolve gagal)
//   -> throw Error code "TRANSIENT" (JANGAN kembalikan URL yang belum
//   terbukti; pemanggil jatuh ke sumber berikut; judul TIDAK dibunuh
//   permanen).
// - Budget: total resolve dibatasi opts.timeoutMs (default 12000 ms) dan
//   opts.deadlineAt absolut dari /play (dipotong cadangan 2 dtk supaya
//   pemanggil masih sempat jatuh ke 404 jujur). Tiap tahap fetch pakai
//   timeout sendiri; kehabisan budget -> throw code "BUDGET".
"use strict";

const { byseResolve, byseEmbedInfo } = require("./byse");

const BANDAR_BASE = "https://bandarlayarkaca21.com";
// Domain bandar bisa berpindah (pola umum situs LK21); kalau mati, ganti
// SATU konstanta ini. Embed host TIDAK di-hardcode (dibaca dari window.WS).
const BD_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const LANG_TAGS = new Set(["tamil", "hindi", "telugu", "malayalam", "kannada", "punjabi", "bengali",
    "korean", "thai", "japanese", "chinese", "sub-indo", "dubbed", "english"]);
const STOPWORDS = new Set(["the", "a", "an", "of"]);

function _err(code, msg) {
    const e = new Error("bandar: " + msg);
    e.code = code;
    return e;
}

function _tokens(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
}

// ---------------------------------------------------------------------------
// Aturan mapping slug Zona -> { stem, query, year } — sama seperti
// juraganfilm (lihat NOTES juraganfilm §2): digit/tag SETELAH tahun HANYA
// dibuang bila digit/tag itu LANGSUNG mengikuti tahun di slug ASLI.
// family-plan-2-2025 -> stem tetap family-plan-2 (angka 2 mengikuti
// "-plan", bukan tahun). Tahun yang hilang -> year null (varian kanonik
// tanpa tahun tetap dicoba).
// ---------------------------------------------------------------------------
function bandarSlugParts(slug) {
    let s = decodeURIComponent(String(slug || "")).toLowerCase();
    s = s.replace(/[^a-z0-9\- ]/g, " ").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
    let year = null;
    let m = /-(19|20)(\d\d)-(\d{1,2})$/.exec(s);
    if (m) {
        year = m[1] + m[2];
        s = s.slice(0, m.index);
    } else {
        m = /-(19|20)(\d\d)-([a-z]+)$/.exec(s);
        if (m && LANG_TAGS.has(m[3])) {
            year = m[1] + m[2];
            s = s.slice(0, m.index);
        } else {
            m = /-(19|20)(\d\d)$/.exec(s);
            if (m) {
                year = m[1] + m[2];
                s = s.slice(0, m.index);
            }
        }
    }
    const query = s.replace(/-/g, " ").replace(/\s+/g, " ").trim();
    return { stem: s, query, year };
}

// Varian URL kanonik bandar, urutan coba (murni, tanpa network —
// bisa di-unit-test). Alasan urutan: lihat header file.
//   (1) stem persis + tahun — the-fabric-2022, orangutan-2026.
//   (2) stem tanpa stopword {the,a,an,of} + tahun — Cat Demon:
//       the-legend-of-the-cat-demon-2024 -> legend-cat-demon-2024.
//   (3) stem tanpa artikel depan saja + tahun — jalan tengah bila
//       bandar hanya membuang artikel depan (belum ada kasus live,
//       tapi murah: 1 GET ~0,5 dtk).
// Tanpa tahun, varian yang sama tanpa "-YYYY".
function bandarCanonUrls(slug) {
    const { stem, year } = bandarSlugParts(slug);
    if (!stem) return [];
    const urls = [];
    const push = (s) => {
        if (!s) return;
        const u = BANDAR_BASE + "/" + s + (year ? "-" + year : "") + "/";
        if (!urls.includes(u)) urls.push(u);
    };
    push(stem);
    const dropped = _tokens(stem).filter((w) => !STOPWORDS.has(w)).join("-");
    if (dropped && dropped !== stem) push(dropped);
    const noLead = stem.replace(/^(the|a|an)-/, "");
    if (noLead && noLead !== stem && noLead !== dropped) push(noLead);
    return urls;
}

// ---------------------------------------------------------------------------
// Parse window.WS dari HTML halaman film (murni — bisa di-unit-test).
// Blob: <script>window.WS = {"movieId":...,"sources":[...],"episodes":{}};</script>
// Parser hitung-kurung (melewati isi string + escape) supaya aman terhadap
// `};` di dalam nilai string dan blob multi-baris. Kembalikan objek WS
// atau null (tidak ada / JSON rusak).
// ---------------------------------------------------------------------------
function extractWindowWS(html) {
    if (!html) return null;
    const s = String(html);
    const i = s.indexOf("window.WS");
    if (i < 0) return null;
    const eq = s.indexOf("=", i);
    if (eq < 0) return null;
    const start = s.indexOf("{", eq);
    if (start < 0) return null;
    let depth = 0, inStr = false, esc = false;
    for (let j = start; j < s.length; j++) {
        const ch = s[j];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === "\\") esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === "{") depth++;
        else if (ch === "}") {
            depth--;
            if (depth === 0) {
                try { return JSON.parse(s.slice(start, j + 1)); }
                catch (e) { return null; }
            }
        }
    }
    return null;
}

async function _getText(url, timeoutMs) {
    const r = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": BD_UA, "Referer": BANDAR_BASE + "/" },
    });
    return { status: r.status, finalUrl: r.url || url, text: await r.text() };
}

async function _getHead(url, headers, timeoutMs, maxBytes) {
    const r = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: Object.assign({ "User-Agent": BD_UA }, headers || {}),
    });
    let txt = "";
    try {
        const reader = r.body.getReader();
        while (txt.length < (maxBytes || 65536)) {
            const { done, value } = await reader.read();
            if (done) break;
            txt += Buffer.from(value).toString("utf8");
        }
        await reader.cancel().catch(() => {});
    } catch (e) { /* pakai yang sudah terbaca */ }
    return { status: r.status, text: txt };
}

// Verifikasi hidup HLS (3 tingkat — HANYA yang lolos dikembalikan):
//   master 200 + #EXTM3U + #EXT-X-STREAM-INF (atau #EXTINF bila
//   playlist varian tunggal) -> variant playlist 200 + #EXTM3U +
//   #EXTINF + baris segmen .ts -> segmen pertama Range GET 206
//   (200 dengan body juga diterima — CDN yang mengabaikan Range).
// - 404/410 di tingkat mana pun -> throw NOT_FOUND (stream mati).
// - 5xx lain / timeout / error jaringan -> throw TRANSIENT.
// Referer master/variant/segmen mengikuti pemetaan /hls yang ada:
// owphbf24 -> https://layarkaca21.city/ (terbukti probe 3: master 200
// dengan Referer itu, tanpa Referer, maupun Referer bandar — ketiganya
// 200; CDN ini tidak mengecek Referer untuk master, tapi konsistensi
// dengan /hls menjaga perilaku proxy tetap sama dengan verify).
async function _verifyHlsAlive(masterUrl, deadlineAt) {
    const ref = "https://layarkaca21.city/";
    const leftMs = () => deadlineAt - Date.now();
    if (leftMs() <= 500) throw _err("BUDGET", "verify HLS kehabisan budget sebelum master");
    let m;
    try {
        m = await _getHead(masterUrl, { "Referer": ref }, Math.min(leftMs(), 5000), 65536);
    } catch (e) {
        throw _err("TRANSIENT", "verify HLS master gagal jaringan/timeout (" + (e && e.message) + ")");
    }
    if (m.status === 404 || m.status === 410) throw _err("NOT_FOUND", "HLS master " + m.status + " (stream mati)");
    if (m.status !== 200) throw _err("TRANSIENT", "verify HLS master status " + m.status);
    if (!m.text.includes("#EXTM3U")) throw _err("NOT_FOUND", "HLS master bukan playlist (#EXTM3U tidak ada)");
    const isMaster = m.text.includes("#EXT-X-STREAM-INF");
    if (!isMaster && !m.text.includes("#EXTINF")) throw _err("NOT_FOUND", "HLS master playlist kosong (tanpa varian/segmen)");

    // Playlist varian tunggal (media playlist langsung) -> segmen dari sini.
    let variantUrl = masterUrl;
    let variantText = m.text;
    if (isMaster) {
        const firstVariant = m.text.split("\n").map((x) => x.trim()).find((x) => x && !x.startsWith("#"));
        if (!firstVariant) throw _err("NOT_FOUND", "HLS master tanpa baris varian");
        try { variantUrl = new URL(firstVariant, masterUrl).toString(); }
        catch (e) { throw _err("NOT_FOUND", "HLS varian URL tidak valid"); }
        if (leftMs() <= 500) throw _err("BUDGET", "verify HLS kehabisan budget sebelum variant");
        let v;
        try {
            v = await _getHead(variantUrl, { "Referer": ref }, Math.min(leftMs(), 5000), 65536);
        } catch (e) {
            throw _err("TRANSIENT", "verify HLS variant gagal jaringan/timeout (" + (e && e.message) + ")");
        }
        if (v.status === 404 || v.status === 410) throw _err("NOT_FOUND", "HLS variant " + v.status + " (stream mati)");
        if (v.status !== 200) throw _err("TRANSIENT", "verify HLS variant status " + v.status);
        if (!v.text.includes("#EXTM3U") || !v.text.includes("#EXTINF")) throw _err("NOT_FOUND", "HLS variant bukan playlist media");
        variantText = v.text;
    }
    const firstSeg = variantText.split("\n").map((x) => x.trim()).find((x) => x && !x.startsWith("#") && /\.ts(\?|$)/i.test(x));
    if (!firstSeg) throw _err("NOT_FOUND", "HLS variant tanpa segmen .ts");
    let segUrl;
    try { segUrl = new URL(firstSeg, variantUrl).toString(); }
    catch (e) { throw _err("NOT_FOUND", "HLS segmen URL tidak valid"); }
    if (leftMs() <= 500) throw _err("BUDGET", "verify HLS kehabisan budget sebelum segmen");
    let s;
    try {
        const r = await fetch(segUrl, {
            signal: AbortSignal.timeout(Math.min(leftMs(), 5000)),
            headers: { "User-Agent": BD_UA, "Referer": ref, "Range": "bytes=0-3" },
        });
        try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
        s = { status: r.status };
    } catch (e) {
        throw _err("TRANSIENT", "verify HLS segmen gagal jaringan/timeout (" + (e && e.message) + ")");
    }
    if (s.status === 404 || s.status === 410) throw _err("NOT_FOUND", "HLS segmen " + s.status + " (stream mati)");
    if (s.status !== 206 && s.status !== 200) throw _err("TRANSIENT", "verify HLS segmen status " + s.status + " (bukan 206/200)");
    return { variantUrl, segmentUrl: segUrl };
}

// ---------------------------------------------------------------------------
// Entry utama: slug Zona (mis. "the-legend-of-the-cat-demon-2024") -> HLS
// terverifikasi. Urutan discovery: varian URL kanonik (bandarCanonUrls)
// satu-satu; halaman pertama yang memberi window.WS film dipakai.
//   - Halaman 404/410, 200 tanpa window.WS, atau series -> coba varian
//     berikut (halaman yang benar mungkin memakai bentuk slug lain).
//   - Begitu halaman FILM terkonfirmasi, embed-nya dicoba semua:
//     byseResolve gagal / HLS mati -> throw langsung (pindah varian
//     TIDAK akan memperbaiki embed; halaman sudah benar).
//   - Embed non-byse dilewati (saat ini bandar hanya memakai byse;
//     bila muncul host lain, tambah resolvernya di sini).
// ---------------------------------------------------------------------------
async function bandarResolve(slug, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || 12000;
    const t0 = Date.now();
    const absoluteDeadline = (opts && opts.deadlineAt)
        ? Math.min(t0 + timeoutMs, opts.deadlineAt - 2000) // cadangan 2 dtk buat pemanggil
        : t0 + timeoutMs;
    const left = () => absoluteDeadline - Date.now();
    const need = (ms) => {
        if (left() <= Math.max(500, ms)) throw _err("BUDGET", "budget bandar habis sebelum tahap berikut");
        return Math.min(ms, left());
    };

    const urls = bandarCanonUrls(slug);
    if (!urls.length) throw _err("NOT_FOUND", "slug kosong setelah mapping");

    let lastReason = "tidak ada kandidat halaman bandar";
    let seriesReason = null; // Varian yang ternyata series lebih informatif
    // daripada 404 varian berikut (mis. the-pitt-2025: varian 1 series,
    // varian 2 pitt-2025 404 — alasan akhir harus "series", bukan 404).
    for (const filmUrl of urls) {
        if (left() <= 1000) throw _err("BUDGET", "budget bandar habis sebelum halaman film");
        let page;
        try {
            page = await _getText(filmUrl, need(6000));
        } catch (e) {
            if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
            if (urls.length === 1) throw _err("TRANSIENT", "halaman film gagal fetch (" + (e && e.message) + ")");
            lastReason = "halaman film gagal fetch (" + (e && e.message) + ")";
            continue; // coba varian slug berikut (kalau ada)
        }
        if (page.status === 404 || page.status === 410) { lastReason = "halaman film " + page.status + " (" + filmUrl + ")"; continue; }
        if (page.status !== 200) { lastReason = "halaman film HTTP " + page.status + " (" + filmUrl + ")"; continue; }
        const ws = extractWindowWS(page.text);
        if (!ws) { lastReason = "halaman film 200 tanpa window.WS (" + filmUrl + ")"; continue; }
        if (ws.type !== "movie") { seriesReason = "series (type=" + (ws.type || "?") + ") — belum didukung (" + filmUrl + ")"; lastReason = seriesReason; continue; }
        const epCount = ws.episodes ? Object.keys(ws.episodes).length : 0;
        if (epCount > 0) { seriesReason = "series (" + epCount + " episode) — belum didukung (" + filmUrl + ")"; lastReason = seriesReason; continue; }
        const sources = Array.isArray(ws.sources) ? ws.sources : [];
        const embeds = [];
        for (const src of sources) {
            if (!src || src.type !== "embed" || !src.url) continue;
            if (!byseEmbedInfo(src.url)) continue; // embed non-byse: dilewati
            embeds.push(src.url);
        }
        if (!embeds.length) throw _err("NOT_FOUND", "film bandar tanpa embed byse (" + filmUrl + ")");

        // Halaman film terkonfirmasi — coba semua embed; gagal di sini
        // = gagal definitif/ambigu untuk judul ini (jangan pindah varian).
        let lastEmbedErr = null;
        for (const embedUrl of embeds) {
            if (left() <= 1000) throw _err("BUDGET", "budget bandar habis sebelum byseResolve");
            let byse;
            try {
                byse = await byseResolve(embedUrl, filmUrl, { deadlineAt: absoluteDeadline });
            } catch (e) {
                // byseResolve tanpa .code (Error biasa): bungkus TRANSIENT.
                // Kalau budget sudah habis saat gagal -> BUDGET, bukan TRANSIENT.
                if (left() <= 500) throw _err("BUDGET", "budget bandar habis saat byseResolve");
                lastEmbedErr = _err("TRANSIENT", "byseResolve gagal (" + (e && e.message) + ")");
                continue;
            }
            if (!byse || !byse.hls) { lastEmbedErr = _err("TRANSIENT", "byseResolve tanpa HLS"); continue; }
            try {
                await _verifyHlsAlive(byse.hls, absoluteDeadline);
            } catch (e) {
                if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) { lastEmbedErr = e; continue; }
                lastEmbedErr = _err("TRANSIENT", "verify HLS gagal (" + (e && e.message) + ")");
                continue;
            }
            return {
                hls: byse.hls,
                kind: "hls",
                provider: "bandar",
                label: byse.label || null, // JUJUR: label "1080p" byse, varian aslinya 854x480 (Cat Demon)
                title: (byse && byse.title) || (ws && ws.slug) || null,
                filmUrl,
                embedUrl,
                verified: true,
            };
        }
        throw lastEmbedErr || _err("NOT_FOUND", "semua embed bandar gagal");
    }
    throw _err("NOT_FOUND", seriesReason || lastReason);
}

module.exports = {
    bandarResolve, bandarSlugParts, bandarCanonUrls, extractWindowWS, BANDAR_BASE,
};
