// sohib21.js — PROTOTYPE resolver sohib21.ink -> MP4 vidcuy / HLS asiastream.
// 04 Des 2026 (Zona Cinema). STATUS: PROTOTYPE — BELUM di-deploy, BELUM
// di-push. Wajib cross-review Hermes dulu sebelum dipakai (sesuai keputusan Bos).
// Jangan ganti resolver yang sudah ada; ini SATU JALUR LAGI di /play,
// setelah zonafilmStream, sebelum rantai lk21asia (lihat server-app.js).
//
// Rantai yang terbukti (probe 4 Des 2026 + pre-check live VM muse):
//   WP-JSON search sohib21 -> AJAX p1 (muvipro_player_content, POST polos,
//   tanpa cookie/nonce/Referer) -> DUA bentuk embed:
//   (a) iframe playsobat.xyz/e/<CODE> (CODE MIXED CASE — regex HARUS
//       [A-Za-z0-9_-]+; regex huruf-kecil saja memotong kode dan 404) ->
//       window.payload (DOUBLE-ENCODED: string JSON di dalam string —
//       lihat extractPlaysobatPayload) + kunci AES-256-CBC dari
//       assets/player.js (diambil SAAT RESOLVE, JANGAN hardcode —
//       kunci bisa dirotasi) -> decrypt -> peta server -> VIDCUY
//       (vidcuy.xyz / crotvids.xyz) -> halaman embed statis ->
//       <source src="https://r2.cdnvidcuy.xyz/...mp4"> -> Range GET +
//       Referer embed -> 206 + `ftyp`.
//   (b) iframe langsung https://watch.asiastream.cc/watch?v=<V> ->
//       hash dari pemanggilan sniff() di halaman watch (stabil antar
//       request, terbukti 2x fetch + sama dengan probe) -> master
//       /m3u8/3/<hash>/master.m3u8 -> varian pertama (720p) -> segmen
//       (host dibaca DARI PLAYLIST, mis. asiatik01.site — JANGAN
//       hardcode) -> master 200 + variant 200 + segmen 200 (byte TS
//       0x47). TIDAK butuh Referer khusus (terbukti master/variant/
//       segmen 200 TANPA Referer dari VM muse).
//
// Kontrak (sama seperti juraganfilm/bandar — lihat NOTES):
// - HANYA mengembalikan stream yang terverifikasi hidup.
// - Gagal definitif (tidak ada post / p1 kosong / tanpa iframe / tanpa
//   VIDCUY-asiastream di peta / embed 404-410 / MP4-HLS 404-410 /
//   MP4 403 dengan Referer embed) -> throw Error code "NOT_FOUND"
//   (pemanggil lanjut ke resolver berikut / 404 jujur).
// - Gagal ambigu (5xx / timeout / error jaringan / dekripsi gagal /
//   player.js tanpa kunci) -> throw Error code "TRANSIENT" (JANGAN
//   kembalikan URL yang belum terbukti; pemanggil jatuh ke sumber
//   berikut; judul TIDAK dibunuh permanen).
// - Budget: total resolve dibatasi opts.timeoutMs (default 12000 ms) dan
//   opts.deadlineAt absolut dari /play (dipotong cadangan 2 dtk supaya
//   pemanggil masih sempat jatuh ke 404 jujur). Tiap tahap fetch pakai
//   timeout sendiri; kehabisan budget -> throw code "BUDGET".
"use strict";

const crypto = require("node:crypto");

const SOHIB_BASE = "https://sohib21.ink";
// Domain sohib21 bisa berpindah (pola umum situs LK21); kalau mati, ganti
// SATU konstanta ini. Host embed TIDAK di-hardcode (dibaca dari AJAX/peta).
const SH_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const LANG_TAGS = new Set(["tamil", "hindi", "telugu", "malayalam", "kannada", "punjabi", "bengali",
    "korean", "thai", "japanese", "chinese", "sub-indo", "dubbed", "english"]);
const STOPWORDS = new Set(["the", "a", "an", "of"]);

function _err(code, msg) {
    const e = new Error("sohib21: " + msg);
    e.code = code;
    return e;
}

