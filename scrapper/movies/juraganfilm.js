// juraganfilm.js — PROTOTYPE resolver juraganfilm (tv54.juragan.film) -> MP4 icefile.
// 04 Des 2026 (Zona Cinema). STATUS: PROTOTYPE — BELUM di-deploy, BELUM
// di-push. Wajib cross-review Hermes dulu sebelum dipakai (sesuai keputusan Bos).
// Jangan ganti resolver yang sudah ada; ini SATU JALUR LAGI di /play,
// setelah zonafilmStream, sebelum rantai lk21asia (lihat server-app.js).
//
// Rantai yang terbukti (Probe B, 4 Des 2026, 9/10 sampel sampai byte):
//   WP-JSON search tv54 -> halaman film (iframe jf-frame) -> halaman embed
//   -> URL MP4 icefile (file.mp4) -> Range GET bytes=0-1023 + Referer
//   halaman embed -> 206 + `ftyp` di 16 byte pertama. Tanpa Referer -> 403.
//   URL icefile PERTAMA di halaman embed adalah thumbnail .webp — JANGAN
//   ambil itu; ambil yang mengandung file.mp4, prioritaskan /original/.
//   (Varian encoded/1920x800 terbukti 404 pada Madden.)
//
// Kontrak (lebih ketat dari streamtape — sesuai desain, lihat NOTES):
// - HANYA mengembalikan stream yang terverifikasi hidup (206 + ftyp).
// - Gagal definitif (tidak ada post / tidak ada iframe jf-frame / embed
//   404-410 / MP4 404-410-403-dengan-Referer) -> throw Error code
//   "NOT_FOUND" (pemanggil lanjut ke resolver berikut / 404 jujur).
// - Gagal ambigu (5xx / timeout / error jaringan saat verify) -> throw
//   Error code "TRANSIENT" (JANGAN kembalikan URL yang belum terbukti;
//   pemanggil jatuh ke sumber berikut; judul TIDAK dibunuh permanen).
// - Budget: total resolve dibatasi opts.timeoutMs (default 12000 ms) dan
//   opts.deadlineAt absolut dari /play (dipotong cadangan 2 dtk supaya
//   pemanggil masih sempat jatuh ke 404 jujur). Tiap tahap fetch pakai
//   timeout sendiri; kehabisan budget -> throw code "BUDGET".
"use strict";

const JURAGAN_BASE = "https://tv54.juragan.film";
// Domain bisa berpindah pola tvNN.juragan.film (saat prototype: tv54 hidup,
// terverifikasi 4 Des 2026). Kalau tv54 mati, ganti SATU konstanta ini.
const JG_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const LANG_TAGS = new Set(["tamil", "hindi", "telugu", "malayalam", "kannada", "punjabi", "bengali",
    "korean", "thai", "japanese", "chinese", "sub-indo", "dubbed", "english"]);
const STOPWORDS = new Set(["the", "a", "an", "of"]); // "of" perlu: stargate-the-ark-of-truth <-> stargate-ark-truth (audit TRUE)

function _err(code, msg) {
    const e = new Error("juraganfilm: " + msg);
    e.code = code;
    return e;
}