// ---------------------------------------------------------------------------
// Aturan mapping slug Zona -> { stem, query, year } — sama seperti
// juraganfilm (lihat NOTES juraganfilm §2): digit/tag SETELAH tahun HANYA
// dibuang bila digit/tag itu LANGSUNG mengikuti tahun di slug ASLI.
// avatar-aang-the-last-airbender-2026 -> stem tetap
// avatar-aang-the-last-airbender. Tahun yang hilang (slug tanpa -YYYY)
// -> year null (fallback kanonik dilewati, discovery hanya via search).
// ---------------------------------------------------------------------------
function sohib21SlugParts(slug) {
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

// Bagian-judul dari slug URL hasil sohib21: slug post polos
// "<judul>-<tahun>" (tanpa prefiks nonton-, tanpa sufiks -sub-indo).
// Lepas tahun di ujung, decode, normalisasi ke hyphen. Dipakai untuk
// pencocokan KETAT (kata-per-kata utuh, bukan substring).
function _slugTitlePart(urlSlug) {
    let s = String(urlSlug || "").toLowerCase();
    try { s = decodeURIComponent(s); } catch (e) { /* pakai apa adanya */ }
    s = s.replace(/^\/+|\/+$/g, "");
    s = s.replace(/-(19|20)\d\d$/, "");
    s = s.replace(/[^a-z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
    return s;
}

function _tokens(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
}

// Apakah kandidat WP cocok dengan stem yang dicari (aturan audit ketat)?
// - Judul-slug persis, ATAU sama setelah buang stopword (the/a/an/of).
// - Tahun kandidat vs tahun slug: selisih <= 1 ditoleransi.
// Substring DITOLAK (the-eye ⊂ the-eyes — jebakan yang sama seperti
// juraganfilm; di sohib21 terbukti live: search "inside out 2" memberi
// 10 hit termasuk "Inside Out (2005)" dan "Bo Burnham: The Inside
// Outtakes" — hanya pencocokan ketat yang memilih Inside Out 2 (2024)).
function _candidateMatch(cand, stem, year) {
    const part = _slugTitlePart(cand.slug || "");
    if (!part || !stem) return false;
    if (part === stem) return _yearOk(cand.year, year);
    const a = _tokens(part).filter((w) => !STOPWORDS.has(w));
    const b = _tokens(stem).filter((w) => !STOPWORDS.has(w));
    if (a.length && a.length === b.length && a.every((w, i) => w === b[i])) return _yearOk(cand.year, year);
    return false;
}

function _yearOk(candYear, year) {
    if (!year || !candYear) return true;
    return Math.abs(parseInt(candYear, 10) - parseInt(year, 10)) <= 1;
}

function _stripTags(s) {
    return String(s || "").replace(/<[^>]+>/g, "").trim();
}

// ---------------------------------------------------------------------------
// Registry Referer embed VIDCUY (pola juraganfilm — kenapa bukan query
// ?ref=, lihat NOTES juraganfilm §4): /play mencatat embedUrl per file
// MP4; route /hls membacanya saat meneruskan Referer ke r2.cdnvidcuy.xyz.
// TTL 120 mnt = TTL cache /play, kap 500 entri. TIDAK ada rahasia di sini
// (embedUrl = URL halaman publik vidcuy/crotvids). Probe: Range 206
// JUGA tanpa Referer — registry di sini sebagai pengaman bila hotlink
// check diperketat (dan satu PoP sempat 200 full-file tanpa Referer).
// ---------------------------------------------------------------------------
const _refererByFile = new Map(); // fileUrl -> { embedUrl, ts }
const SOHIB_REFERER_TTL_MS = 120 * 60 * 1000;
const SOHIB_REFERER_MAX = 500;
function registerSohibReferer(fileUrl, embedUrl) {
    if (!fileUrl || !embedUrl) return;
    if (_refererByFile.size >= SOHIB_REFERER_MAX) {
        const k = _refererByFile.keys().next().value;
        _refererByFile.delete(k);
    }
    _refererByFile.set(fileUrl, { embedUrl, ts: Date.now() });
}
function sohib21RefererFor(fileUrl) {
    const e = _refererByFile.get(fileUrl);
    if (!e) return null;
    if (Date.now() - e.ts > SOHIB_REFERER_TTL_MS) { _refererByFile.delete(fileUrl); return null; }
    return e.embedUrl;
}

// ---------------------------------------------------------------------------
// Ekstraksi murni (tanpa network — bisa di-unit-test).
// ---------------------------------------------------------------------------

// Semua iframe di HTML (case-insensitive: AJAX sohib21 memakai
// <iframe src='...'> huruf kecil, tapi ada <IFRAME SRC="..."> huruf
// besar di halaman watch/direct). Kembalikan URL absolut (relatif
// di-resolve terhadap baseUrl) atau [] bila tidak ada.
function extractIframes(html, baseUrl) {
    if (!html) return [];
    const out = [];
    const re = /<iframe\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = re.exec(String(html))) !== null) {
        const raw = (m[1] || "").trim();
        if (!raw || raw === "-" || /^javascript:/i.test(raw)) continue;
        try { out.push(new URL(raw, baseUrl || SOHIB_BASE + "/").toString()); }
        catch (e) { /* URL rusak: lewati */ }
    }
    return out;
}

// window.payload di halaman embed playsobat — DUA bentuk (keduanya
// teramati; yang dipakai hari ini adalah BENTUK B):
//   A) window.payload = {"iv":"...","data":"..."}            (objek)
//   B) window.payload = "{\"iv\":\"...\",\"data\":\"...\"}"    (string JSON
//      di dalam string — JSON.parse DUA kali; parser naif yang
//      mengharapkan "{" langsung setelah "=" GAGAL total di sini,
//      itu bug pre-check ronde 1: payload "tidak ditemukan" padahal ada).
// Kembalikan { iv, data } atau null.
function extractPlaysobatPayload(html) {
    if (!html) return null;
    const s = String(html);
    let m = /window\.payload\s*=\s*(\{[^{}]*\})/.exec(s);
    if (m) {
        try { const o = JSON.parse(m[1]); if (o && o.iv && o.data) return o; } catch (e) { /* coba bentuk B */ }
    }
    m = /window\.payload\s*=\s*"((?:\\.|[^"\\])*)"/.exec(s);
    if (m) {
        try {
            const inner = JSON.parse('"' + m[1] + '"');
            const o = JSON.parse(inner);
            if (o && o.iv && o.data) return o;
        } catch (e) { /* bukan payload */ }
    }
    return null;
}

// Kunci AES dari assets/player.js (536 B, bentuk stabil 4 Des 2026):
//   const key = CryptoJS.enc.Utf8.parse("96fb393f57087e9333cc067bf4aa378e");
// Kunci HARUS 32 byte ASCII (AES-256); bila regex tidak cocok atau
// panjangnya bukan 32 -> null (pemanggil: TRANSIENT — JANGAN hardcode
// kunci hasil probe ini; kunci diambil runtime tiap resolve).
function extractPlayerJsKey(playerJsText) {
    if (!playerJsText) return null;
    const m = /Utf8\.parse\(\s*"([^"]+)"\s*\)/.exec(String(playerJsText));
    if (!m) return null;
    const k = m[1];
    if (Buffer.byteLength(k, "utf8") !== 32) return null;
    return k;
}

// Dekripsi payload playsobat (AES-256-CBC, Pkcs7 — sama seperti
// player.js: key = Utf8(32 char), iv = Base64, data = Base64).
// PENTING: kirim BYTES hasil base64-decode ke decipher (BUKAN string
// base64 — cara itu gagal "bad decrypt", terbukti di probe).
// Kembalikan peta server -> URL (objek) atau throw Error (kunci/iv/
// data rusak -> pemanggil bungkus TRANSIENT).
function decryptPlaysobatPayload(payload, keyStr) {
    const key = Buffer.from(keyStr, "utf8");
    const iv = Buffer.from(payload.iv, "base64");
    const ct = Buffer.from(payload.data, "base64");
    const dec = crypto.createDecipheriv("aes-256-cbc", key, iv);
    const out = Buffer.concat([dec.update(ct), dec.final()]).toString("utf8");
    return JSON.parse(out);
}

// MP4 VIDCUY dari HTML halaman embed (statis, tanpa JS):
// <source src="https://r2.cdnvidcuy.xyz/uploads/videos/...mp4">
// Prioritas tag <source>; fallback URL r2.cdnvidcuy.xyz mana pun yang
// berakhiran .mp4. Kembalikan URL atau null.
function extractVidcuyMp4(html) {
    if (!html) return null;
    const clean = String(html).replace(/\\\//g, "/");
    const mSrc = /<source\b[^>]*?\bsrc\s*=\s*["']([^"']+\.mp4[^"']*)["']/i.exec(clean);
    if (mSrc) return mSrc[1].replace(/[.,;]+$/, "");
    const mR2 = /(https?:\/\/r2\.cdnvidcuy\.xyz[^"'\s<>]+\.mp4)/i.exec(clean);
    if (mR2) return mR2[1].replace(/[.,;]+$/, "");
    return null;
}

// Hash asiastream dari halaman watch:
//   sniff("<v>","3","<hash>",null,[{..."file":".../m3u8/3/<hash>/thumbnails.vtt"...}])
// -> master ada di /m3u8/3/<hash>/master.m3u8 (kandidat lain
//   index/playlist/1080p/720p/480p/hls.m3u8 semua 404 — terbukti probe).
// Fallback: URL thumbnails.vtt, lalu pola /m3u8/3/<hash>/ mana pun.
// Hash = 32 heksadesimal. Kembalikan hash atau null.
function extractAsiastreamHash(watchHtml) {
    if (!watchHtml) return null;
    const s = String(watchHtml);
    let m = /sniff\(\s*"[^"]*"\s*,\s*"3"\s*,\s*"([a-f0-9]{32})"/i.exec(s);
    if (m) return m[1].toLowerCase();
    m = /\/m3u8\/3\/([a-f0-9]{32})\/thumbnails\.vtt/i.exec(s);
    if (m) return m[1].toLowerCase();
    m = /\/m3u8\/3\/([a-f0-9]{32})\//i.exec(s);
    if (m) return m[1].toLowerCase();
    return null;
}

// Nilai server dari peta playsobat (kunci bervariasi per judul; cari
// case-insensitive). Placeholder kosong ("/v/-", "/e/-") = mirror itu
// tidak ada untuk judul tersebut -> null (HARUS dilewati).
function _serverUrl(map, name) {
    if (!map) return null;
    const want = String(name).toUpperCase();
    for (const k of Object.keys(map)) {
        if (String(k).toUpperCase() !== want) continue;
        const v = String(map[k] || "").trim();
        if (!v || /\/v\/-$/.test(v) || /\/e\/-$/.test(v)) return null;
        return v;
    }
    return null;
}

function _isPlaceholderUrl(u) {
    return !u || /\/v\/-$/.test(u) || /\/e\/-$/.test(u);
}

// ---------------------------------------------------------------------------
// Fetch helpers (timeout + UA).
// ---------------------------------------------------------------------------
async function _getText(url, referer, timeoutMs) {
    const r = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": SH_UA, "Referer": referer || SOHIB_BASE + "/" },
    });
    return { status: r.status, finalUrl: r.url || url, text: await r.text() };
}

// Fetch halaman film kanonik TANPA mengikuti redirect ke domain lain.
// Dipakai HANYA oleh langkah kanonik (langkah 2) — halaman lain
// (playsobat/vidcuy/watch) tidak pernah redirect.
// Bukti debug 5 Des 2026 (muse VM): slug tak ada di-redirect sohib21
// ke https://tv8.rebahinxxi.auction/ (203 KB, tanpa data-id/muvipro)
// dan domain itu kadang >15 dtk (timeout 15 s penuh) — mengikuti
// redirect membakar budget dan mengubah NOT_FOUND bersih menjadi
// TRANSIENT (fantastic-four-2007 + zzzqqqq, harness ronde 1+2).
// Dengan redirect:"manual": 3xx ke luar sohib21.ink -> null (soft-404
// bersih); 3xx di dalam sohib21.ink -> ikuti SATU hop (sisa timeout);
// 3xx kedua -> null; 200 -> seperti _getText biasa.
async function _getCanonical(url, referer, timeoutMs) {
    const t0 = Date.now();
    let r = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "manual",
        headers: { "User-Agent": SH_UA, "Referer": referer || SOHIB_BASE + "/" },
    });
    if (r.status >= 300 && r.status < 400) {
        const loc = (r.headers && r.headers.get) ? (r.headers.get("location") || "") : "";
        let next = null;
        try { next = new URL(loc, url).toString(); } catch (e) { /* abaikan */ }
        try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
        if (!next || !next.startsWith(SOHIB_BASE + "/")) return null;
        const leftMs = Math.max(1000, timeoutMs - (Date.now() - t0));
        r = await fetch(next, {
            signal: AbortSignal.timeout(leftMs),
            headers: { "User-Agent": SH_UA, "Referer": referer || SOHIB_BASE + "/" },
        });
        if (r.status >= 300 && r.status < 400) {
            try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
            return null;
        }
        return { status: r.status, finalUrl: r.url || next, text: await r.text() };
    }
    return { status: r.status, finalUrl: r.url || url, text: await r.text() };
}