// ---------------------------------------------------------------------------
// Aturan mapping slug Zona -> { stem, query, year } — FINAL (lihat NOTES §2).
// 1. URL-decode %xx, lowercase.
// 2. Buang karakter selain [a-z0-9- ] (mis. `·` di slug rusak).
// 3. Buang akhiran tahun -YYYY (19xx/20xx).
// 4. DIPERKETAT (cacat sapuan diperbaiki): digit/tag SETELAH tahun HANYA
//    dibuang bila digit/tag itu LANGSUNG mengikuti tahun di slug ASLI
//    (pola -YYYY-<digit> atau -YYYY-<tag-bahasa> — itu part/tag, bukan
//    judul). Digit yang bagian judul TIDAK PERNAH dibuang:
//    vmx-tapes-volume-2-2026 -> stem tetap vmx-tapes-volume-2 (angka 2
//    mengikuti "-volume", bukan tahun). Sapuan lama membuangnya jadi
//    vmx-tapes-volume (salah, walau judulnya tetap ketemu lewat substring).
// 5. Query = stem dengan '-' -> spasi; stem (hyphen) dipakai untuk
//    pencocokan slug URL hasil.
// Tahun yang hilang (slug tanpa -YYYY, mis. "jacked") -> year null;
// canonical fallback dilewati (butuh tahun), discovery hanya via search.
// ---------------------------------------------------------------------------
function juraganSlugParts(slug) {
    let s = decodeURIComponent(String(slug || "")).toLowerCase();
    s = s.replace(/[^a-z0-9\- ]/g, " ").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
    let year = null;
    // Pola -YYYY-<suffix> di AKHIR slug asli: suffix (digit part / tag
    // bahasa) langsung mengikuti tahun -> buang tahun + suffix sekaligus.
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

// Bagian-judul dari slug URL hasil juragan: lepas prefiks "nonton-",
// sufiks "-sub-indo[-jf]" / "-jf" / "-gt", dan tahun. Dipakai untuk
// pencocokan KETAT (kata-per-kata utuh, bukan substring — aturan audit).
// URUTAN PENTING: sufiks dulu, BARU tahun — slug hasil berakhiran
// "-2025-sub-indo", bukan tahun (bug prototype awal: tahun dicopot dulu
// sehingga tidak pernah cocok -> jatuh ke kanonik -> soft-404 untuk
// dante + sorcerer, padahal search mengembalikan keduanya). Slug juga
// di-decode dulu (%c2%b7 di URL sorcerer) dan dinormalisasi ke hyphen.
function _slugTitlePart(urlSlug) {
    let s = String(urlSlug || "").toLowerCase();
    try { s = decodeURIComponent(s); } catch (e) { /* pakai apa adanya */ }
    s = s.replace(/^nonton-/, "");
    s = s.replace(/-sub-indo-jf$/, "").replace(/-sub-indo$/, "")
        .replace(/-jf$/, "").replace(/-gt$/, "");
    s = s.replace(/-(19|20)\d\d$/, "");
    s = s.replace(/[^a-z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
    return s;
}

function _tokens(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
}

// Apakah kandidat WP cocok dengan stem yang dicari (aturan audit ketat)?
// - Judul-slug persis, ATAU sama setelah buang stopword (the/a/an —
//   terbukti: stargate-the-ark-of-truth <-> stargate-ark-truth, 2008).
// - Tahun kandidat vs tahun slug: selisih <= 1 ditoleransi (tahun katalog
//   vs juragan sering meleset 1, mis. in-the-hand-of-dante 2026 <-> 2025).
// Substring DITOLAK (the-eye ⊂ the-eyes, dark -> Dark Forest, dst. —
// 15 false positive sapuan berasal dari sini).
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
    if (!year || !candYear) return true; // tanpa tahun di salah satu sisi -> terima (judul yang menilai)
    return Math.abs(parseInt(candYear, 10) - parseInt(year, 10)) <= 1;
}

function _stripTags(s) {
    return String(s || "").replace(/<[^>]+>/g, "").trim();
}

// ---------------------------------------------------------------------------
// Registry Referer embed (lihat NOTES §4 — kenapa bukan query ?ref=):
// /play mencatat embedUrl per file MP4; route /hls membacanya saat
// meneruskan Referer ke icefile. TTL 120 mnt = TTL cache /play, supaya
// hasil /play yang ter-cache tidak kehilangan Referer-nya. Kap 500 entri.
// TIDAK ada rahasia di sini (embedUrl = URL halaman publik juragan).
// ---------------------------------------------------------------------------
const _refererByFile = new Map(); // fileUrl -> { embedUrl, ts }
const JURAGAN_REFERER_TTL_MS = 120 * 60 * 1000;
const JURAGAN_REFERER_MAX = 500;
function registerJuraganReferer(fileUrl, embedUrl) {
    if (!fileUrl || !embedUrl) return;
    if (_refererByFile.size >= JURAGAN_REFERER_MAX) {
        const k = _refererByFile.keys().next().value;
        _refererByFile.delete(k);
    }
    _refererByFile.set(fileUrl, { embedUrl, ts: Date.now() });
}
function juraganRefererFor(fileUrl) {
    const e = _refererByFile.get(fileUrl);
    if (!e) return null;
    if (Date.now() - e.ts > JURAGAN_REFERER_TTL_MS) { _refererByFile.delete(fileUrl); return null; }
    return e.embedUrl;
}

// ---------------------------------------------------------------------------
// Ekstraksi MP4 dari HTML halaman embed (murni, tanpa network —
// bisa di-unit-test). Kembalikan URL file.mp4 atau null.
// - Hanya URL yang mengandung "file.mp4" (thumbnail .webp pertama
//   otomatis tersingkir — itu jebakan scraper naif, lihat verify.py v1).
// - Prioritas varian /original/ (varian encoded/<WxH> terbukti 404
//   pada Madden); kalau tidak ada, ambil file.mp4 pertama.
// ---------------------------------------------------------------------------
function extractIcefileMp4(html) {
    if (!html) return null;
    const clean = String(html).replace(/\\\//g, "/");
    const found = [...clean.matchAll(/https?:\/\/[a-z0-9.\-]*icefile\.web\.id[^\s"'<>\\]+?file\.mp4/gi)]
        .map((m) => m[0].replace(/[.,;]+$/, ""));
    const uniq = [...new Set(found)];
    if (!uniq.length) return null;
    return uniq.find((u) => /\/original\//i.test(u)) || uniq[0];
}

// Iframe jf-frame di halaman film (diskriminator — BUKAN status 200:
// tv54 soft-404, URL tak ada tetap 200 + redirect ke halaman tag).
// Kembalikan URL embed absolut atau null.
function extractJfFrameEmbed(filmHtml, filmUrl) {
    if (!filmHtml) return null;
    const tags = [...String(filmHtml).matchAll(/<iframe[^>]*>/gi)].map((m) => m[0]);
    for (const tag of tags) {
        const src = /src="([^"]+)"/i.exec(tag);
        if (!src) continue;
        if (/jf-frame/i.test(tag) || /\/embed\//i.test(src[1])) {
            try { return new URL(src[1], filmUrl).toString(); } catch (e) { return src[1]; }
        }
    }
    return null;
}

function _isTagRedirect(finalUrl) {
    try {
        const p = new URL(finalUrl).pathname;
        return /^\/tag\//i.test(p);
    } catch (e) { return false; }
}

async function _getText(url, referer, timeoutMs) {
    const r = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": JG_UA, "Referer": referer || JURAGAN_BASE + "/" },
    });
    // fetch mengikuti redirect; finalUrl dibawa pemanggil via r.url.
    return { status: r.status, finalUrl: r.url || url, text: await r.text() };
}

// Verifikasi hidup (aturan §6): Range GET 1KB + Referer embed.
// - 206 + `ftyp` di 16 byte pertama (isom/avc1 di 32 pertama) -> true.
// - 202 = FILE DINGIN PER-PoP (terbukti live 4 Des 2026 — debug 5b/6):
//   icefile di belakang Cloudflare anycast; PoP FRA sudah hangat (206),
//   PoP CDG dingin (202 {"success":false,"code":202,"retryAfter":3}).
//   Request dari yeyy mendarat acak di FRA/CDG — 202 BUKAN timer
//   (6x poll ke CDG selama 18 dtk tetap 202), melainkan state per-PoP.
//   Karena itu 202 di-retry CEPAT (jeda 0,5 dtk, BUKAN retry-after 3 dtk)
//   dengan header `Connection: close` (koneksi baru tiap percobaan ->
//   berkesempatan pindah PoP; terbukti: 10/12 percobaan cepat -> 206
//   FRA). Maks 8 percobaan dalam budget deadline; kalau habis masih 202
//   -> TRANSIENT (percobaan ini ikut menghangatkan file; /play berikut
//   kemungkinan besar 206 — JANGAN jadikan NOT_FOUND/permanen).
// - 404/410 -> throw NOT_FOUND (file mati). 403 DENGAN Referer embed
//   yang benar -> throw NOT_FOUND juga (hotlink check deterministik
//   dalam kondisi yang sama persis dengan playback via proxy —
//   kalau di sini 403, di proxy pun 403).
// - 5xx lain / timeout / error jaringan -> throw TRANSIENT (fail-safe:
//   jangan bunuh permanen, jangan kembalikan URL belum terbukti).
async function _verifyMp4Alive(fileUrl, embedUrl, deadlineAt) {
    let attempts = 0;
    while (true) {
        attempts++;
        const leftMs = deadlineAt - Date.now();
        if (leftMs <= 500) throw _err("TRANSIENT", "verify MP4 kehabisan budget (masih 202/file dingin?)");
        let r;
        try {
            r = await fetch(fileUrl, {
                signal: AbortSignal.timeout(Math.min(leftMs, 8000)),
                headers: { "User-Agent": JG_UA, "Referer": embedUrl, "Range": "bytes=0-1023", "Connection": "close" },
            });
        } catch (e) {
            throw _err("TRANSIENT", "verify MP4 gagal jaringan/timeout (" + (e && e.message) + ")");
        }
        if (r.status === 202) {
            // File dingin di PoP ini — coba lagi CEPAT di koneksi baru
            // (kemungkinan pindah PoP hangat); retry-after 3 dtk TIDAK
            // dipakai karena 202 ini state per-PoP, bukan timer.
            try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
            if (attempts >= 8 || deadlineAt - Date.now() <= 1000) {
                throw _err("TRANSIENT", "verify MP4 masih 202 setelah " + attempts + " percobaan (file dingin, coba lagi nanti)");
            }
            await new Promise((ok) => setTimeout(ok, 500));
            continue;
        }
        if (r.status === 404 || r.status === 410) {
            try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
            throw _err("NOT_FOUND", "MP4 icefile " + r.status + " (file mati)");
        }
        if (r.status === 403) {
            try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
            throw _err("NOT_FOUND", "MP4 icefile 403 dengan Referer embed (hotlink ditolak)");
        }
        if (r.status !== 206 && r.status !== 200) {
            try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
            throw _err("TRANSIENT", "verify MP4 status " + r.status + " (bukan 206/200)");
        }
        // Baca max 1024 byte pertama lalu batalkan — jangan telan file utuh
        // (server yang mengabaikan Range bisa mengirim file besar).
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
            throw _err("NOT_FOUND", "MP4 icefile bukan video (tanpa ftyp/isom di byte awal)");
        }
        return true;
    }
}

// ---------------------------------------------------------------------------
// Entry utama: slug Zona (mis. "terror-firma-2023") -> MP4 terverifikasi.
// Urutan discovery:
//   (1) WP-JSON search (per_page=10) + pencocokan KETAT judul-slug.
//   (2) Bila search tidak menemukan yang cocok DAN ada tahun -> URL
//       kanonik nonton-<stem>-<tahun>-sub-indo/ (lalu varian -jf) —
//       search terbukti menyembunyikan post benar di balik post senama
//       (ice-cream-man, the-eye, sacrifice — 3 kasus Probe B).
// Tiap kandidat: halaman film HARUS punya iframe jf-frame (kalau tidak:
//   soft-404/tag-redirect, atau player JS-injected seperti
//   the-space-between-us — keduanya = tidak bisa di-scrape statis).
// Lalu halaman embed (404/410 -> mati), ekstrak file.mp4, verifikasi.
// ---------------------------------------------------------------------------
async function juraganfilmResolve(slug, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || 12000;
    const t0 = Date.now();
    const absoluteDeadline = (opts && opts.deadlineAt)
        ? Math.min(t0 + timeoutMs, opts.deadlineAt - 2000) // cadangan 2 dtk buat pemanggil
        : t0 + timeoutMs;
    const left = () => absoluteDeadline - Date.now();
    const need = (ms) => {
        if (left() <= Math.max(500, ms)) throw _err("BUDGET", "budget juragan habis sebelum tahap berikut");
        return Math.min(ms, left());
    };

    const { stem, query, year } = juraganSlugParts(slug);
    if (!stem || !query) throw _err("NOT_FOUND", "slug kosong setelah mapping");

    // (1) WP-JSON search.
    let cand = null;
    try {
        const searchUrl = JURAGAN_BASE + "/wp-json/wp/v2/search?search=" + encodeURIComponent(query) + "&per_page=10&subtype=post";
        const r = await fetch(searchUrl, {
            signal: AbortSignal.timeout(need(5000)),
            headers: { "User-Agent": JG_UA },
        });
        if (!r.ok) throw _err("TRANSIENT", "WP search HTTP " + r.status);
        const list = await r.json();
        if (Array.isArray(list)) {
            const cands = [];
            for (const it of list) {
                if (!it || !it.url) continue;
                let slugPart = "";
                try { slugPart = new URL(it.url).pathname.replace(/^\/|\/$/g, ""); } catch (e) { continue; }
                const ym = /-(19|20)(\d\d)(?:-|$)/.exec(slugPart);
                const c = { url: it.url, slug: slugPart, title: _stripTags(it.title), year: ym ? ym[1] + ym[2] : null };
                if (_candidateMatch(c, stem, year)) cands.push(c);
            }
            // Bila >1 cocok: tahun terdekat dulu, lalu urutan search.
            cands.sort((a, b) => {
                const da = year && a.year ? Math.abs(+a.year - +year) : 99;
                const db = year && b.year ? Math.abs(+b.year - +year) : 99;
                return da - db;
            });
            cand = cands[0] || null;
        }
    } catch (e) {
        if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
        throw _err("TRANSIENT", "WP search gagal (" + (e && e.message) + ")");
    }

    // (2) Fallback kanonik bila search tidak menemukan yang cocok.
    const canonUrls = [];
    if (!cand && year) {
        canonUrls.push(`${JURAGAN_BASE}/nonton-${stem}-${year}-sub-indo/`);
        // Varian stopword-dropped (stargate-the-ark-of-truth -> post-nya
        // stargate-ark-truth-2008): canonical tanpa stopword, sebelum -jf.
        const dropped = _tokens(stem).filter((w) => !STOPWORDS.has(w)).join("-");
        if (dropped && dropped !== stem) canonUrls.push(`${JURAGAN_BASE}/nonton-${dropped}-${year}-sub-indo/`);
        canonUrls.push(`${JURAGAN_BASE}/nonton-${stem}-${year}-sub-indo-jf/`);
    }
    const filmUrls = cand ? [cand.url] : canonUrls;
    if (!filmUrls.length) throw _err("NOT_FOUND", "tidak ada post juragan untuk '" + query + "' (search kosong, tanpa tahun -> tanpa kanonik)");

    let lastReason = "tidak ada kandidat film";
    for (const filmUrl of filmUrls) {
        if (left() <= 1000) throw _err("BUDGET", "budget juragan habis sebelum halaman film");
        let page;
        try {
            page = await _getText(filmUrl, JURAGAN_BASE + "/", need(6000));
        } catch (e) {
            if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
            // Timeout/jaringan pada satu-satunya kandidat = TRANSIENT
            // (jangan disamarkan jadi NOT_FOUND); kalau masih ada URL
            // kanonik berikut, coba itu dulu.
            if (filmUrls.length === 1) throw _err("TRANSIENT", "halaman film gagal fetch (" + (e && e.message) + ")");
            lastReason = "halaman film gagal fetch (" + (e && e.message) + ")";
            continue; // coba URL kanonik berikut (kalau ada)
        }
        if (_isTagRedirect(page.finalUrl)) { lastReason = "soft-404 (redirect ke tag)"; continue; }
        if (page.status === 404 || page.status === 410) { lastReason = "halaman film " + page.status; continue; }
        if (page.status !== 200) { lastReason = "halaman film HTTP " + page.status; continue; }
        const embedUrl = extractJfFrameEmbed(page.text, filmUrl);
        if (!embedUrl) { lastReason = "tidak ada iframe jf-frame (soft-404 / player JS-injected)"; continue; }

        // Halaman embed.
        let embHtml;
        try {
            const emb = await _getText(embedUrl, filmUrl, need(6000));
            if (emb.status === 404 || emb.status === 410) throw _err("NOT_FOUND", "halaman embed " + emb.status + " (embed mati, mis. Stargate)");
            if (emb.status !== 200) throw _err("TRANSIENT", "halaman embed HTTP " + emb.status);
            embHtml = emb.text;
        } catch (e) {
            if (e && ["NOT_FOUND", "TRANSIENT", "BUDGET"].includes(e.code)) throw e;
            if (filmUrls.length === 1) throw _err("TRANSIENT", "halaman embed gagal fetch (" + (e && e.message) + ")");
            lastReason = "halaman embed gagal fetch (" + (e && e.message) + ")";
            continue;
        }
        const file = extractIcefileMp4(embHtml);
        if (!file) { lastReason = "tidak ada file.mp4 icefile di halaman embed"; continue; }

        // Verifikasi hidup — HANYA yang lolos yang dikembalikan.
        // Budget verify = sisa deadline absolut (termasuk retry 202).
        await _verifyMp4Alive(file, embedUrl, absoluteDeadline);
        return {
            file,
            mp4: file,
            kind: "mp4", // WAJIB eksplisit: streamKind() salah kira 'hls' kalau URL tanpa .mp4
            provider: "juraganfilm",
            label: null, // varian /original/ tidak membawa resolusi di path
            title: (cand && cand.title) || null,
            filmUrl,
            embedUrl,
            referer: embedUrl, // Referer WAJIB = halaman embed (tanpa ini icefile 403)
            verified: true,
        };
    }
    throw _err("NOT_FOUND", lastReason);
}

module.exports = {
    juraganfilmResolve, juraganSlugParts, extractIcefileMp4, extractJfFrameEmbed,
    registerJuraganReferer, juraganRefererFor, JURAGAN_BASE,
};