async function _getHead(url, headers, timeoutMs, maxBytes) {
    const r = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: Object.assign({ "User-Agent": SH_UA }, headers || {}),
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

// Verifikasi hidup MP4 (aturan juraganfilm §3, tanpa retry 202 —
// vidcuy tidak menunjukkan perilaku file-dingin 202; 202 -> TRANSIENT):
// Range GET 1KB + Referer embed -> 206/200 + `ftyp` di 32 byte pertama.
// - 404/410 -> NOT_FOUND. 403 DENGAN Referer embed -> NOT_FOUND
//   (hotlink check deterministik dalam kondisi yang sama persis dengan
//   playback via proxy — kalau di sini 403, di proxy pun 403).
// - 5xx lain / timeout / error jaringan -> TRANSIENT.
async function _verifyMp4Alive(fileUrl, embedUrl, deadlineAt) {
    const leftMs = deadlineAt - Date.now();
    if (leftMs <= 500) throw _err("BUDGET", "verify MP4 kehabisan budget");
    let r;
    try {
        r = await fetch(fileUrl, {
            signal: AbortSignal.timeout(Math.min(leftMs, 8000)),
            headers: { "User-Agent": SH_UA, "Referer": embedUrl, "Range": "bytes=0-1023" },
        });
    } catch (e) {
        throw _err("TRANSIENT", "verify MP4 gagal jaringan/timeout (" + (e && e.message) + ")");
    }
    if (r.status === 404 || r.status === 410) {
        try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
        throw _err("NOT_FOUND", "MP4 vidcuy " + r.status + " (file mati)");
    }
    if (r.status === 403) {
        try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
        throw _err("NOT_FOUND", "MP4 vidcuy 403 dengan Referer embed (hotlink ditolak)");
    }
    if (r.status === 202) {
        try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
        throw _err("TRANSIENT", "verify MP4 status 202 (file belum siap, coba lagi nanti)");
    }
    if (r.status !== 206 && r.status !== 200) {
        try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
        throw _err("TRANSIENT", "verify MP4 status " + r.status + " (bukan 206/200)");
    }
    let chunk = Buffer.alloc(0);
    try {
        const reader = r.body.getReader();
        while (chunk.length < 1024) {
            const { done, value } = await reader.read();
            if (done) break;
            chunk = Buffer.concat([chunk, Buffer.from(value)]).subarray(0, 1024);
            if (chunk.length >= 1024) break;
        }
        await reader.cancel().catch(() => {});
    } catch (e) { /* pakai yang sudah terbaca */ }
    const head = chunk.subarray(0, 16);
    const head32 = chunk.subarray(0, 32);
    if (!head.includes(Buffer.from("ftyp")) || !(head.includes(Buffer.from("isom")) || head32.includes(Buffer.from("avc1")))) {
        throw _err("NOT_FOUND", "MP4 vidcuy bukan video (tanpa ftyp/isom di byte awal)");
    }
    return true;
}

// Verifikasi hidup HLS asiastream (3 tingkat — HANYA yang lolos
// dikembalikan). BEDA dari bandar: baris segmen asiastream TIDAK
// berakhiran .ts (https://asiatik01.site/ts/<base64>.html) — jadi
// segmen dicari sebagai baris non-# PERTAMA di variant playlist, bukan
// pola /\.ts/. Host segmen dibaca dari playlist (bervariasi per video).
// Referer = halaman watch (probe: master/variant/segmen JUGA 200 tanpa
// Referer — Referer di sini konsistensi dengan /hls, bukan syarat).
// - master 200 + #EXTM3U + #EXT-X-STREAM-INF (atau #EXTINF bila
//   playlist varian tunggal) -> variant 200 + #EXTM3U + #EXTINF ->
//   segmen pertama Range GET -> 206/200 + byte pertama 0x47 (sync
//   byte MPEG-TS; server mengabaikan Range dan mengembalikan segmen
//   utuh ~1,5 MB — baca 16 byte pertama lalu batalkan).
// - 404/410 di tingkat mana pun -> NOT_FOUND. 5xx/timeout -> TRANSIENT.
async function _verifyHlsAlive(masterUrl, referer, deadlineAt) {
    const leftMs = () => deadlineAt - Date.now();
    if (leftMs() <= 500) throw _err("BUDGET", "verify HLS kehabisan budget sebelum master");
    let m;
    try {
        m = await _getHead(masterUrl, { "Referer": referer }, Math.min(leftMs(), 5000), 65536);
    } catch (e) {
        throw _err("TRANSIENT", "verify HLS master gagal jaringan/timeout (" + (e && e.message) + ")");
    }
    if (m.status === 404 || m.status === 410) throw _err("NOT_FOUND", "HLS master " + m.status + " (stream mati)");
    if (m.status !== 200) throw _err("TRANSIENT", "verify HLS master status " + m.status);
    if (!m.text.includes("#EXTM3U")) throw _err("NOT_FOUND", "HLS master bukan playlist (#EXTM3U tidak ada)");
    const isMaster = m.text.includes("#EXT-X-STREAM-INF");
    if (!isMaster && !m.text.includes("#EXTINF")) throw _err("NOT_FOUND", "HLS master playlist kosong (tanpa varian/segmen)");

    let variantUrl = masterUrl;
    let variantText = m.text;
    let label = null;
    if (isMaster) {
        const lines = m.text.split("\n").map((x) => x.trim());
        const vi = lines.findIndex((x) => x && !x.startsWith("#"));
        if (vi < 0) throw _err("NOT_FOUND", "HLS master tanpa baris varian");
        // Label dari RESOLUTION di baris #EXT-X-STREAM-INF sebelum varian
        // (varian pertama = 720p di probe: 1280x720, 1,5 Mbps).
        for (let j = vi - 1; j >= 0; j--) {
            const rm = /RESOLUTION=(\d+)x(\d+)/i.exec(lines[j] || "");
            if (rm) { label = rm[2] + "p"; break; }
            if (/^#EXT-X-STREAM-INF/i.test(lines[j] || "")) break;
        }
        try { variantUrl = new URL(lines[vi], masterUrl).toString(); }
        catch (e) { throw _err("NOT_FOUND", "HLS varian URL tidak valid"); }
        if (leftMs() <= 500) throw _err("BUDGET", "verify HLS kehabisan budget sebelum variant");
        let v;
        try {
            v = await _getHead(variantUrl, { "Referer": referer }, Math.min(leftMs(), 5000), 65536);
        } catch (e) {
            throw _err("TRANSIENT", "verify HLS variant gagal jaringan/timeout (" + (e && e.message) + ")");
        }
        if (v.status === 404 || v.status === 410) throw _err("NOT_FOUND", "HLS variant " + v.status + " (stream mati)");
        if (v.status !== 200) throw _err("TRANSIENT", "verify HLS variant status " + v.status);
        if (!v.text.includes("#EXTM3U") || !v.text.includes("#EXTINF")) throw _err("NOT_FOUND", "HLS variant bukan playlist media");
        variantText = v.text;
    }
    const firstSeg = variantText.split("\n").map((x) => x.trim()).find((x) => x && !x.startsWith("#"));
    if (!firstSeg) throw _err("NOT_FOUND", "HLS variant tanpa baris segmen");
    let segUrl;
    try { segUrl = new URL(firstSeg, variantUrl).toString(); }
    catch (e) { throw _err("NOT_FOUND", "HLS segmen URL tidak valid"); }
    if (leftMs() <= 500) throw _err("BUDGET", "verify HLS kehabisan budget sebelum segmen");
    let sStatus, sFirstByte = null;
    try {
        const r = await fetch(segUrl, {
            signal: AbortSignal.timeout(Math.min(leftMs(), 5000)),
            headers: { "User-Agent": SH_UA, "Referer": referer, "Range": "bytes=0-15" },
        });
        sStatus = r.status;
        try {
            const reader = r.body.getReader();
            const { done, value } = await reader.read();
            if (!done && value && value.length) sFirstByte = value[0];
            await reader.cancel().catch(() => {});
        } catch (e) { /* status saja yang dipakai */ }
    } catch (e) {
        throw _err("TRANSIENT", "verify HLS segmen gagal jaringan/timeout (" + (e && e.message) + ")");
    }
    if (sStatus === 404 || sStatus === 410) throw _err("NOT_FOUND", "HLS segmen " + sStatus + " (stream mati)");
    if (sStatus !== 206 && sStatus !== 200) throw _err("TRANSIENT", "verify HLS segmen status " + sStatus + " (bukan 206/200)");
    if (sFirstByte !== null && sFirstByte !== 0x47) throw _err("NOT_FOUND", "HLS segmen bukan MPEG-TS (byte pertama bukan 0x47)");
    return { variantUrl, segmentUrl: segUrl, label };
}

// ---------------------------------------------------------------------------
// Jalur playsobat -> VIDCUY (MP4) atau asiastream (HLS, bila ada di peta).
// ---------------------------------------------------------------------------
async function _resolvePlaysobat(embedUrl, filmUrl, absoluteDeadline, need) {
    let page;
    try {
        page = await _getText(embedUrl, SOHIB_BASE + "/", need(6000));
    } catch (e) {
        if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
        throw _err("TRANSIENT", "halaman playsobat gagal fetch (" + (e && e.message) + ")");
    }
    if (page.status === 404 || page.status === 410) throw _err("NOT_FOUND", "halaman playsobat " + page.status + " (embed mati)");
    if (page.status !== 200) throw _err("TRANSIENT", "halaman playsobat HTTP " + page.status);
    const payload = extractPlaysobatPayload(page.text);
    if (!payload) throw _err("NOT_FOUND", "playsobat tanpa window.payload (format embed berubah?)");
    const mJs = /<script[^>]+src=["']([^"']*player\.js[^"']*)["']/i.exec(page.text);
    if (!mJs) throw _err("TRANSIENT", "playsobat tanpa assets/player.js (tidak bisa ambil kunci)");
    let jsText;
    try {
        const jsUrl = new URL(mJs[1], embedUrl).toString();
        const js = await _getText(jsUrl, embedUrl, need(5000));
        if (js.status !== 200) throw _err("TRANSIENT", "player.js HTTP " + js.status);
        jsText = js.text;
    } catch (e) {
        if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
        throw _err("TRANSIENT", "player.js gagal fetch (" + (e && e.message) + ")");
    }
    const key = extractPlayerJsKey(jsText);
    if (!key) throw _err("TRANSIENT", "player.js tanpa kunci AES (format berubah?)");
    let map;
    try {
        map = decryptPlaysobatPayload(payload, key);
    } catch (e) {
        throw _err("TRANSIENT", "dekripsi playsobat gagal (" + (e && e.message) + ")");
    }
    if (!map || typeof map !== "object") throw _err("TRANSIENT", "dekripsi playsobat bukan peta server");

    // Prioritas 1: VIDCUY (MP4 langsung di HTML statis, tanpa JS).
    const vcRaw = _serverUrl(map, "VIDCUY");
    if (vcRaw && !_isPlaceholderUrl(vcRaw)) {
        let vcUrl;
        try { vcUrl = new URL(vcRaw, embedUrl).toString(); } catch (e) { vcUrl = vcRaw; }
        let vcPage;
        try {
            vcPage = await _getText(vcUrl, embedUrl, need(6000));
        } catch (e) {
            if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
            throw _err("TRANSIENT", "halaman vidcuy gagal fetch (" + (e && e.message) + ")");
        }
        if (vcPage.status === 404 || vcPage.status === 410) throw _err("NOT_FOUND", "halaman vidcuy " + vcPage.status + " (embed mati)");
        if (vcPage.status !== 200) throw _err("TRANSIENT", "halaman vidcuy HTTP " + vcPage.status);
        const mp4 = extractVidcuyMp4(vcPage.text);
        if (!mp4) throw _err("NOT_FOUND", "tidak ada MP4 vidcuy di halaman embed");
        await _verifyMp4Alive(mp4, vcUrl, absoluteDeadline);
        return {
            file: mp4, mp4, kind: "mp4", provider: "sohib21", label: null,
            filmUrl, embedUrl: vcUrl, referer: vcUrl, verified: true,
        };
    }

    // Prioritas 2: asiastream bila ada di peta (belum teramati di
    // playsobat — jalur ini biasanya iframe langsung dari AJAX; ini
    // pengaman murah bila peta membawanya).
    for (const v of Object.values(map)) {
        const s = String(v || "");
        const mAs = /https?:\/\/watch\.asiastream\.cc\/watch\?v=[A-Za-z0-9_-]+/i.exec(s);
        if (mAs) return _resolveAsiastream(mAs[0], filmUrl, absoluteDeadline, need);
    }
    throw _err("NOT_FOUND", "playsobat tanpa VIDCUY/asiastream (hanya " + Object.keys(map).join(",") + ")");
}

// ---------------------------------------------------------------------------
// Jalur asiastream langsung (watch page -> sniff hash -> master -> varian
// -> segmen). Hash stabil antar-request (terbukti 2x fetch + sama dengan
// probe) — URL master yang ter-cache 120 mnt tetap valid.
// ---------------------------------------------------------------------------
async function _resolveAsiastream(watchUrl, filmUrl, absoluteDeadline, need) {
    let page;
    try {
        page = await _getText(watchUrl, SOHIB_BASE + "/", need(6000));
    } catch (e) {
        if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
        throw _err("TRANSIENT", "halaman watch asiastream gagal fetch (" + (e && e.message) + ")");
    }
    if (page.status === 404 || page.status === 410) throw _err("NOT_FOUND", "halaman watch asiastream " + page.status + " (embed mati)");
    if (page.status !== 200) throw _err("TRANSIENT", "halaman watch asiastream HTTP " + page.status);
    const hash = extractAsiastreamHash(page.text);
    if (!hash) throw _err("NOT_FOUND", "halaman watch tanpa sniff()/hash asiastream");
    const master = "https://watch.asiastream.cc/m3u8/3/" + hash + "/master.m3u8";
    const ver = await _verifyHlsAlive(master, watchUrl, absoluteDeadline);
    return {
        hls: master, kind: "hls", provider: "sohib21", label: ver.label || null,
        filmUrl, embedUrl: watchUrl, watchUrl, verified: true,
    };
}

// ---------------------------------------------------------------------------
// Entry utama: slug Zona (mis. "avatar-fire-and-ash-2025") -> MP4 vidcuy
// atau HLS asiastream terverifikasi. Urutan discovery:
//   (1) WP-JSON search (per_page=10) + pencocokan KETAT judul-slug.
//   (2) Bila search tidak menemukan yang cocok DAN ada tahun -> URL
//       kanonik https://sohib21.ink/<stem>-<tahun>/ + data-id dari halaman
//       film (diskriminator: finalUrl harus tetap slug itu + halaman
//       mengandung "muvipro_player_content" — melawan soft-404).
//   (3) AJAX p1 -> iframe (playsobat / asiastream langsung) -> jalur
//       masing-masing. Iframe lain (playcrot, dsb.) dilewati — semuanya
//       mati dari egress VM (lihat NOTES §5).
// ---------------------------------------------------------------------------
async function sohib21Resolve(slug, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || 12000;
    const t0 = Date.now();
    const absoluteDeadline = (opts && opts.deadlineAt)
        ? Math.min(t0 + timeoutMs, opts.deadlineAt - 2000) // cadangan 2 dtk buat pemanggil
        : t0 + timeoutMs;
    const left = () => absoluteDeadline - Date.now();
    const need = (ms) => {
        if (left() <= Math.max(500, ms)) throw _err("BUDGET", "budget sohib21 habis sebelum tahap berikut");
        return Math.min(ms, left());
    };

    const { stem, query, year } = sohib21SlugParts(slug);
    if (!stem || !query) throw _err("NOT_FOUND", "slug kosong setelah mapping");

    // (1) WP-JSON search. Timeout 8000 (bukan 5000): search terukur
    // 3363/3969/5439 ms di debug 5 Des 2026 — situs sedang lambat;
    // timeout 5000 mengubah NOT_FOUND bersih menjadi TRANSIENT.
    let postId = null;
    let filmUrl = null;
    let filmTitle = null;
    try {
        const searchUrl = SOHIB_BASE + "/wp-json/wp/v2/search?search=" + encodeURIComponent(query) + "&per_page=10&subtype=post";
        const r = await fetch(searchUrl, {
            signal: AbortSignal.timeout(need(8000)),
            headers: { "User-Agent": SH_UA },
        });
        if (!r.ok) throw _err("TRANSIENT", "WP search HTTP " + r.status);
        const list = await r.json();
        if (Array.isArray(list)) {
            const cands = [];
            for (const it of list) {
                if (!it || !it.url || it.id === undefined) continue;
                let slugPart = "";
                try { slugPart = new URL(it.url).pathname.replace(/^\/|\/$/g, ""); } catch (e) { continue; }
                const ym = /-(19|20)(\d\d)(?:-|$)/.exec(slugPart);
                const c = { url: it.url, slug: slugPart, title: _stripTags(it.title), year: ym ? ym[1] + ym[2] : null, id: it.id };
                if (_candidateMatch(c, stem, year)) cands.push(c);
            }
            cands.sort((a, b) => {
                const da = year && a.year ? Math.abs(+a.year - +year) : 99;
                const db = year && b.year ? Math.abs(+b.year - +year) : 99;
                return da - db;
            });
            if (cands[0]) { postId = cands[0].id; filmUrl = cands[0].url; filmTitle = cands[0].title; }
        }
    } catch (e) {
        if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
        throw _err("TRANSIENT", "WP search gagal (" + (e && e.message) + ")");
    }

    // (2) Fallback kanonik bila search tidak menemukan yang cocok.
    if (!postId && year) {
        const canon = SOHIB_BASE + "/" + stem + "-" + year + "/";
        if (left() <= 1000) throw _err("BUDGET", "budget sohib21 habis sebelum halaman film");
        let page;
        try {
            page = await _getCanonical(canon, SOHIB_BASE + "/", need(6000));
        } catch (e) {
            if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
            throw _err("TRANSIENT", "halaman film gagal fetch (" + (e && e.message) + ")");
        }
        if (!page) throw _err("NOT_FOUND", "kanonik redirect ke luar sohib21.ink (soft-404)");
        if (page.status === 404 || page.status === 410) throw _err("NOT_FOUND", "tidak ada post sohib21 untuk '" + query + "' (search kosong, kanonik " + page.status + ")");
        if (page.status !== 200) throw _err("TRANSIENT", "halaman film HTTP " + page.status);
        // Diskriminator soft-404: URL akhir harus tetap slug kanonik +
        // halaman harus mengandung pemutar muvipro (bukan homepage).
        let finalSlug = "";
        try { finalSlug = new URL(page.finalUrl).pathname.replace(/^\/|\/$/g, ""); } catch (e) { /* abaikan */ }
        if (_slugTitlePart(finalSlug) !== stem + "-" + year && _slugTitlePart(finalSlug) !== stem) {
            throw _err("NOT_FOUND", "kanonik bukan halaman film (redirect/soft-404 ke " + finalSlug + ")");
        }
        if (!page.text.includes("muvipro_player_content")) {
            throw _err("NOT_FOUND", "kanonik tanpa pemutar muvipro (bukan halaman film)");
        }
        const mId = /data-id=["']?(\d+)["']?/.exec(page.text);
        if (!mId) throw _err("NOT_FOUND", "halaman film tanpa data-id (post_id tidak bisa diambil)");
        postId = mId[1];
        filmUrl = canon;
    }
    if (!postId) throw _err("NOT_FOUND", "tidak ada post sohib21 untuk '" + query + "' (search kosong, tanpa tahun -> tanpa kanonik)");

    // (3) AJAX p1.
    let frag = "";
    try {
        const aj = await fetch(SOHIB_BASE + "/wp-admin/admin-ajax.php", {
            method: "POST",
            signal: AbortSignal.timeout(need(6000)),
            headers: { "User-Agent": SH_UA, "Content-Type": "application/x-www-form-urlencoded" },
            body: "action=muvipro_player_content&tab=p1&post_id=" + encodeURIComponent(String(postId)),
        });
        if (!aj.ok) throw _err("TRANSIENT", "AJAX p1 HTTP " + aj.status);
        frag = await aj.text();
    } catch (e) {
        if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
        throw _err("TRANSIENT", "AJAX p1 gagal (" + (e && e.message) + ")");
    }
    if (!frag || !frag.trim()) throw _err("NOT_FOUND", "AJAX p1 kosong (post tanpa player)");
    const iframes = extractIframes(frag, SOHIB_BASE + "/");
    if (!iframes.length) throw _err("NOT_FOUND", "AJAX p1 tanpa iframe (post tanpa player)");

    let lastErr = null;
    for (const frame of iframes) {
        if (left() <= 1000) throw _err("BUDGET", "budget sohib21 habis sebelum iframe");
        try {
            if (/playsobat\.xyz\/e\//i.test(frame)) {
                const r = await _resolvePlaysobat(frame, filmUrl, absoluteDeadline, need);
                if (r) { if (filmTitle) r.title = r.title || filmTitle; return r; }
            } else if (/watch\.asiastream\.cc\/watch/i.test(frame)) {
                const r = await _resolveAsiastream(frame, filmUrl, absoluteDeadline, need);
                if (r) { if (filmTitle) r.title = r.title || filmTitle; return r; }
            } else {
                lastErr = _err("NOT_FOUND", "iframe bukan playsobat/asiastream (dilewati): " + frame.slice(0, 80));
                continue;
            }
        } catch (e) {
            if (e && e.code === "BUDGET") throw e;
            lastErr = e;
            continue; // coba iframe berikut (kalau ada)
        }
    }
    if (lastErr) {
        if (lastErr && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(lastErr.code)) throw lastErr;
        throw _err("TRANSIENT", "semua iframe gagal (" + (lastErr && lastErr.message) + ")");
    }
    throw _err("NOT_FOUND", "tidak ada iframe playsobat/asiastream di p1");
}

module.exports = {
    sohib21Resolve, sohib21SlugParts, extractPlaysobatPayload, decryptPlaysobatPayload,
    extractPlayerJsKey, extractIframes, extractVidcuyMp4, extractAsiastreamHash,
    registerSohibReferer, sohib21RefererFor, SOHIB_BASE,
    candidateMatch: _candidateMatch, slugTitlePart: _slugTitlePart,
    canonicalFetch: _getCanonical,
};
