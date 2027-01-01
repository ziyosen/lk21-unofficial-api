/* Desain sumber (31 Des 2026, perintah Bos): film + series update HANYA
   lk21official (tv1.lk21official.dev + tv13 + tv14 .cc), maraton drakor
   HANYA tv1.nontondrama.vip, genre bebas dari domain itu, Dewasa 18+
   tetap lk21movie.mom/tompkinsworkforceny.org/nontonfilm21.live
   (adult.js tidak disentuh). Mirror lama (lk21asia/layarkaca21/idlix/
   zonafilm/film21/indoxxidlix) dimatikan di sini supaya env Railway/VM
   lama tidak menghidupkannya lagi: gabungan 9 base itulah yang membuat
   isi halaman tidak sesuai total pagination (isi 221, total 1913;
   tahun 1974 halaman 8 dari 7). dotenv tidak menimpa process.env yang
   sudah terisi, jadi kunci ini menang di Railway maupun VM. */
process.env.LK21_BASE_MOVIE = "https://tv1.lk21official.dev/";
process.env.LK21_BASE_MOVIE_2 = "https://tv13.lk21official.cc/";
process.env.LK21_BASE_MOVIE_3 = "https://tv14.lk21official.cc/";
delete process.env.LK21_BASE_MOVIE_4;
delete process.env.LK21_BASE_MOVIE_5;
delete process.env.LK21_BASE_MOVIE_6;
delete process.env.LK21_BASE_MOVIE_7;
delete process.env.LK21_BASE_TV12;
process.env.LK21_BASE_TV13 = "https://tv13.lk21official.cc/";
process.env.LK21_BASE_TV14 = "https://tv14.lk21official.cc/";
process.env.LK21_BASE_NONTONDRAMA = "https://tv1.nontondrama.vip/";
process.env.LK21_BASE_MOVIELINKS_2 = "https://tv13.lk21official.cc/";
process.env.LK21_BASE_MOVIELINKS_3 = "https://tv14.lk21official.cc/";
process.env.LK21_BASE_SERIES = "https://tv13.lk21official.cc/";
process.env.LK21_BASE_SERIES_2 = "https://tv14.lk21official.cc/";
process.env.LK21_BASE_SERIES_3 = "https://tv1.lk21official.dev/";
delete process.env.LK21_BASE_SERIES_4;
const express = require("express");
const cheerio = require("cheerio");
const { ambil } = require("./scrapper/fetcher");
const { gdframeResolve } = require("./scrapper/gdframe");
const { byseResolve, startByseWarmer } = require("./scrapper/movies/byse");
// Pre-warm + refresh token captcha byse di background (diff 24 butuh puluhan
// detik PoW; jangan blokir /play). Daftar target di byse-targets.json.
try { startByseWarmer(); } catch (e) { console.error("byse warmer gagal start:", e && e.message); }
const { movieBases } = require("./scrapper/bases");
const { cleanTitle, canonicalSlug } = require("./scrapper/title");
const { wpTitleBySlug, zonafilmStream, wpSlugByTitle } = require("./scrapper/movies/wpsource");
const { sohib21Resolve, registerSohibReferer, sohib21RefererFor } = require("./scrapper/movies/sohib21"); // sohib21 (prototype 04 Des 2026)
const { juraganfilmResolve, registerJuraganReferer, juraganRefererFor } = require("./scrapper/movies/juraganfilm"); // juraganfilm (prototype 04 Des 2026)
const { bandarResolve } = require("./scrapper/movies/bandar"); // bandar (prototype 04 Des 2026)
const { isAdultSlug, getAdultByCategory, getAdultSourceSlugs, adultStream, adultPlay } = require("./scrapper/movies/adult"); // Dewasa 18+ terpisah (19 Des 2026)
const cors = require("cors");
const morgan = require("morgan");
require("dotenv").config();

const {
    getGenresMovies,
    getMovieByGenre,
    getAdultSlugs,
    isAdultGenreLabel,
    getCountriesMovies,
    getMovieByCountry,
    getYearsMovies,
    getMovieByYears,
    searchMovie,
    latestMovies,
    populerMovies,
    streamMovies
} = require("./scrapper/movies");

const { 
    getGenresSeries,
    getSeriesByGenre,
    getCountriesSeries,
    getSeriesByCountry,
    getYearsSeries,
    getSeriesByYears,
    streamSeries,
    getEpisode,
    latestSeries,
    getNontondramaListing,
    getNontondramaDetail,
    nontondramaEpisodeHls

 } = require("./scrapper/series");
const app = express();
const PORT = process.env.PORT || 3000;
// Base publik untuk link HLS — kalau diisi (mis. https://bridge.xinquins.de5.net/lk21-api),
// URL hls jadi ABSOLUT ke situ (VPS, tanpa timeout Vercel); kalau kosong tetap relatif.
const HLS_PUBLIC_BASE = (process.env.HLS_PUBLIC_BASE || "").replace(/\/+$/, "");
function hlsUrl(fileUrl) {
    const path = "/hls?u=" + encodeURIComponent(fileUrl);
    return HLS_PUBLIC_BASE ? HLS_PUBLIC_BASE + path : path;
}

// Jenis stream dari URL: 'mp4' (progressive, vidara streamix.so) atau 'hls'.
// Vidara kadang kembalikan MP4, bukan m3u8 — player harus putar native.
function streamKind(fileUrl) {
    return /\.mp4(\?|$)/i.test(fileUrl || '') ? 'mp4' : 'hls';
}

// File sharer yang terbukti SALAH ISI (3 Des 2026): label/nama file cocok
// dengan judulnya tapi durasi/isi film lain — mis. Solo Leveling:
// ReAwakening dilayani file 90 menit padahal film aslinya ~116 menit.
// Dilewati supaya rantai jatuh ke resolver berikut (movieMuvipro/vidara).
// Tambah entri baru di sini kalau ada file salah isi lain yang terkonfirmasi.
const SHARER_BAD_FILES = new Set([
    "https://seneng.store/v/driveid-199706-webrip-1080-terbit21-com-solo-leveling-reawakening-2024.m3u8",
]);

// File gdframe salah isi yang terkonfirmasi (3 Des 2026): Solo Leveling:
// ReAwakening via gdframe = film lain 90,2 mnt (1.572 segmen), padahal film
// aslinya 115,8 mnt. Dilewati supaya /play dan /stream tidak menyajikan
// film yang salah kalau rantai vidara gagal dan jatuh ke gdframe. Tambah
// entri baru di sini kalau ada file gdframe salah isi lain yang terkonfirmasi.
// Kunci stabil file ini = param `s` hlsplaylist.php (sama di semua resolve);
// idhls bervariasi formatnya (kadang + ".m3u8"), jadi dicocokkan juga dalam
// bentuk ter-decode (lihat isGdframeBadFile).
const GDFRAME_BAD_FILES = new Set([
    "bU1jUkZmNEdYNkZSQjJRVVJUSnlHaGprbEh2VC8ySUhKSGx0NWRacUlUUT0",
    "c1ZIenFQOGppQlV4VlFJVFhBSEpxZU1UY043Y0x6TndCM1pOMngrbUQ0Mml2cE93dmZKYTlnWSthclNEbzNDTw==",
]);
function isGdframeBadFile(hlsFinal) {
    if (!hlsFinal) return false;
    let decoded = hlsFinal;
    try { decoded = decodeURIComponent(hlsFinal); } catch (e) {}
    for (const id of GDFRAME_BAD_FILES) if (hlsFinal.includes(id) || decoded.includes(id)) return true;
    return false;
}

// Jalur baru (tema lk21official.website): sharer.link 540.php -> m3u8 langsung.
// POST movie=<slug> dgn Referer; balas JSON {success, player, data:[{file,label,type}]}.
async function sharerHls(slug) {
    const body = new URLSearchParams({
        r: (process.env.LK21_BASE_MOVIE || "") + slug,
        d: "sharer.link"
    });
    const resp = await fetch("https://sharer.link/540.php?movie=" + encodeURIComponent(slug), {
        signal: AbortSignal.timeout(10000),
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "Referer": "https://sharer.link/p2p.php?movie=" + encodeURIComponent(slug),
            "User-Agent": "Mozilla/5.0"
        },
        body: body
    });
    const j = await resp.json();
    if (!j || !j.success || !Array.isArray(j.data) || !j.data.length) return null;
    const cands = j.data.filter(function (x) { return x && x.file && /\.(m3u8|mp4)(\?|$)/i.test(x.file) && !SHARER_BAD_FILES.has(x.file); });
    if (!cands.length) return null;
    const src = cands.find(function (x) { return /540/.test(x.label || ""); }) || cands[0];
    if (!src || !src.file) return null;
    return { file: src.file, poster: (j.player && j.player.poster_file) ? j.player.poster_file : null };
}

// Episode series lk21asia: halaman /eps/<slug>/ -> post_id + tab player ->
// admin-ajax muvipro_player_content -> iframe vidara.to -> /api/stream -> m3u8.
// Token vidara dibuat fresh tiap /api/stream; /play memanggilnya saat request
// sehingga URL yang dikembalikan ke frontend masih baru.

// Cek cepat apakah URL stream masih hidup (host tidak down).
// HEAD dulu, fallback ke GET Range bila HEAD ditolak. Timeout 3 dtk.
// Dipakai vidaraHls supaya /play tidak mengembalikan link mati
// (mis. streamix.so 521) — caller jatuh ke resolver/tab berikutnya.
async function isStreamAlive(fileUrl) {
    const headers = { "User-Agent": "Mozilla/5.0", "Referer": "https://vidara.to/" };
    try {
        const r = await fetchChecked(fileUrl, { signal: AbortSignal.timeout(3000), method: "HEAD", headers });
        if (r.status >= 200 && r.status < 400) return true;
        if (r.status === 405 || r.status === 501) throw new Error("head-not-allowed");
        return false;
    } catch (e) {
        try {
            const r2 = await fetchChecked(fileUrl, { signal: AbortSignal.timeout(3000), headers: { ...headers, "Range": "bytes=0-1023" } });
            return r2.status >= 200 && r2.status < 400;
        } catch (e2) { return false; }
    }
}

async function vidaraHls(filecode) {
    // vidara API kadang gagal transient ("fetch failed") — coba ulang 3x
    // sebelum menyerah (terbukti 28 Nov: percobaan ke-1 gagal, ke-2 berhasil).
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const resp = await fetch("https://vidara.to/api/stream", {
                signal: AbortSignal.timeout(10000),
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Referer": "https://vidara.to/e/" + filecode,
                    "User-Agent": "Mozilla/5.0"
                },
                body: JSON.stringify({ filecode: filecode, device: "web", codecs: [] })
            });
            const j = await resp.json();
            if (j && j.streaming_url && /\.(m3u8|mp4)(\?|$)/i.test(j.streaming_url)) {
                allowDynamicHost(j.streaming_url);
                // (A) Jangan kembalikan link mati: kalau host down (mis. streamix
                // 521), kembalikan null supaya caller coba tab/resolver berikutnya.
                if (!(await isStreamAlive(j.streaming_url))) return null;
                return j.streaming_url;
            }
            return null;
        } catch (e) {
            if (attempt === 3) return null;
            await new Promise(r => setTimeout(r, 800));
        }
    }
    return null;
}

async function episodeHls(slug) {
    const base = process.env.LK21_BASE_SERIES || "";
    // 7 Des 2026: probe EMBED ABYSS dulu, sebelum fetch halaman base primer.
    // Fetch base primer dulu (tv9) bisa 302/challenge/timeout 10 dtk dan
    // memblokir jalur abyss sama sekali (ketemu saat TR S4: base primer tv9
    // gagal, jalur abyss tidak pernah dicoba).
    const abyssBase = process.env.LK21_BASE_SERIES_EPISODE_ABYSS || "";
    const abyssTry = async (b, tag) => {
        if (!b) return null;
        const r = await abyssHlsFromPage(b + "eps/" + slug + "/", b);
        if (process.env.ABYSS_DEBUG) console.log("[abyss] " + tag + ":", r ? "OK" : "null");
        return r;
    };
    let ab = await abyssTry(abyssBase, "env");
    if (!ab && base && base !== abyssBase) ab = await abyssTry(base, "primary");
    if (ab && ab.file) return { file: ab.file, title: ab.title, poster: ab.poster };

    const pageRes = await fetch(base + "eps/" + encodeURIComponent(slug) + "/", {
        signal: AbortSignal.timeout(10000),
        headers: { "User-Agent": "Mozilla/5.0", "Referer": base }
    });
    const html = await pageRes.text();
    const $ = cheerio.load(html);
    const title = $("h1.entry-title").first().text().trim() || slug;
    const poster = $("meta[property=\"og:image\"]").attr("content") || null;
    const pid = ($("#muvipro_player_content_id").attr("data-id") || "").trim();
    if (!pid) return null;
    const tabs = [];
    $("ul.muvipro-player-tabs a").each((i, el) => {
        const href = $(el).attr("href") || "";
        if (href.startsWith("#")) tabs.push(href.slice(1));
    });
    if (!tabs.length) tabs.push("p1");
    for (const tab of tabs) {
        try {
            const ajax = await fetch(base + "wp-admin/admin-ajax.php", {
                signal: AbortSignal.timeout(10000),
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                    "Referer": base + "eps/" + slug + "/",
                    "User-Agent": "Mozilla/5.0"
                },
                body: "action=muvipro_player_content&tab=" + encodeURIComponent(tab) + "&post_id=" + encodeURIComponent(pid)
            });
            const frag = await ajax.text();
            const $f = cheerio.load(frag);
            let src = $f("iframe").attr("src") || "";
            if (!src) {
                const m0 = /https?:\/\/[^"'\s<>]+/i.exec(frag);
                if (m0) src = m0[0];
            }
            if (!src) continue;
            const vm = /vidara\.to\/e\/([A-Za-z0-9]+)/.exec(src);
            if (vm) {
                const file = await vidaraHls(vm[1]);
                if (file) return { file: file, title: title, poster: poster };
            }
            // morencius.com: embed ter-obfuscate, belum didukung — lanjut tab berikut
        } catch (e) { /* coba tab berikut */ }
    }
    return null;
}

/* abyssResolve (7 Des 2026, temuan buruan sumber TR S4): episode /eps/<slug>/
   di mirror .live memakai player.abyssplayer.com (bukan vidara/videonode).
   Halaman embed berisi datas="<base64 JSON>"; media didekrip AES-256-CTR
   dengan key = md5hex(user_id:slug:md5_id) (bytes ascii, iv = 16 byte pertama
   keyHex). Hasil: mp4.fristDatas[] URL langsung .fd — HTTP Range 206 dengan
   Referer halaman embed. Flow terverifikasi live 6 Des (skill
   abyssplayer-resolver). Referer per-URL dicatat ke registry sohib21
   (pola sama) supaya /hls meneruskannya. */
const ABYSS_TIMEOUT_MS = Number(process.env.ABYSS_TIMEOUT_MS) || 10000;
async function abyssHlsFromPage(pageUrl, epsBase) {
    if (process.env.ABYSS_DEBUG) console.log("[abyss] page enter:", pageUrl);
    try {
        // ambil() (fetcher): race direct + proxy residensial + deteksi challenge
        // CF — mirror lk21 memblokir IP datacenter (Lambda/Vercel), jadi fetch
        // polos dari Netlify bisa 403/challenge padahal dari VM 200.
        let page;
        try { page = await ambil(pageUrl); }
        catch (e) {
            if (process.env.ABYSS_DEBUG) console.log("[abyss] ambil gagal:", e.message, "status=", e.status);
            return null;
        }
        const html = page.data;
        const $ = cheerio.load(html);
        const title = $("h1.entry-title").first().text().trim() || pageUrl;
        const poster = $('meta[property="og:image"]').attr("content") || null;
        // iframe abyssplayer bisa src=about:blank + data-litespeed-src (lazy load)
        let embed = $('iframe[src*="abyssplayer.com"]').attr("src") || null;
        if (!embed || embed === "about:blank") embed = $('iframe[data-litespeed-src*="abyssplayer.com"]').attr("data-litespeed-src") || null;
        if (!embed) {
            const m = /https?:\/\/player\.abyssplayer\.com\/[A-Za-z0-9_-]+/i.exec(html);
            if (m) embed = m[0];
        }
        if (process.env.ABYSS_DEBUG) console.log("[abyss] page ok len=", html.length, "embed=", embed);
        if (!embed) return null;
        const file = await abyssResolveFile(embed, pageUrl);
        if (process.env.ABYSS_DEBUG) console.log("[abyss] file=", file);
        return file ? { file, title, poster } : null;
    } catch (e) { if (process.env.ABYSS_DEBUG) console.log("[abyss] outer catch:", e.message); return null; }
}
function abyssFetchText(url, referer) {
    return fetch(url, {
        signal: AbortSignal.timeout(ABYSS_TIMEOUT_MS),
        headers: { "User-Agent": "Mozilla/5.0", "Referer": referer || "https://lk21-layarkaca21.fit/" }
    }).then((r) => r.text());
}
async function abyssResolveFile(embedUrl, referer) {
    try {
        const html = await abyssFetchText(embedUrl, referer);
        const b64 = (/datas\s*=\s*"([^"]+)"/.exec(html) || [])[1];
        if (!b64) return null;
        const crypto = require("crypto");
        const obj = JSON.parse(Buffer.from(b64, "base64").toString("latin1"));
        const media = Buffer.from(obj.media, "latin1");
        const keyHex = crypto.createHash("md5")
            .update(String(obj.user_id) + ":" + obj.slug + ":" + String(obj.md5_id)).digest("hex");
        const d = crypto.createDecipheriv("aes-256-ctr",
            Buffer.from(keyHex, "binary"), Buffer.from(keyHex.slice(0, 16), "binary"));
        const plain = JSON.parse(Buffer.concat([d.update(media), d.final()]).toString("utf8"));
        const fr = (plain.mp4 && plain.mp4.fristDatas) || [];
        // Pilih 720p (res_id 4) kalau ada, kalau tidak yang pertama.
        const pick = fr.find((x) => x.res_id === 4) || fr[0];
        if (!pick || !pick.url) return null;
        const file = /^https?:\/\//.test(pick.url) ? pick.url
            : (plain.mp4.domains && plain.mp4.domains[0] ? "https://" + plain.mp4.domains[0] + "/" + pick.url.replace(/^\//, "") : null);
        if (!file) return null;
        allowDynamicHost(file);
        registerSohibReferer(file, embedUrl); // Referer embed utk /hls (pola sohib21)
        return file;
    } catch (e) { return null; }
}

// Film lk21asia (tema GMR/muvipro): halaman /<slug>/ -> post_id + tab player ->
// admin-ajax muvipro_player_content -> iframe vidara.to -> /api/stream -> m3u8.
// Sama seperti episodeHls, tapi untuk halaman FILM (bukan /eps/). Halaman film
// lk21asia saat ini TIDAK punya iframe#main-player (tema lama mati), jadi
// jalur ini adalah resolver utama film. Mengembalikan null bila halaman 404,
// film tidak punya player muvipro, atau vidara gagal setelah retry.
// Timeout halaman 15 dtk (Patch B, 04 Des 2026 — dulu 8 dtk): latensi halaman
// lk21asia dari VM berfluktuasi 6-12 dtk; fetch 8,76 dtk terbukti abort tepat
// di 8003 ms (tribeca-25-2026, sumber hidup penuh). Admin-ajax tetap 8 dtk
// (terukur cepat 0,5-1,2 dtk) supaya fail-fast terjaga untuk judul mati.
// opts.html (opsional): HTML halaman yang sudah di-fetch pemanggil
// (stub-check di resolveMoviePlayInner) — dipakai langsung, tanpa fetch
// ulang halaman lambat yang sama. Kalau tidak ada, fetch seperti biasa.
const MOVIE_PAGE_TIMEOUT_MS = Math.max(5000, parseInt(process.env.MOVIE_PAGE_TIMEOUT_MS || "15000", 10) || 15000);
async function movieMuvipro(slug, opts) {
    const base = process.env.LK21_BASE_MOVIE || "";
    let html = (opts && opts.html) || null;
    if (!html) {
        const pageRes = await fetch(base + slug + "/", {
            signal: AbortSignal.timeout(MOVIE_PAGE_TIMEOUT_MS),
            headers: { "User-Agent": "Mozilla/5.0", "Referer": base }
        });
        if (!pageRes.ok) return null;
        html = await pageRes.text();
    }
    const $ = cheerio.load(html);
    const title = $("h1.entry-title").first().text().trim() || $("h1").first().text().trim() || slug;
    const poster = $("meta[property=\"og:image\"]").attr("content") || null;
    const pid = ($("#muvipro_player_content_id").attr("data-id") || "").trim();
    if (!pid) return null;
    const tabs = [];
    $("ul.muvipro-player-tabs a").each((i, el) => {
        const href = $(el).attr("href") || "";
        if (href.startsWith("#")) tabs.push(href.slice(1));
    });
    if (!tabs.length) tabs.push("p1");
    for (const tab of tabs) {
        try {
            const ajax = await fetch(base + "wp-admin/admin-ajax.php", {
                signal: AbortSignal.timeout(8000),
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                    "Referer": base + slug + "/",
                    "User-Agent": "Mozilla/5.0"
                },
                body: "action=muvipro_player_content&tab=" + encodeURIComponent(tab) + "&post_id=" + encodeURIComponent(pid)
            });
            const frag = await ajax.text();
            const $f = cheerio.load(frag);
            let src = $f("iframe").attr("src") || "";
            if (!src) {
                const m0 = /https?:\/\/[^"'\s<>]+/i.exec(frag);
                if (m0) src = m0[0];
            }
            if (!src) continue;
            const vm = /vidara\.to\/e\/([A-Za-z0-9]+)/.exec(src);
            if (vm) {
                const file = await vidaraHls(vm[1]);
                if (file) return { file: file, title: title, poster: poster };
            }
            // morencius.com: embed ter-obfuscate, belum didukung — lanjut tab berikut
        } catch (e) { /* coba tab berikut */ }
    }
    return null;
}

// Fallback series-misfiled (04 Des 2026, temuan P2): cari link episode 1
// di HTML halaman indeks series /tv/ dan kembalikan slug episode-nya.
// Judul serial TV yang tercatat sebagai film me-redirect (301) ke /tv/<slug>/
// — halaman itu tanpa player muvipro, hanya link episode /eps/<slug>-season-
// N-episode-N-<tahun>/. Dicocokkan ketat: segmen terakhir href harus
// "<slug-tanpa-tahun>-season-N-episode-1[-tahun]" (hanya episode 1, aturan
// Tigers 3 Des — tidak ada fallback diam-diam ke episode berikut).
// Pengaman: halaman yang PUNYA player muvipro (film beneran) selalu null,
// walau ada link episode judul lain di dalamnya. Kembalikan null kalau
// bukan indeks series / tidak ada episode 1 se-basis.
function findSeriesEpisode1(html, slug) {
    if (!html || !slug) return null;
    let $;
    try { $ = cheerio.load(html); } catch (e) { return null; }
    if (($("#muvipro_player_content_id").attr("data-id") || "").trim()) return null;
    const base = String(slug).replace(/-\d{4}$/, "");
    if (!base) return null;
    const esc = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp("^" + esc + "-season-\\d+-episode-1(?:-\\d{4})?$", "i");
    const hrefs = $("a[href]").map((_, el) => $(el).attr("href")).get();
    for (const h of hrefs) {
        if (!h) continue;
        const seg = String(h).split("?")[0].split("#")[0].replace(/\/+$/, "").split("/").filter(Boolean).pop() || "";
        if (re.test(seg)) return seg;
    }
    return null;
}

// Developer info
const Developers = {
    name: "LK21 Unofficial API",
    author: "KenXinDev",
    github: "https://github.com/KenXinDev/"
};

// Middleware
app.disable("x-powered-by");
app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Frame-Options", "SAMEORIGIN");
    // CSP parsial saja: UI memakai inline onclick/style, script-src ketat
    // akan mematikan UI. frame-ancestors/object/base tetap dikunci.
    res.set("Content-Security-Policy", "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
    res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    next();
});
const corsOrigins = (process.env.CORS_ORIGINS || "https://zone-cinema.xinquins.de5.net,https://nonton.xinquins.de5.net").split(",").map((x) => x.trim());
app.use(cors({ origin: (origin, cb) => cb(null, !origin || corsOrigins.includes(origin)) }));

/* ===== Proxy aman UI -> API Railway (30 Des 2026, perintah Bos) =====
   Browser hanya bicara ke domain Zona sendiri (/api/*, /stream/*, /img/*).
   Domain Railway + token hanya ada di server UI (VM/Altare) dan Railway.
   Mode:
   - UI_PROXY_ONLY=1 (VM/Altare): static UI + proxy; route API lokal ditutup.
   - Tanpa UI_PROXY_ONLY (Railway): API; bila ZONA_API_TOKEN terisi, semua
     route API wajib header x-api-token yang sama (server-ke-server).
   URL stream/gambar ke browser dibuat opaque: path upstream dienkripsi
   AES-256-GCM dengan kunci turunan token, jadi host sumber tidak terlihat
   dan token tidak bisa dipalsukan/dibaca. */
const crypto = require("crypto");
const UI_PROXY_ONLY = process.env.UI_PROXY_ONLY === "1";
const ZONA_UPSTREAM_API = (process.env.ZONA_UPSTREAM_API || "https://zona-api-production.up.railway.app").replace(/\/+$/, "");
const ZONA_API_TOKEN = process.env.ZONA_API_TOKEN || "";
const opaqueKey = ZONA_API_TOKEN
    ? crypto.createHash("sha256").update("zona-opaque:" + ZONA_API_TOKEN).digest()
    : null;
function opaqueEncode(upstreamPath) {
    if (!opaqueKey) return null;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", opaqueKey, iv);
    const enc = Buffer.concat([cipher.update(String(upstreamPath), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64url");
}
function opaqueDecode(token) {
    if (!opaqueKey || !/^[A-Za-z0-9_-]{20,4096}$/.test(String(token || ""))) return null;
    try {
        const buf = Buffer.from(String(token), "base64url");
        const decipher = crypto.createDecipheriv("aes-256-gcm", opaqueKey, buf.subarray(0, 12));
        decipher.setAuthTag(buf.subarray(12, 28));
        const out = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
        // Hanya path upstream internal yang boleh: /hls?... atau /img?...
        return /^\/(hls|img)\?/.test(out) ? out : null;
    } catch (e) { return null; }
}
function tokenOk(req) {
    if (!ZONA_API_TOKEN) return true;
    const got = String(req.headers["x-api-token"] || "");
    const a = Buffer.from(got), b = Buffer.from(ZONA_API_TOKEN);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Field yang tidak boleh sampai ke browser (URL/host sumber + nama provider).
const STRIP_FIELDS = new Set(["direct", "provider", "filmUrl", "embedUrl", "hls_final", "stream_url", "referer"]);
function sanitizeForBrowser(value, key) {
    if (Array.isArray(value)) return value.map((v) => sanitizeForBrowser(v, key));
    if (value && typeof value === "object") {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (STRIP_FIELDS.has(k)) continue;
            out[k] = sanitizeForBrowser(v, k);
        }
        return out;
    }
    if (typeof value === "string") {
        // hls "/hls?u=..." -> opaque "/stream/<token>"
        if (key === "hls" && value.startsWith("/hls?")) {
            const t = opaqueEncode(value);
            if (t) return "/stream/" + t;
        }
        // Poster/gambar absolut -> opaque "/img/<token>" (proxy /img upstream)
        if (/^(image|images|poster|thumbnail|cover)$/.test(key || "") && /^https?:\/\//.test(value)) {
            const t = opaqueEncode("/img?u=" + encodeURIComponent(value));
            if (t) return "/img/" + t;
        }
        // Domain API upstream tidak boleh bocor di string mana pun.
        if (value.includes("up.railway.app")) return value.replace(/https?:\/\/[A-Za-z0-9.-]*up\.railway\.app/g, "");
    }
    return value;
}
// Di mode API (Railway): buang field sumber dari SEMUA respons JSON.
if (!UI_PROXY_ONLY) {
    app.use((req, res, next) => {
        const json = res.json.bind(res);
        res.json = (body) => json(sanitizeForBrowser(body));
        next();
    });
    // Katalog publik boleh langsung dari browser ke domain API (seperti
    // kemarin; domain terlihat tidak apa-apa). Token TIDAK pernah masuk UI:
    // route play/stream/detail/hls/img tetap wajib token server-ke-server
    // lewat proxy UI, jadi token tidak bocor dan jalur putar tetap terkunci.
    const PUBLIC_CATALOG = [
        /^\/search$/, /^\/movies\/(latest|populer|genres|years|countries)$/,
        /^\/movies\/(genre|year|country|adult)\/[A-Za-z0-9_-]+$/,
        /^\/series\/(maraton-drakor|genres|countries|years|latest|featured|updated)$/,
        /^\/series\/(genre|year|country)\/[A-Za-z0-9_-]+$/,
    ];
    app.use((req, res, next) => {
        if (req.path === "/healthz") return res.json({ status: true });
        if (!ZONA_API_TOKEN) return next();
        if (req.method === "GET" && PUBLIC_CATALOG.some((re) => re.test(req.path))) return next();
        if (tokenOk(req)) return next();
        return res.status(401).json({ status: false, message: "Tidak diizinkan" });
    });
}
const API_PROXY_ALLOW = [
    /^\/search$/, /^\/movies\/(latest|populer|genres|years|countries)$/,
    /^\/movies\/(genre|year|country|adult)\/[A-Za-z0-9_-]+$/,
    /^\/movies\/[A-Za-z0-9_-]+\/(play|stream)$/,
    /^\/series\/(maraton-drakor|genres|countries|years|latest|featured|updated)$/,
    /^\/series\/(genre|year|country)\/[A-Za-z0-9_-]+$/,
    /^\/series\/nontondrama\/[A-Za-z0-9_-]+\/(stream)?$/,
    /^\/series\/[A-Za-z0-9_-]+\/(stream)?$/,
];
async function proxyUpstream(req, res, upstreamPath, opts) {
    const o = opts || {};
    // JSON API (GET idempotent): retry transien 502/503/504/non-JSON/error
    // jaringan supaya restart/blip upstream tidak langsung jadi "Gagal: HTTP 502"
    // di browser. Retry hanya bila kegagalan cepat, total tetap di bawah
    // timeout UI 30 detik. Stream/playlist tidak di-retry di sini.
    if (o.json) {
        const started = Date.now();
        let lastStatus = 502;
        for (let attempt = 0; attempt < 3; attempt++) {
            if (attempt > 0) await new Promise((r) => setTimeout(r, attempt === 1 ? 400 : 900));
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), attempt === 0 ? 29000 : 8000);
            try {
                const headers = { "User-Agent": req.headers["user-agent"] || "Mozilla/5.0", Accept: req.headers.accept || "*/*" };
                if (ZONA_API_TOKEN) headers["x-api-token"] = ZONA_API_TOKEN;
                const up = await fetch(ZONA_UPSTREAM_API + upstreamPath, { headers, signal: ctrl.signal, redirect: "manual" });
                const body = await up.json().catch(() => null);
                if (body !== null && ![502, 503, 504].includes(up.status)) {
                    const cc = up.headers.get("cache-control");
                    if (cc) res.set("Cache-Control", cc);
                    return res.status(up.status).json(sanitizeForBrowser(body));
                }
                lastStatus = body === null ? 502 : up.status;
            } catch (e) {
                lastStatus = 502;
            } finally { clearTimeout(timer); }
            if (Date.now() - started > 8000) break;
        }
        if (!res.headersSent) return res.status(lastStatus).json({ status: false, message: "API bermasalah, coba lagi" });
        return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs || 60000);
    try {
        const headers = { "User-Agent": req.headers["user-agent"] || "Mozilla/5.0", Accept: req.headers.accept || "*/*" };
        if (ZONA_API_TOKEN) headers["x-api-token"] = ZONA_API_TOKEN;
        if (req.headers.range) headers.Range = req.headers.range;
        const up = await fetch(ZONA_UPSTREAM_API + upstreamPath, { headers, signal: ctrl.signal, redirect: "manual" });
        const ct = up.headers.get("content-type") || "";
        if (ct.includes("application/json")) {
            const body = await up.json().catch(() => null);
            if (body === null) return res.status(502).json({ status: false, message: "API bermasalah, coba lagi" });
            const cc = up.headers.get("cache-control");
            if (cc) res.set("Cache-Control", cc);
            return res.status(up.status).json(sanitizeForBrowser(body));
        }
        // Playlist HLS: tulis ulang semua URI jadi opaque /stream/<token>.
        if (ct.includes("mpegurl") || upstreamPath.startsWith("/hls")) {
            const buf = Buffer.from(await up.arrayBuffer());
            const text = buf.toString("utf8");
            if (text.startsWith("#EXTM3U")) {
                const rewritten = text.split("\n").map((line) => {
                    const t = line.trim();
                    if (!t) return line;
                    const toOpaque = (u) => {
                        let path = null;
                        if (u.startsWith("/hls?")) path = u;
                        else if (/^https?:\/\//.test(u)) path = "/hls?u=" + encodeURIComponent(u);
                        const tok = path && opaqueEncode(path);
                        return tok ? "/stream/" + tok : u;
                    };
                    if (t.startsWith("#")) return line.replace(/URI="([^"]+)"/g, (_, u) => 'URI="' + toOpaque(u) + '"');
                    return toOpaque(t);
                }).join("\n");
                res.status(up.status).set("Content-Type", "application/vnd.apple.mpegurl").set("Cache-Control", "no-store");
                return res.send(rewritten);
            }
            // Bukan playlist (segmen/mp4): teruskan apa adanya.
            res.status(up.status);
            for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control"]) {
                const v = up.headers.get(h); if (v) res.set(h, v);
            }
            return res.send(buf);
        }
        res.status(up.status);
        for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control"]) {
            const v = up.headers.get(h); if (v) res.set(h, v);
        }
        if (!up.body) return res.end();
        const reader = up.body.getReader();
        req.on("close", () => { try { reader.cancel(); } catch (e) {} });
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!res.write(Buffer.from(value))) await new Promise((r) => res.once("drain", r));
        }
        return res.end();
    } catch (e) {
        if (!res.headersSent) return res.status(502).json({ status: false, message: "API bermasalah, coba lagi" });
        try { res.end(); } catch (_) {}
    } finally { clearTimeout(timer); }
}
if (UI_PROXY_ONLY) {
    app.use("/api", (req, res) => {
        if (req.method !== "GET" && req.method !== "HEAD") return res.status(405).json({ status: false, message: "Tidak diizinkan" });
        const path = req.path; // tanpa prefix /api
        if (!API_PROXY_ALLOW.some((re) => re.test(path))) return res.status(404).json({ status: false, message: "Tidak ditemukan" });
        const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
        return proxyUpstream(req, res, path + qs, { json: true, timeoutMs: 70000 });
    });
    app.get("/stream/:token", (req, res) => {
        const path = opaqueDecode(req.params.token);
        if (!path || !path.startsWith("/hls?")) return res.status(404).json({ status: false, message: "Tidak ditemukan" });
        return proxyUpstream(req, res, path, { timeoutMs: 120000 });
    });
    app.get("/img/:token", async (req, res) => {
        const path = opaqueDecode(req.params.token);
        if (!path || !path.startsWith("/img?")) return res.status(404).end();
        if (!rateLimit(req, res, 900, 60000)) return;
        let target = null;
        try { target = new URL(path, "http://x").searchParams.get("u"); } catch (e) {}
        if (target && /^https?:\/\//.test(target)) {
            try {
                const host = new URL(target).hostname;
                if (!isPrivateHost(host)) {
                    const r = await fetchChecked(target, {
                        signal: AbortSignal.timeout(15000),
                        headers: { "User-Agent": "Mozilla/5.0", "Referer": new URL(target).origin + "/" },
                    });
                    const ct = r.headers.get("content-type") || "";
                    if (r.ok && /^image\//.test(ct)
                        && !(parseInt(r.headers.get("content-length"), 10) > 5 * 1024 * 1024)) {
                        const chunks = []; let total = 0; let tooBig = false;
                        for await (const chunk of r.body) {
                            total += chunk.length;
                            if (total > 5 * 1024 * 1024) { tooBig = true; try { await r.body.cancel(); } catch (e) {} break; }
                            chunks.push(chunk);
                        }
                        const declared = parseInt(r.headers.get("content-length"), 10);
                        if (!tooBig && total > 0 && Number.isFinite(declared) && total < declared) {
                            throw new Error("img truncated " + total + "/" + declared);
                        }
                        if (!tooBig && total > 0) {
                            res.set("Content-Type", ct);
                            res.set("Cache-Control", "public, max-age=86400");
                            return res.send(Buffer.concat(chunks));
                        }
                    } else if (r.body) { try { await r.body.cancel(); } catch (e) {} }
                }
            } catch (e) { /* lanjut proxy upstream di bawah */ }
        }
        return proxyUpstream(req, res, path, { timeoutMs: 30000 });
    });
    // Route API lokal (scraping dari IP VM) ditutup untuk publik; hanya
    // static UI + proxy di atas yang hidup di VM/Altare.
    app.use((req, res, next) => {
        if (/^\/(movies|series|search|hls|img)(\/|$|\?)/.test(req.path) || req.path === "/api") {
            return res.status(404).json({ status: false, message: "Tidak ditemukan" });
        }
        next();
    });
}

/* Cache HTTP katalog publik (23 Des 2026): browser/CDN memakai ulang listing
   5 menit + stale-while-revalidate. Hanya JSON 200 katalog umum. */
const CATALOG_CACHE_RE = /^\/(movies\/(latest|genres|years|countries|genre\/[^/]+|year\/[^/]+|country\/[^/]+)|series\/(maraton-drakor|genres|genre\/[^/]+|countries|country\/[^/]+|years|year\/[^/]+)|search)$/;
app.use((req, res, next) => {
    if (req.method === "GET" && CATALOG_CACHE_RE.test(req.path)) {
        const json = res.json.bind(res);
        res.json = (body) => {
            if (res.statusCode === 200) res.set("Cache-Control", "public, max-age=300, s-maxage=300, stale-while-revalidate=1800");
            return json(body);
        };
    }
    next();
});

/* Validasi input (audit keamanan 20 Des 2026): slug/genre/negara/kategori
   hanya pola slug WP; query pencarian maks 100 char.
   Tanpa ini slug %2e%2e%2f... diteruskan ke URL upstream (path traversal
   di host sumber) dan page raksasa memicu scrape halaman sampah.
   Page sah 1..10000 (30 Des 2026 malam: total Film Terbaru 1913, pola
   lama 1-3 digit membuat halaman 1000-1913 HTTP 400 padahal tombolnya
   ditampilkan pager; ujung katalog ditangani catalogPage). */
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/;
function validPage(req, res) {
    if (req.query.page === undefined) return 1;
    const raw = String(req.query.page);
    if (!/^\d{1,5}$/.test(raw)) { res.status(400).json({ status: false, message: "Parameter page tidak valid" }); return null; }
    const page = parseInt(raw, 10);
    if (page < 1 || page > 10000) { res.status(400).json({ status: false, message: "Parameter page tidak valid" }); return null; }
    return page;
}
for (const k of ["slug", "genre", "country", "category"]) {
    app.param(k, (req, res, next, val) => SLUG_RE.test(val) ? next()
        : res.status(400).json({ status: false, message: "Parameter tidak valid" }));
}
app.param("year", (req, res, next, val) => /^(19|20)\d{2}$/.test(val) ? next()
    : res.status(400).json({ status: false, message: "Parameter tidak valid" }));
/* ?fresh=1 melewati cache dan memicu resolve/scrape mahal: batasi per IP.
   Tanpa fresh tidak dibatasi di sini (cache hit murah, semaphore /play
   tetap menjaga resolve dingin). */
function freshRateLimit(req, res) {
    if (!req.query.fresh) return true;
    return rateLimit(req, res, 20, 60000);
}
if (process.env.NODE_ENV !== "production") {
    app.use(morgan("dev"));
}


// ===== HLS PLAY (proxy streaming) =====
const http = require("http");
const https = require("https");

// Batas total /play (fail-fast, 28 Nov 2026): war-2026 menggantung tanpa batas
// (>45 dtk, 0 byte) karena rantai sharer/ambil/gdframe/videonode tidak punya
// batas keseluruhan. resolveMoviePlay mengembalikan { code, body } (tidak
// menulis res langsung) supaya race deadline bisa menang tanpa double-response.
const PLAY_DEADLINE_MS = 30000;
// v4 (c, usulan Muse 6 Des): deadline khusus slug series — rantai pra-fallback
// terbukti ~34 dtk > 30 dtk, jadi series 404 race duluan. Series 45 dtk,
// film tetap 30 dtk.
const PLAY_DEADLINE_SERIES_MS = 45000;

// ===== Semaphore /play (3 Des 2026, patch Muse — defense-in-depth) =====
// Satu /play dingin bisa memicu 13-78 curl. Paling banyak PLAY_SEMAPHORE_MAX
// resolve dingin berjalan bersamaan; sisanya ANTRE FIFO. Cache hit + 404
// blacklist dicek di route SEBELUM acquire (film panas tetap instan).
// Batas antrean dua lapis: timeout tunggu 20 dtk + antrean maks 30.
// Kehabisan antrean -> 503 + Retry-After: 5 (saturasi server, bukan rate-limit
// klien), TIDAK masuk cache/blacklist. Slot dilepas saat race 30 dtk selesai —
// resolve yang kehabisan race tetap jalan di background (pola lama), tapi slot
// tidak bisa digantung selamanya.
function playEnvInt(name, def, min) {
    const v = parseInt(process.env[name] || "", 10);
    if (!Number.isFinite(v) || v < min) return def;
    return v;
}
// (B, 8 Des 2026, kesepakatan Muse+Hermes): 3->6 — dulu 3 (4 vCPU, satu
// resolve dingin = belasan curl). Naik HANYA setelah (A) warmer serial/pelan
// jalan + logging (E) terpasang; target 6 dulu (bukan 8), ke 8 cuma kalau
// monitoring 1-2 hari bersih. Tetap bisa diubah via env tanpa redeploy.
const PLAY_SEMAPHORE_MAX = playEnvInt("PLAY_SEMAPHORE_MAX", 6, 1);
// 10 dtk (P1, 04 Des 2026; dulu 20 dtk): ~2-3x pergantian slot pada 3 slot
// (median resolve dingin 12,3 dtk, sapuan P0 874 judul). 20 dtk + race 30 dtk
// = 50 dtk tunggu terburuk di sisi klien — konsisten dengan ekor SLOW P0
// (maks 44,4 dtk, 21 judul >30 dtk). Yang jauh di belakang antrean lebih
// (B, 8 Des 2026): timeout tunggu antrean 10->20 dtk — dengan 6 slot,
// pengguna nyata lebih baik menunggu sebentar daripada 503 di jam sedang.
// Maks slot (6) + antrean maks (30) tetap bisa diubah via env.
const PLAY_SEMAPHORE_QUEUE_TIMEOUT_MS = playEnvInt("PLAY_SEMAPHORE_QUEUE_TIMEOUT_MS", 20000, 1000);
// 30 antrean: pengaman burst supaya memori/antrean tidak tumbuh tanpa batas.
const PLAY_SEMAPHORE_QUEUE_MAX = playEnvInt("PLAY_SEMAPHORE_QUEUE_MAX", 30, 1);

// ===== Soft-budget fase awal /play (6 Des 2026, patch Muse — diagnosis
// Hermes 5 Des 17:29 WIB) =====
// bandarResolve cuma ~4 dtk (terbukti VM + gateway), tapi /play Models vs
// Werewolves 404 3x karena fase awal lk21asia (stub-check/sharer/
// episodeHls/movieMuvipro) makan seluruh 30 dtk sebelum bandar kebagian:
// ambil() tanpa timeout internal bisa 12 dtk/panggilan (FETCH_TIMEOUT_MS),
// stub saja bisa 3x ambil + 2x fetch 8 dtk; movieMuvipro/episodeHls loop
// tab @ 8-10 dtk/fetch tanpa batas total. PLAY_DEADLINE TETAP 30 dtk
// (UX klik sudah jalan — naikin deadline cuma nunda 404); fase awal
// dibatasi 14 dtk total (env PLAY_EARLY_BUDGET_MS), sisanya >=16 dtk
// untuk zonafilm -> juraganfilm -> bandar -> sohib21. Fase lk21asia TIDAK
// dilewati — dia masih resolver utama banyak judul (muvipro AJAX); skip
// penuh = regression judul yang sekarang 200.
// Cadangan rantai akhir (env PLAY_LATE_RESERVE_MS, default 10 dtk):
// juraganfilm ~4 dtk + bandar ~4 dtk + sohib21 — zonafilm tidak boleh
// makan sisa sampai cadangan ini habis.
const PLAY_EARLY_BUDGET_MS = playEnvInt("PLAY_EARLY_BUDGET_MS", 14000, 1000);
const PLAY_LATE_RESERVE_MS = playEnvInt("PLAY_LATE_RESERVE_MS", 10000, 1000);
class PlaySemaphore {
    constructor(max, queueTimeoutMs, queueMax) {
        this.max = max;
        this.queueTimeoutMs = queueTimeoutMs;
        this.queueMax = queueMax;
        this.running = 0;
        this.queue = []; // FIFO: { resolve, reject, timer, enqueuedAt }
    }
    stats() { return { running: this.running, queued: this.queue.length, max: this.max }; }
    acquire() {
        if (this.running < this.max) {
            this.running++;
            return Promise.resolve(() => this.release());
        }
        if (this.queue.length >= this.queueMax) {
            const err = new Error("play semaphore: antrean penuh");
            err.code = "PLAY_SEMAPHORE_QUEUE_FULL";
            err.waitMs = 0;
            return Promise.reject(err);
        }
        return new Promise((resolve, reject) => {
            const entry = { resolve: resolve, reject: reject, timer: null, enqueuedAt: Date.now() };
            entry.timer = setTimeout(() => {
                const i = this.queue.indexOf(entry);
                if (i !== -1) this.queue.splice(i, 1);
                const err = new Error("play semaphore: timeout antrean");
                err.code = "PLAY_SEMAPHORE_TIMEOUT";
                err.waitMs = Date.now() - entry.enqueuedAt;
                reject(err);
            }, this.queueTimeoutMs);
            this.queue.push(entry);
        });
    }
    release() {
        this.running = Math.max(0, this.running - 1);
        // Beri slot ke antrean terdepan (FIFO); timer dibersihkan supaya tidak
        // menolak waiter yang sudah diberi slot.
        while (this.running < this.max && this.queue.length) {
            const entry = this.queue.shift();
            clearTimeout(entry.timer);
            this.running++;
            entry.resolve(() => this.release());
        }
    }
    async run(fn) {
        const release = await this.acquire();
        try { return await fn(); }
        finally { release(); }
    }
}
const playSemaphore = new PlaySemaphore(PLAY_SEMAPHORE_MAX, PLAY_SEMAPHORE_QUEUE_TIMEOUT_MS, PLAY_SEMAPHORE_QUEUE_MAX);

// Cache hasil resolve /play (2026-12-02): film vidara-only butuh ~14 dtk
// untuk resolve (lk21asia -> admin-ajax -> vidara /api/stream, sekuensial).
// Token vidara terbukti masih valid setelah ~5 mnt (dan umumnya berjam-jam),
// jadi simpan hasil resolve sukses selama 120 mnt (2 jam) — pemutaran ulang
// film yang sama jadi instan. TTL 120 mnt memberi warmer (tiap 20 mnt) 6x
// kesempatan refresh sebelum entri kedaluwarsa, jadi satu run warmer yang
// gagal/blip tidak lagi membuat film dingin. Hanya cache 200; 404 tidak
// di-cache (player film bisa muncul belakangan; 404 total masuk blacklist
// 6 jam terpisah). ?fresh=1 memaksa resolve baru.
const PLAY_CACHE_TTL_MS = 120 * 60 * 1000;
const PLAY_CACHE_MAX = 4000;
const playCache = new Map(); // slug -> { out, ts }
const PLAY_STALE_MS = 3 * 3600 * 1000; // jendela stale SWR setelah TTL
function playCacheGet(slug) {
    const e = playCache.get(slug);
    if (!e) return null;
    if (Date.now() - e.ts > PLAY_CACHE_TTL_MS) return null;
    return e.out;
}
function playCacheStale(slug) {
    const e = playCache.get(slug);
    if (!e) return null;
    const age = Date.now() - e.ts;
    if (age <= PLAY_CACHE_TTL_MS || age > PLAY_CACHE_TTL_MS + PLAY_STALE_MS) return null;
    return e.out;
}
// SWR + singleflight (17 Des 2026): refresh background maks 2 bersamaan,
// tidak memakai slot semaphore utama; gagal refresh tidak menimpa stale.
const playInflight = new Map();
let swrRunning = 0;
function swrRefresh(slug) {
    if (playInflight.has(slug) || swrRunning >= 2) return;
    swrRunning++;
    const job = (async () => {
        try {
            const out = await resolveMoviePlay(slug, { deadlineAt: Date.now() + PLAY_DEADLINE_MS });
            if (out && out.code === 200) playCacheSet(slug, out);
        } catch (e) { /* stale tetap dipakai */ }
        finally { swrRunning--; playInflight.delete(slug); }
    })();
    playInflight.set(slug, job);
}
function playCacheSet(slug, out) {
    if (!out || out.code !== 200) return;
    if (playCache.size >= PLAY_CACHE_MAX) { const k = playCache.keys().next().value; playCache.delete(k); }
    playCache.set(slug, { out: out, ts: Date.now() - Math.floor(Math.random() * 0.2 * PLAY_CACHE_TTL_MS) });
    playCacheDirty = true;
}
// Persistent cache file (Tahap 2, 17 Des 2026): RAM tetap utama, flush
// debounced 4 dtk, atomic tmp+rename, SIGTERM/SIGINT flush paksa.
// Path via env PLAY_CACHE_FILE (nanti arahkan ke Railway Volume).
const PLAY_CACHE_FILE = process.env.PLAY_CACHE_FILE || "/data/zona-cache/play-cache.json";
let playCacheDirty = false;
let playCacheFlushSeq = 0;
function playCacheFlush() {
    if (!playCacheDirty) return;
    playCacheDirty = false;
    try {
        const f = require("fs"), path = require("path");
        f.mkdirSync(path.dirname(PLAY_CACHE_FILE), { recursive: true });
        const tmp = PLAY_CACHE_FILE + ".tmp." + process.pid + "." + (++playCacheFlushSeq);
        const fd = f.openSync(tmp, "w");
        f.writeFileSync(fd, JSON.stringify([...playCache.entries()]));
        f.fsyncSync(fd); f.closeSync(fd);
        f.renameSync(tmp, PLAY_CACHE_FILE);
        try { const dfd = f.openSync(path.dirname(PLAY_CACHE_FILE), "r"); f.fsyncSync(dfd); f.closeSync(dfd); } catch (e) {}
    } catch (e) { try { require("fs").unlinkSync(PLAY_CACHE_FILE + ".tmp." + process.pid + "." + playCacheFlushSeq); } catch (e2) {} }
}
setInterval(playCacheFlush, 4000).unref();
process.on("SIGTERM", () => { playCacheFlush(); process.exit(0); });
process.on("SIGINT", () => { playCacheFlush(); process.exit(0); });
(function playCacheLoad() {
    try {
        const f = require("fs");
        if (!f.existsSync(PLAY_CACHE_FILE)) return;
        const entries = JSON.parse(f.readFileSync(PLAY_CACHE_FILE, "utf8"));
        const now = Date.now();
        for (const [slug, e] of entries) {
            if (e && e.out && now - e.ts <= PLAY_CACHE_TTL_MS + PLAY_STALE_MS) playCache.set(slug, e);
        }
        console.log("[play-cache] loaded", playCache.size, "entries from disk");
    } catch (e) { /* file rusak: mulai dingin saja */ }
})();

// Blacklist slug stream-kosong (2 Des 2026, usulan Muse): film yang resolver-nya
// beneran tidak punya player (mis. ip-cyber-sosahan, pablo) di-resolve ulang tiap
// klik -> 30 dtk timeout per klik untuk hasil 404 yang sama. Simpan slug gagal
// TOTAL (semua jalur habis) selama 6 jam; ?fresh=1 tetap memaksa resolve baru.
// Hanya slug yang mencapai resolusi terakhir (bukan 500 transient) yang masuk.
const PLAY_NEG_TTL_MS = 6 * 60 * 60 * 1000;
const PLAY_NEG_MAX = 2000;
const playNegCache = new Map(); // slug -> ts
function playNegGet(slug) {
    const ts = playNegCache.get(slug);
    if (!ts) return false;
    if (Date.now() - ts > PLAY_NEG_TTL_MS) { playNegCache.delete(slug); return false; }
    return true;
}
function playNegSet(slug) {
    if (playNegCache.size >= PLAY_NEG_MAX) { const k = playNegCache.keys().next().value; playNegCache.delete(k); }
    playNegCache.set(slug, Date.now());
}

// Negative cache KEDUA khusus 404-timeout (5 Des 2026, patch Muse): 404 yang
// muncul karena race 30 dtk kehabisan waktu (bukan "tidak ada player") tidak
// masuk blacklist 6 jam — timeout bukan bukti mati permanen. TTL 20 mnt saja:
// klik ulang judul yang timeout jadi <1 dtk + flag cached_negative:true,
// dan setelah TTL habis resolve penuh dicoba lagi (tidak terkunci selamanya).
// Positive cache 200 dicek DULU di handler; ?fresh=1 bypass semuanya.
const PLAY_NEG_TIMEOUT_TTL_MS = 20 * 60 * 1000;
const PLAY_NEG_TIMEOUT_MAX = 2000;
const playNegTimeoutCache = new Map(); // slug -> ts
function playNegTimeoutGet(slug) {
    const ts = playNegTimeoutCache.get(slug);
    if (!ts) return false;
    if (Date.now() - ts > PLAY_NEG_TIMEOUT_TTL_MS) { playNegTimeoutCache.delete(slug); return false; }
    return true;
}
function playNegTimeoutSet(slug) {
    if (playNegTimeoutCache.size >= PLAY_NEG_TIMEOUT_MAX) { const k = playNegTimeoutCache.keys().next().value; playNegTimeoutCache.delete(k); }
    playNegTimeoutCache.set(slug, Date.now());
}

/* Fallback series: slug yang ternyata serial TV (bukan film) — katalog
   mencampur keduanya. Ambil episode pertama via getEpisode lalu resolve
   stream-nya seperti /series/:slug/stream. Kembalikan null kalau bukan
   serial / episodenya tidak bisa diputar.
   UPDATE 06 Des 2026 (patch Muse, review Hermes diminta): slug EPISODE
   (…-season-N-episode-M[-YYYY] atau …-episode-M[-YYYY]) tidak punya
   halaman /tv/ sendiri — getEpisode(slug) langsung gagal sebelum sempat
   mencoba sharerHls/episodeHls (bukti: 6/6 E1 404, ~30 dtk = deadline
   rantai biasa). Kupas suffix episode jadi slug series, lalu: (1) coba
   episode yang diminta itu sendiri dulu, (2) kalau gagal, coba sampai
   3 episode pertama series seperti sebelumnya. */
async function seriesFallbackPlay(slug) {
    try {
        // Kupas suffix episode -> slug series. Pola nyata dari getEpisode
        // (details.js): <series>-season-N-episode-M-YYYY.
        const EP_PAT = /-season-\d+-episode-\d+(?:-\d{4})?$/i;
        const EP_PAT_SHORT = /-episode-\d+(?:-\d{4})?$/i;
        let seriesSlug = slug;
        let isEpisodeSlug = false;
        // Revisi Muse 6 Des v2 (bukti live /tv/): slug series tidak konsisten
        // per judul — /tv/our-blues/ 200 tapi /tv/our-blues-2026/ 404, dst.
        // Jadi tidak ada satu bentuk yang selalu benar: coba TANPA tahun dulu
        // (lolos 3/3 judul live), lalu DENGAN tahun sebagai kandidat kedua.
        if (EP_PAT.test(slug)) { seriesSlug = slug.replace(/-season-\d+-episode-\d+(-\d{4})?$/i, ""); isEpisodeSlug = true; }
        else if (EP_PAT_SHORT.test(slug)) { seriesSlug = slug.replace(/-episode-\d+(-\d{4})?$/i, ""); isEpisodeSlug = true; }
        if (!seriesSlug) return null; // slug cuma suffix episode, bukan series
        if (isEpisodeSlug) console.log("[seriesFallbackPlay] slug episode -> series: " + slug + " -> " + seriesSlug);
        let detail = await getEpisode(seriesSlug);
        if (!detail) {
            // Kandidat 2: slug dengan tahun (untuk judul yang hanya ada bentuk bertahun).
            const m = slug.match(/-(\d{4})$/);
            if (m && isEpisodeSlug) { // gate: hanya slug episode; slug film/series murni sudah memakai bentuk tahunnya sendiri
                const withYear = seriesSlug + "-" + m[1];
                console.log("[seriesFallbackPlay] tanpa tahun gagal, coba: " + withYear);
                detail = await getEpisode(withYear);
            }
        }
        if (!detail) return null;
        const eps = [];
        for (const list of Object.values(detail.episodes_by_season || {})) {
            for (const e of list) eps.push(e);
        }
        if (!eps.length) return null;
        // Episode yang diminta duluan (kalau slug asal memang episode):
        // user klik episode itu, jadi itu yang paling relevan — baru lalu
        // 3 episode pertama sebagai cadangan (dedupe kalau sudah termasuk).
        const tryOrder = [];
        if (isEpisodeSlug) tryOrder.push({ label: slug, judul: null });
        for (const epItem of eps.slice(0, 3)) {
            const lbl = epItem.label || epItem.slug;
            if (lbl && !tryOrder.some((t) => t.label === lbl)) tryOrder.push(epItem);
        }
        // Episode 1 kadang mati (mis. streamix down) padahal episode berikut
        // hidup — coba urutan di atas, pakai yang pertama berhasil.
        for (const epItem of tryOrder) {
            const epSlug = epItem.label || epItem.slug;
            if (!epSlug) continue;
            let ep = null;
            try { ep = await sharerHls(epSlug); } catch (e) {}
            if (!ep || !ep.file) {
                try { ep = await episodeHls(epSlug); } catch (e) {}
            }
            if (!ep || !ep.file) continue;
            warmPlayCache(ep.file); // head start: panaskan segmen sebelum player minta
            return {
                code: 200,
                body: {
                    status: true,
                    title: detail.title || slug,
                    poster: detail.image || null,
                    hls: hlsUrl(ep.file),
                    direct: ep.file,
                    kind: streamKind(ep.file),
                    is_series: true,
                    episode: epSlug,
                    episode_title: epItem.judul || null,
                },
            };
        }
        return null;
    } catch (e) { return null; }
}

/* (a) Usulan Muse 2 Des 2026: resolver TERAKHIR di /play — halaman film
   kadang tidak punya iframe tapi punya <a href> ke player eksternal
   (play-ads.php sharer, embed byselapuix/bysesayeveum, dll). Ambil href
   dari halaman film (jalur sama dengan /stream), ikuti, lalu coba resolve:
   - link play-ads.php sharer -> POST 540.php?movie= (jalur sharerHls)
   - link byse (/d/ atau /e/) -> byseResolve
   - halaman target berisi iframe videonode iframe3 -> resolve via api.php
   Kembalikan { code, body } sukses, atau null kalau semua gagal. */
async function followExternalPlayer(slug, opts) {
    const bases = [...movieBases(), process.env.LK21_BASE_SERIES].filter(Boolean);
    for (const base of bases) {
        try {
            const page = await Promise.race([
                ambil(`${base}${slug}`),
                new Promise((_, rej) => setTimeout(() => rej(new Error("ext timeout")), 8000))
            ]);
            const $p = cheerio.load(page.data);
            // Kumpulkan href kandidat player eksternal (bukan navigasi/genre).
            const hrefs = $p("a[href]").map((_, el) => $p(el).attr("href")).get()
                .filter((h) => h && (
                    /play-ads\.php/i.test(h) ||
                    /^https?:\/\/byselapuix\.com\/d\//i.test(h) ||
                    /(bysesayeveum\.com|n1mwq\.org)\/e\//i.test(h) ||
                    /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(h)
                ));
            if (!hrefs.length) continue;
            for (const href of hrefs) {
                try {
                    // 1) byse langsung dari href
                    let byseUrl = /^https?:\/\/byselapuix\.com\/d\//i.test(href)
                        ? href.replace(/^https?:\/\/byselapuix\.com\/d\//i, "https://byselapuix.com/e/")
                        : (/(bysesayeveum\.com|n1mwq\.org)\/e\//i.test(href) ? href : null);
                    if (byseUrl) {
                        const byse = await byseResolve(byseUrl, base + slug, { deadlineAt: opts && opts.deadlineAt });
                        if (byse && byse.hls) {
                            warmPlayCache(byse.hls);
                            return { code: 200, body: { status: true, title: slug, poster: null, hls: hlsUrl(byse.hls), direct: byse.hls, provider: "byse-ext" } };
                        }
                        continue;
                    }
                    // 2) sharer play-ads.php -> 540.php (POST movie=slug)
                    if (/play-ads\.php/i.test(href) && /sharer\.link/i.test(href)) {
                        const sh = await sharerHls(slug);
                        if (sh && sh.file) {
                            warmPlayCache(sh.file);
                            return { code: 200, body: { status: true, title: slug, poster: sh.poster || null, hls: hlsUrl(sh.file), direct: sh.file, kind: streamKind(sh.file), provider: "sharer-ext" } };
                        }
                        continue;
                    }
                    // 3) href = halaman target: cari iframe videonode di situ
                    const tgt = /^https?:\/\//.test(href) ? href : new URL(href, base + slug).toString();
                    const pg2 = await Promise.race([
                        ambil(tgt),
                        new Promise((_, rej) => setTimeout(() => rej(new Error("tgt timeout")), 8000))
                    ]);
                    const $2 = cheerio.load(pg2.data);
                    const ifr = $2("iframe").map((_, el) => $2(el).attr("src")).get()
                        .find((u) => /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(u))
                        || (/(bysesayeveum\.com|n1mwq\.org)\/e\//i.test(href) ? href : null);
                    if (!ifr) continue;
                    const vm = /\/iframe3\/([a-z0-9]+)\/([A-Za-z0-9_-]+)/.exec(ifr);
                    if (!vm) continue;
                    const er0 = await fetch("https://videonode.de/api.php", {
                        signal: AbortSignal.timeout(8000),
                        method: "POST",
                        headers: { "Content-Type": "application/x-www-form-urlencoded", "Referer": ifr, "User-Agent": "Mozilla/5.0" },
                        body: `host=${vm[1]}&id=${vm[2]}`
                    });
                    const ej0 = await er0.json();
                    if (ej0 && ej0.embedUrl) {
                        const s0 = new URL(ej0.embedUrl).pathname.split("/").filter(Boolean).pop();
                        const vr0 = await fetch("https://playcdn.de/verify/" + encodeURIComponent(s0), { signal: AbortSignal.timeout(8000), headers: { "Referer": ej0.embedUrl, "User-Agent": "Mozilla/5.0" } });
                        const vj0 = await vr0.json();
                        if (vj0 && vj0.fileUrl) {
                            warmPlayCache(vj0.fileUrl);
                            return { code: 200, body: { status: true, title: vj0.title || slug, poster: vj0.poster || null, hls: hlsUrl(vj0.fileUrl), direct: vj0.fileUrl, provider: "videonode-ext" } };
                        }
                    }
                } catch (e) { /* href ini gagal -> coba berikutnya */ }
            }
        } catch (e) { /* base ini gagal -> coba berikutnya */ }
    }
    return null;
}

async function resolveMoviePlayInner(slug, opts) {
    // Soft-budget fase awal (6 Des 2026): deadline absolut dari route
    // (t0 + 30 dtk, sudah termasuk waktu antre semaphore); fase awal
    // (stub/sharer/episode/muvipro) berakhir di earlyDeadline — paling
    // lambat 14 dtk sejak inner mulai, dan tidak pernah makan cadangan
    // rantai akhir (10 dtk). Kalau antrean semaphore sudah makan waktu,
    // earlyDeadline bisa sudah lewat -> earlyLeft() = 0 -> semua langkah
    // awal langsung null (raceMs) dan rantai lompat ke zonafilm dst.
    const playDeadlineAt = (opts && opts.deadlineAt) || (Date.now() + PLAY_DEADLINE_MS);
    const earlyDeadline = Math.min(Date.now() + PLAY_EARLY_BUDGET_MS, playDeadlineAt - PLAY_LATE_RESERVE_MS);
    const earlyLeft = () => Math.max(0, earlyDeadline - Date.now());
    try {
        /* Deteksi redirect-stub DINI (2 Des 2026): tv12/<slug> untuk banyak
           judul series/film kini hanya halaman "Anda akan dialihkan ke Lk21
           Nontondrama ..." + link dramamu.lk21.de/<slug>. Jalur stub ditaruh
           PALING AWAL supaya tidak digulung timeout 30 dtk oleh resolver lain
           (sharer/episode/muvipro/fallback) yang semuanya gagal di stub.
           Halaman dramamu: film => iframe videonode langsung; series index =>
           ambil link episode pertama, lalu iframe videonode dari halaman eps.
           Rantai videonode.de/api.php -> playcdn.de/verify terbukti e2e. */
        let stubHtml = null;
        if (!/-season-\d+-episode-\d+/i.test(slug)) {
            try {
                const pg0 = await raceMs(ambil((process.env.LK21_BASE_MOVIE || "") + slug), earlyLeft());
                if (/dialihkan\s+ke|nontondrama/i.test((cheerio.load(pg0.data)("h1").first().text() || ""))) {
                    const $0 = cheerio.load(pg0.data);
                    const tgt0 = $0("a[href]").map((_, el) => $0(el).attr("href")).get()
                        .find((h) => /^https?:\/\/(dramamu\.lk21\.de|tv\d*\.nontondrama\.(vip|my))\//.test(h));
                    if (tgt0) {
                        const pg1 = await raceMs(ambil(tgt0), earlyLeft());
                        const $1 = cheerio.load(pg1.data);
                        let ifr1 = $1("iframe").map((_, el) => $1(el).attr("src")).get()
                            .find((u) => /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(u));
                        let title1 = $1("h1").first().text().trim() || slug;
                        let poster1 = $1("meta[property=\"og:image\"]").attr("content") || null;
                        if (!ifr1) {
                            const ep1 = $1("a[href]").map((_, el) => $1(el).attr("href")).get()
                                .find((h) => /-season-\d+-episode-1(?:-\d{4})?$/.test(h))
                                || $1("a[href]").map((_, el) => $1(el).attr("href")).get()
                                    .find((h) => /-season-\d+-episode-\d+(?:-\d{4})?$/.test(h));
                            if (ep1) {
                                const epUrl = /^https?:\/\//.test(ep1) ? ep1 : new URL(ep1, tgt0).toString();
                                const pg2 = await raceMs(ambil(epUrl), earlyLeft());
                                const $2 = cheerio.load(pg2.data);
                                ifr1 = $2("iframe").map((_, el) => $2(el).attr("src")).get()
                                    .find((u) => /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(u));
                                const t2 = $2("h1").first().text().trim();
                                if (t2) title1 = t2;
                                const p2 = $2("meta[property=\"og:image\"]").attr("content");
                                if (p2) poster1 = p2;
                            }
                        }
                        if (ifr1) {
                            const mv0 = /\/iframe3\/([a-z0-9]+)\/([A-Za-z0-9_-]+)/.exec(ifr1);
                            if (mv0) {
                                const er0 = await fetch("https://videonode.de/api.php", {
                                    signal: AbortSignal.timeout(Math.max(1, Math.min(8000, earlyLeft()))),
                                    method: "POST",
                                    headers: { "Content-Type": "application/x-www-form-urlencoded", "Referer": ifr1, "User-Agent": "Mozilla/5.0" },
                                    body: `host=${mv0[1]}&id=${mv0[2]}`
                                });
                                const ej0 = await er0.json();
                                if (ej0 && ej0.embedUrl) {
                                    const s0 = new URL(ej0.embedUrl).pathname.split("/").filter(Boolean).pop();
                                    const vr0 = await fetch("https://playcdn.de/verify/" + encodeURIComponent(s0), { signal: AbortSignal.timeout(Math.max(1, Math.min(8000, earlyLeft()))), headers: { "Referer": ej0.embedUrl, "User-Agent": "Mozilla/5.0" } });
                                    const vj0 = await vr0.json();
                                    if (vj0 && vj0.fileUrl) {
                                        warmPlayCache(vj0.fileUrl);
                                        return { code: 200, body: { status: true, title: vj0.title || title1, poster: vj0.poster || poster1, hls: hlsUrl(vj0.fileUrl), direct: vj0.fileUrl, provider: "videonode" } };
                                    }
                                }
                            }
                        }
                    }
                } else {
                    // Bukan stub: simpan HTML halaman film untuk dipakai
                    // ulang di bawah (sharer + movieMuvipro) — Patch B.
                    stubHtml = pg0.data;
                    /* Jalur videonode DINI (17 Des 2026, fokus sumber tv12/
                       tv13): halaman detail tv12/tv13 SUDAH berisi iframe
                       videonode.de/iframe3/<host>/<id> (p2p/cast/hydrax).
                       Dulu iframe itu baru dicari di rantai akhir SETELAH
                       sharer/muvipro/zonafilm/bandar/juragan/sohib — resolver
                       sumber lama yang kini tidak dipakai — membakar deadline
                       30 dtk (play dingin terukur 10-15 dtk, di bawah beban
                       jadi timeout 404 "belum ada sumber playernya").
                       Resolve langsung dari HTML yang sudah di-fetch. */
                    const $v = cheerio.load(pg0.data);
                    const ifrV = $v("iframe").map((_, el) => $v(el).attr("src") || $v(el).attr("data-src")).get()
                        .find((u) => /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(u || ""));
                    if (ifrV) {
                        const mvV = /\/iframe3\/([a-z0-9]+)\/([A-Za-z0-9_-]+)/.exec(ifrV);
                        const erV = await fetch("https://videonode.de/api.php", {
                            signal: AbortSignal.timeout(Math.max(1, Math.min(8000, earlyLeft()))),
                            method: "POST",
                            headers: { "Content-Type": "application/x-www-form-urlencoded", "Referer": ifrV, "User-Agent": "Mozilla/5.0" },
                            body: `host=${mvV[1]}&id=${mvV[2]}`
                        });
                        const ejV = await erV.json();
                        if (ejV && ejV.embedUrl) {
                            const sV = new URL(ejV.embedUrl).pathname.split("/").filter(Boolean).pop();
                            const vrV = await fetch("https://playcdn.de/verify/" + encodeURIComponent(sV), { signal: AbortSignal.timeout(Math.max(1, Math.min(8000, earlyLeft()))), headers: { "Referer": ejV.embedUrl, "User-Agent": "Mozilla/5.0" } });
                            const vjV = await vrV.json();
                            if (vjV && vjV.fileUrl) {
                                warmPlayCache(vjV.fileUrl);
                                const tV = $v("h1").first().text().trim().replace(/\s+Sub Indo di Lk21\s*$/i, "");
                                return { code: 200, body: { status: true, title: vjV.title || tV || slug, poster: vjV.poster || $v("meta[property=\"og:image\"]").attr("content") || null, hls: hlsUrl(vjV.fileUrl), direct: vjV.fileUrl, provider: "videonode" } };
                            }
                        }
                    }
                }
                // Fallback series-misfiled (04 Des 2026, temuan P2):
                // halaman yang baru di-fetch (pg0) bisa jadi indeks series
                // /tv/ — slug film 301 ke sana, tanpa player muvipro, hanya
                // link episode /eps/.... Kalau link episode 1 se-basis
                // dengan slug ditemukan, resolve episode 1 via episodeHls
                // (rantai vidara hidup — terbukti the-remarried-empress-2026
                // /play 200 @7,8 dtk via episode 1). Ditaruh di sini supaya
                // tidak perlu fetch ulang halaman lambat (~9-12 dtk) dan
                // tidak digulung deadline 30 dtk oleh resolver berikut.
                // Hanya episode 1 (aturan Tigers 3 Des): episode berikut
                // tidak dicoba diam-diam — kalau episode 1 mati, jatuh ke
                // resolver lain untuk slug ASLI, lalu 404 jujur.
                const ep1Slug = findSeriesEpisode1(pg0.data, slug);
                if (ep1Slug) {
                    try {
                        const ep = await episodeHls(ep1Slug);
                        if (ep && ep.file) {
                            warmPlayCache(ep.file);
                            return { code: 200, body: { status: true, title: ep.title || slug, poster: ep.poster || null, hls: hlsUrl(ep.file), direct: ep.file, kind: streamKind(ep.file), is_series: true, episode: ep1Slug } };
                        }
                    } catch (e) { /* episode 1 gagal -> lanjut jalur lama */ }
                }
            } catch (e) { /* bukan stub / gagal -> lanjut jalur lama */ }
        }
        // Jalur baru: sharer.link 540.php -> m3u8 langsung (tema baru tanpa iframe#main-player)
        try {
            const sh = await raceMs(sharerHls(slug), earlyLeft());
            if (sh && sh.file) {
                let title = slug;
                let poster = sh.poster || null;
                try {
                    // Judul/poster kosmetik — jangan tahan respons /play.
                    // Pakai HTML stub-check kalau ada (halaman yang sama,
                    // sudah di-fetch di awal — Patch B); kalau tidak ada,
                    // ambil dengan batas 3 dtk seperti sebelumnya.
                    let htmlForTitle = stubHtml;
                    if (!htmlForTitle) {
                        const pg = await Promise.race([
                            ambil((process.env.LK21_BASE_MOVIE || "") + slug),
                            new Promise((_, rej) => setTimeout(() => rej(new Error("title timeout")), 3000))
                        ]);
                        htmlForTitle = pg.data;
                    }
                    const $p = cheerio.load(htmlForTitle);
                    const h1 = $p("h1").first().text().trim().replace(/\s+Sub Indo di Lk21\s*$/i, "");
                    if (h1) title = h1;
                    if (!poster) poster = $p("meta[property=\"og:image\"]").attr("content") || null;
                } catch (e) {}
                warmPlayCache(sh.file); // head start: panaskan segmen sebelum player minta
                return { code: 200, body: { status: true, title: title, poster: poster, hls: hlsUrl(sh.file), direct: sh.file, kind: streamKind(sh.file) } };
            }
        } catch (e) { /* lanjut ke jalur lama */ }
        // Episode series (lk21asia): player muvipro AJAX -> vidara.to -> m3u8
        if (/-season-\d+-episode-\d+(?:-\d{4})?$/i.test(slug)) {
            try {
                let ep = await raceMs(episodeHls(slug), earlyLeft());
                // TIDAK ada fallback ke episode berikutnya (fix Muse 3 Des, review
                // Hermes): fallback diam-diam bikin player nampilin judul episode
                // salah (E1 -> E2, E4 -> E5, terbukti live). Episode tanpa player
                // jatuh ke resolver lain di bawah untuk episode yang sama; kalau
                // semuanya gagal, /play 404 jujur -> UI 'belum ada sumber playernya'.
                if (ep && ep.file) {
                    warmPlayCache(ep.file); // head start: panaskan segmen sebelum player minta
                    return { code: 200, body: { status: true, title: ep.title || slug, poster: ep.poster || null, hls: hlsUrl(ep.file), direct: ep.file, kind: streamKind(ep.file) } };
                }
            } catch (e) { /* lanjut ke jalur lama */ }
        }
        // Film lk21asia (tema muvipro): halaman film -> admin-ajax -> vidara -> m3u8.
        // Resolver utama film saat ini (halaman film tidak punya iframe#main-player).
        try {
            const mv = await raceMs(movieMuvipro(slug, { html: stubHtml }), earlyLeft());
            if (mv && mv.file) {
                warmPlayCache(mv.file); // head start: panaskan segmen sebelum player minta
                return { code: 200, body: { status: true, title: mv.title || slug, poster: mv.poster || null, hls: hlsUrl(mv.file), direct: mv.file } };
            }
        } catch (e) { /* lanjut ke jalur berikut */ }
        // Resolver zonafilm (02 Des 2026, best-effort): vidhide dulu, lalu
        // byse (03 Des - banyak post hanya punya byse), lalu gdriveplayer,
        // SETELAH rantai lk21asia supaya film yang sudah jalan tidak
        // melambat. Playlist vidhide / MP4 gdriveplayer TIDAK bisa di-fetch
        // dari IP server -> JANGAN warmPlayCache di sini; cukup
        // allowDynamicHost supaya /hls?u=... tidak 403 saat player (HP)
        // memintanya.
        try {
            // Cap zonafilm (6 Des 2026): timeout 20 dtk bisa menghabiskan
            // sisa sebelum juraganfilm/bandar kebagian — batasi ke sisa
            // deadline dikurangi cadangan rantai akhir (10 dtk), lantai
            // 3 dtk supaya tetap sempat 1x percobaan cepat (probe VM:
            // zonafilm null dalam 1,7 dtk). Race 30 dtk di route tetap
            // jadi batas akhir bila ada yang lolos.
            const zfTimeoutMs = Math.min(20000, Math.max(3000, playDeadlineAt - Date.now() - PLAY_LATE_RESERVE_MS));
            const zf = await zonafilmStream(cleanTitle("", slug), { timeoutMs: zfTimeoutMs, slug: slug });
            if (zf && zf.file) {
                if (isGdframeBadFile(zf.file)) throw new Error("zonafilm file salah isi (denylist)");
                allowDynamicHost(zf.file);
                return { code: 200, body: { status: true, title: slug, poster: null, hls: hlsUrl(zf.file), direct: zf.file, kind: zf.kind || streamKind(zf.file), provider: "zonafilm-" + (zf.provider || (zf.kind === "mp4" ? "gdriveplayer" : "vidhide")) } };
            }
        } catch (e) { /* lanjut ke jalur berikut */ }
        // Resolver bandar (04 Des 2026, prototype): bandarlayarkaca21.com
        // -> window.WS -> embed byse -> HLS SprintCDN (owphbf24, host yang
        // sama dengan stream layarkaca21.city). SETELAH zonafilmStream
        // (judul yang zonafilm bisa layani tidak boleh melambat) dan
        // SEBELUM rantai lk21asia/layarkaca21 yang lambat. CATATAN POSISI:
        // bila patch juraganfilm mendarat lebih dulu, langkah yang
        // dimaksud adalah SETELAH juraganfilm (urutan akhir: zonafilm ->
        // bandar -> juraganfilm -> lk21asia) — patch ini ditulis terhadap
        // b860bdf yang BELUM berisi langkah juraganfilm, jadi komentar ini
        // yang menandai tempatnya; rebase diperlukan bila juraganfilm
        // sudah masuk (lihat NOTES §7 — potensi konflik dengan patch A+B
        // yang juga menyentuh area resolve ini). Budget: sisa deadline
        // /play dikurangi cadangan 2 dtk, maks 12 dtk; kurang dari 3 dtk
        // sisa -> lewati langsung (jangan mulai yang tak bisa selesai).
        // HLS DI-warmPlayCache seperti zonafilm/byse (master owphbf24
        // sudah dipetakan Referer-nya ke layarkaca21.city di warmPlayCache
        // + /hls — terbukti probe 3: master 200 dengan Referer itu;
        // TIDAK ada perubahan /hls di patch ini). kind "hls" eksplisit;
        // provider "bandar" supaya cache-hit tidak tertukar.
        try {
            const _bdRemain = (opts && opts.deadlineAt ? opts.deadlineAt - Date.now() : 12000) - 2000;
            if (_bdRemain >= 3000) {
                const bd = await bandarResolve(slug, { timeoutMs: Math.min(12000, _bdRemain), deadlineAt: opts && opts.deadlineAt });
                if (bd && bd.hls) {
                    warmPlayCache(bd.hls);
                    return { code: 200, body: { status: true, title: slug, poster: null, hls: hlsUrl(bd.hls), direct: bd.hls, kind: "hls", provider: "bandar", filmUrl: bd.filmUrl, embedUrl: bd.embedUrl } };
                }
            }
        } catch (e) { /* lanjut ke jalur berikut */ }
        // Resolver juraganfilm (04 Des 2026, prototype): sumber ke-5 untuk
        // judul STILL-404 (67/564 tertutup juragan, Probe B). SETELAH
        // zonafilmStream (judul yang zonafilm bisa layani tidak boleh
        // melambat) dan SEBELUM rantai lk21asia/layarkaca21 yang lambat
        // (judul juragan terbukti tidak ada di mirror itu — rantai itu
        // hanya buang waktu buat mereka; judul yang rantai itu bisa
        // layani hanya tertunda selama discovery juragan gagal, maks.
        // 12 dtk dan dipotong cadangan deadline). Budget: sisa deadline
        // /play dikurangi cadangan 2 dtk, maks 12 dtk; kurang dari 3 dtk
        // sisa -> lewati langsung (jangan mulai yang tak bisa selesai).
        // MP4 TIDAK di-warmPlayCache (token + Referer embed; warm tanpa
        // Referer benar = 403 sia-sia); Referer embed dicatat ke registry
        // supaya /hls bisa meneruskannya (lihat registerJuraganReferer).
        // kind "mp4" eksplisit; hlsUrl() berakhiran file.mp4 sehingga
        // frontend masuk cabang MP4 native (v.src = proxy /hls).
        try {
            const _jgRemain = (opts && opts.deadlineAt ? opts.deadlineAt - Date.now() : 12000) - 2000;
            if (_jgRemain >= 3000) {
                const jg = await juraganfilmResolve(slug, { timeoutMs: Math.min(12000, _jgRemain), deadlineAt: opts && opts.deadlineAt });
                if (jg && jg.file) {
                    registerJuraganReferer(jg.file, jg.embedUrl);
                    return { code: 200, body: { status: true, title: slug, poster: null, hls: hlsUrl(jg.file), direct: jg.file, kind: "mp4", provider: "juraganfilm", embedUrl: jg.embedUrl } };
                }
            }
        } catch (e) { /* lanjut ke jalur berikut */ }
        // Resolver sohib21 (04 Des 2026, prototype): sohib21.ink ->
        // VIDCUY MP4 (r2.cdnvidcuy.xyz) atau ASIASTREAM HLS
        // (watch.asiastream.cc). SETELAH zonafilmStream (judul yang
        // zonafilm bisa layani tidak boleh melambat) dan SEBELUM rantai
        // lk21asia/layarkaca21 yang lambat (judul sohib21 terbukti tidak
        // ada di mirror itu saat lk21asia down — rantai itu hanya buang
        // waktu buat mereka). CATATAN POSISI: bila patch juraganfilm /
        // bandar mendarat lebih dulu, langkah yang dimaksud adalah
        // SETELAH bandar (urutan akhir: zonafilm -> juraganfilm ->
        // bandar -> sohib21 -> lk21asia) — patch ini ditulis terhadap
        // b860bdf yang BELUM berisi langkah juraganfilm/bandar, jadi
        // rebase diperlukan (lihat NOTES §7). Budget: sisa deadline
        // /play dikurangi cadangan 2 dtk, maks 12 dtk; kurang dari 3 dtk
        // sisa -> lewati langsung (jangan mulai yang tak bisa selesai).
        // MP4: Referer embed dicatat ke registry supaya /hls bisa
        // meneruskannya (lihat registerSohibReferer); TIDAK di-warm
        // (warm tanpa Referer embed = sia-sia bila hotlink diperketat).
        // HLS: di-warmPlayCache seperti zonafilm/byse (master
        // asiastream terbukti 200 tanpa Referer; host segmen didaftarkan
        // dinamis dari playlist). kind eksplisit ("mp4"/"hls");
        // provider "sohib21" supaya cache-hit tidak tertukar.
        try {
            const _shRemain = (opts && opts.deadlineAt ? opts.deadlineAt - Date.now() : 12000) - 2000;
            if (_shRemain >= 3000) {
                const sh = await sohib21Resolve(slug, { timeoutMs: Math.min(12000, _shRemain), deadlineAt: opts && opts.deadlineAt });
                if (sh && sh.file) {
                    registerSohibReferer(sh.file, sh.embedUrl);
                    return { code: 200, body: { status: true, title: slug, poster: null, hls: hlsUrl(sh.file), direct: sh.file, kind: "mp4", provider: "sohib21", filmUrl: sh.filmUrl, embedUrl: sh.embedUrl } };
                }
                if (sh && sh.hls) {
                    warmPlayCache(sh.hls);
                    return { code: 200, body: { status: true, title: slug, poster: null, hls: hlsUrl(sh.hls), direct: sh.hls, kind: "hls", provider: "sohib21", label: sh.label || null, filmUrl: sh.filmUrl, embedUrl: sh.embedUrl } };
                }
            }
        } catch (e) { /* lanjut ke jalur berikut */ }
        // Coba film dulu (tv12), lalu series (tv9) — katalog mencampur keduanya.
        // Multi-source: kedua base film (lk21asia + layarkaca21.city) + base series.
        // Semua base diambil PARALEL (bukan satu-satu): satu ambil() bisa
        // ~12 dtk kalau proxy menggantung — berurutan bisa 3x lipat.
        // Patch per-base (usulan Muse 8 Des, disetujui cross-review): tiap
        // base di-race dengan timeout per-base — sebelumnya allSettled
        // MENUNGGU SEMUA base (tv9 hang TCP 12-15 dtk memakan seluruh
        // budget 30 dtk). Cap 8 dtk per base; tv9 (series) terakhir +
        // budget lebih kecil (5 dtk) supaya base mati tak makan budget.
        let iframe = null;
        let bysesayeveumEmbed = null;
        let bysesayeveumParent = null;
        const BASE_TIMEOUT_MS = 8000;
        const SERIES_BASE_TIMEOUT_MS = 5000;
        const bases = [...movieBases(), process.env.LK21_BASE_SERIES].filter(Boolean);
        const baseTimeout = (base) => (base === process.env.LK21_BASE_SERIES ? SERIES_BASE_TIMEOUT_MS : BASE_TIMEOUT_MS);
        const settled = await Promise.all(bases.map(async (base) => {
            // Base gagal (403/challenge/timeout) = null, BUKAN reject — dulu
            // raceMs hanya menangani timeout; rejection ambil() (mis. tv12
            // "Semua jalur gagal (direct=403)" di egress Netlify) menembus
            // Promise.all → seluruh /play 500 tanpa mencoba base lain &
            // resolver byse (kasus unang-pasok-2026, 9 Des 2026).
            let page = null;
            try { page = await raceMs(ambil(`${base}${slug}`), baseTimeout(base)); }
            catch (e) { page = null; }
            return { base, page };
        }));
        /* Redirect-stub (2 Des 2026): halaman tv12/<slug> untuk banyak judul
           series/film kini hanya halaman "Mengalihkan ke nontondrama ..." berisi
           satu link menuju dramamu.lk21.de/<slug> — tanpa iframe/pid, jadi semua
           resolver di bawah gagal -> gelombang "Player tidak ditemukan". Fix:
           ikuti target stub, fetch halaman aslinya, dan pakai iframe videonode
           di sana (rantai iframe3 sudah ada di bawah). Terbukti e2e:
           my-true-friend-season-1-episode-1-2019 -> playcdn m3u8 200. */
        for (const s of settled) {
            if (!s || !s.page) continue;
            const $p = cheerio.load(s.page.data);
            if (iframe) break;
            const h1 = $p("h1").first().text() || "";
            if (!/dialihkan\s+ke|nontondrama/i.test(h1)) continue;
            const target = $p("a[href]").map((_, el) => $p(el).attr("href")).get()
                .find((h) => /^https?:\/\/(dramamu\.lk21\.de|tv\d*\.nontondrama\.(vip|my))\//.test(h));
            if (!target) continue;
            try {
                const pg2 = await ambil(target);
                const $2 = cheerio.load(pg2.data);
                let src2 = $2("iframe").map((_, el) => $2(el).attr("src")).get()
                    .find((u) => /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(u));
                if (!src2) {
                    /* Halaman target = index series (tanpa iframe, hanya link eps,
                       mis. my-true-friend-2019 -> dramamu/<slug>): ambil episode
                       pertama ("Play Awal" / link -season-N-episode-1-<tahun>). */
                    let epLink = $2("a[href]").map((_, el) => $2(el).attr("href")).get()
                        .find((h) => /-season-\d+-episode-1(?:-\d{4})?$/.test(h))
                        || $2("a[href]").map((_, el) => $2(el).attr("href")).get()
                            .find((h) => /-season-\d+-episode-\d+(?:-\d{4})?$/.test(h));
                    if (epLink) {
                        const epUrl = /^https?:\/\//.test(epLink) ? epLink : new URL(epLink, target).toString();
                        const pg3 = await ambil(epUrl);
                        const $3 = cheerio.load(pg3.data);
                        src2 = $3("iframe").map((_, el) => $3(el).attr("src")).get()
                            .find((u) => /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(u));
                    }
                }
                if (src2) iframe = src2;
            } catch (e) { /* stub target gagal -> lanjut jalur lama */ }
            break;
        }
        for (let bi = 0; bi < settled.length; bi++) {
            const s = settled[bi];
            if (!s || !s.page) continue;
            const $p = cheerio.load(s.page.data);
            if (!iframe) {
                /* Iframe videonode tv12/tv13 tidak selalu #main-player dan
                   bisa lazy-load di data-src — cari semua iframe. */
                const src = $p("iframe").map((_, el) => $p(el).attr("src") || $p(el).attr("data-src")).get()
                    .find((u) => /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(u || ""));
                if (src) iframe = src;
            }
            // Embed lain (layarkaca21.city -> bysesayeveum.com, keluarga "byse"):
            // dicatat + parent-nya (URL detail base itu) untuk header embed.
            if (!bysesayeveumEmbed) {
                $p("iframe").each((i, el) => {
                    const s2 = $p(el).attr("src") || "";
                    if (/(bysesayeveum\.com|n1mwq\.org)\/e\//.test(s2)) { bysesayeveumEmbed = s2; bysesayeveumParent = bases[bi] + slug; }
                });
            }
            // Zonafilm (muvipro): video ada di daftar download <a href>, bukan iframe.
            // byselapuix.com/d/<code> -> tulis ulang ke /e/<code> (resolver byse yang
            // sama; TERBUKTI 28 Nov: /e/do3qbxllhw58 -> HLS 1080p SprintCDN, segmen .ts 200).
            if (!bysesayeveumEmbed) {
                $p("a").each((i, el) => {
                    const h = $p(el).attr("href") || "";
                    const m2 = /^https?:\/\/byselapuix\.com\/d\/([A-Za-z0-9_-]+)/.exec(h);
                    if (m2) { bysesayeveumEmbed = "https://byselapuix.com/e/" + m2[1]; bysesayeveumParent = bases[bi] + slug; return false; }
                });
            }
        }
        // Series tanpa episode: coba episode pertama (slug-season-1-episode-1-tahun)
        if (!iframe) {
            const ym = /-(\d{4})$/.exec(slug);
            if (ym) {
                /* Fix v4 (bug slug ganda, laporan Muse 6 Des): slug bisa sudah
                   memuat suffix season/episode (mis. our-blues-season-1-2026 ->
                   dulu jadi our-blues-season-1-season-1-episode-1-2026, fetch
                   404 sia-sia makan budget). Buang suffix season/episode dulu. */
                const bare = slug.slice(0, -5)
                    .replace(/-season-\d+-episode-\d+$/i, "")
                    .replace(/-episode-\d+$/i, "") // kasus episode-only: xxx-episode-3-2026
                    .replace(/-season-\d+$/i, "");
                const epSlug = `${bare}-season-1-episode-1-${ym[1]}`;
                try {
                    const page = await ambil(`${process.env.LK21_BASE_SERIES}${epSlug}`);
                    const $p = cheerio.load(page.data);
                    iframe = $p("iframe").map((_, el) => $p(el).attr("src") || $p(el).attr("data-src")).get()
                        .find((u) => /videonode\.de\/iframe3\/[a-z0-9]+\/[A-Za-z0-9_-]+/.test(u || "")) || null;
                    if (iframe) {
                        /* lanjut ke resolve HLS di bawah */ }
                } catch (e) {}
            }
        }
        if (!iframe) {
            try {
                const g = await gdframeResolve(slug);
                if (isGdframeBadFile(g.hlsFinal)) throw new Error("gdframe file salah isi (denylist)");
                warmPlayCache(g.hlsFinal); // daftarkan host segmen gdriveplayer (fix stall gdframe)
                return { code: 200, body: { status: true, title: slug, poster: null, hls: hlsUrl(g.hlsFinal), provider: "gdframe", hls_final: g.hlsFinal } };
            } catch (e) {
                // Jalur byse (layarkaca21.city -> embed bysesayeveum.com):
                // resolver PoW + AES-GCM -> HLS 1080p. Gagal -> 404 jelas.
                if (bysesayeveumEmbed) {
                    try {
                        const byse = await byseResolve(bysesayeveumEmbed, bysesayeveumParent, { deadlineAt: opts && opts.deadlineAt });
                        if (byse && byse.hls) {
                            warmPlayCache(byse.hls); // head start: panaskan segmen
                            return { code: 200, body: { status: true, title: slug, poster: null, hls: hlsUrl(byse.hls), direct: byse.hls, provider: "byse" } };
                        }
                    } catch (e2) { /* jatuh ke 404 di bawah */ }
                    {
                    const sf = await seriesFallbackPlay(slug);
                    if (sf) return sf;
                    return { code: 404, body: { status: false, message: "Player embed bysesayeveum — resolver belum tersedia", embed: bysesayeveumEmbed } };
                }
                }
                {
                const sf = await seriesFallbackPlay(slug);
                if (sf) return sf;
                // (a) Usulan Muse 2 Des: resolver TERAKHIR — halaman film kadang
                // tidak punya iframe tapi punya <a href> ke player eksternal
                // (play-ads.php / embed provider). Ikuti href tsb, cari iframe
                // videonode/byse di halaman target, resolve seperti jalur lain.
                try {
                    const ext = await followExternalPlayer(slug, opts);
                    if (ext) return ext;
                } catch (e) { /* jatuh ke 404 */ }
                return { code: 404, body: { status: false, message: "Player tidak ditemukan" } };
            }
            }
        }
        const m = /\/iframe3\/([a-z0-9]+)\/([A-Za-z0-9_-]+)/.exec(iframe);
        if (!m) return { code: 404, body: { status: false, message: "ID player tidak terbaca" } };
        const [, host, id] = m;
        // 1) embedUrl dari videonode api.php
        const embedRes = await fetch("https://videonode.de/api.php", {
            signal: AbortSignal.timeout(8000),
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded", "Referer": iframe, "User-Agent": "Mozilla/5.0" },
            body: `host=${host}&id=${id}`
        });
        const embedJson = await embedRes.json();
        const embed = embedJson.embedUrl;
        if (!embed) return { code: 502, body: { status: false, message: "embedUrl kosong" } };
        // 2) verify → fileUrl
        const slug2 = new URL(embed).pathname.split("/").filter(Boolean).pop();
        const ver = await fetch("https://playcdn.de/verify/" + encodeURIComponent(slug2), { signal: AbortSignal.timeout(8000), headers: { "Referer": embed, "User-Agent": "Mozilla/5.0" } });
        const verJson = await ver.json();
        if (!verJson.fileUrl) return { code: 502, body: { status: false, message: "fileUrl kosong" } };
        warmPlayCache(verJson.fileUrl); // head start: panaskan segmen sebelum player minta
        return { code: 200, body: { status: true, title: verJson.title, poster: verJson.poster, hls: hlsUrl(verJson.fileUrl), direct: verJson.fileUrl } };
    } catch (err) {
        return { code: 500, body: { status: false, message: "Terjadi kesalahan di server, coba lagi nanti" } };
    }
}

// /play (02 Des 2026): slug mirror (download-film-...-sub-indo) dicoba
// dulu versi kanoniknya (canonicalSlug); gagal -> cari slug benar via
// judul (WP search: kanonik kadang kehilangan tahun, mis. open-windows
// padahal slug aslinya open-windows-2014); gagal -> fallback ke slug asli.
// Aditif: rewrite hanya bila canonical berbeda; canonical dari canonical
// = dirinya sendiri (tidak ada rekursi). Tiap percobaan dibatasi soft
// timeout supaya total tetap di bawah race 30 dtk di route (percobaan
// yang kehabisan waktu dibiarkan jalan di background seperti pola race
// yang sudah ada). Cache route memakai slug yang diminta user sebagai
// key, value = hasil resolve canonical/discovery.
function withTimeout(promise, ms) {
    let t;
    const timeout = new Promise((resolve) => {
        t = setTimeout(() => resolve({ code: 408, body: { status: false, message: "timeout" } }), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}
// Race janji dengan batas ms; null kalau habis waktu (bukan {code:408})
// supaya pemanggil `if (x && x.file)` langsung lanjut ke resolver berikut.
// Janji yang kalah tetap jalan di background (pola yang sama dengan race
// title 3 dtk di resolveMoviePlayInner + withTimeout di atas). Dipakai
// soft-budget fase awal /play (6 Des 2026). Function declaration = hoisted,
// jadi bisa dipanggil dari resolveMoviePlayInner yang didefinisikan di atas.
function raceMs(promise, ms) {
    if (!(ms > 0)) return Promise.resolve(null);
    let t;
    const timeout = new Promise((resolve) => { t = setTimeout(() => resolve(null), ms); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}
async function resolveMoviePlay(slug, opts) {
    /* Slug sampah listing lama "nontondrama?page=<slug>" (kartu series
       tv12/tv13) yang terlanjur terkirim UI/cache: normalisasi ke slug
       aslinya, jangan 404. */
    const junkSlug = /[?&]page=([A-Za-z0-9._-]+)/.exec(String(slug || ""));
    if (junkSlug) slug = junkSlug[1];
    const canon = canonicalSlug(slug);
    if (canon && canon !== slug) {
        const r = await withTimeout(resolveMoviePlayInner(canon, opts), 15000);
        if (r && r.code === 200) return r;
        try {
            const title = cleanTitle("", canon);
            const ym = /\((\d{4})\)/.exec(title);
            const cands = await wpSlugByTitle(title, { timeoutMs: 5000, year: ym ? ym[1] : "" });
            for (const cand of (cands || []).slice(0, 2)) {
                if (!cand || cand === canon || cand === slug) continue;
                const r2 = await withTimeout(resolveMoviePlayInner(cand, opts), 12000);
                if (r2 && r2.code === 200) return r2;
            }
        } catch (e) { /* lanjut ke fallback slug asli */ }
    }
    return resolveMoviePlayInner(slug, opts);
}

// ===== Logging ringan (E, 8 Des 2026, kesepakatan Muse+Hermes) =====
// Prasyarat evaluasi (B): catat request /play masuk (hit cache / blacklist /
// antre / resolve), shed 503, dan hasil resolve dingin — satu baris per
// event ke stdout/journald, tanpa PII, sampling tidak perlu (volume rendah).
function playLog(event, slug, extra) {
    const line = "[play-log] " + event + " slug=" + slug + (extra ? " " + extra : "");
    (event === "shed" || event === "resolve_fail" || event === "resolve_timeout") ? console.warn(line) : console.log(line);
}

/* Cache resolve Dewasa 18+ 120 dtk + singleflight (20 Des 2026): token
   HLS juicycodes memang pendek, tapi cukup untuk jendela detail dibuka
   (UI warmPlay prefetch) -> klik Putar. Tanpa ini tiap klik membayar
   resolve 2-3 dtk + playlist 2-6 dtk + seg0 dingin. ?fresh=1 memaksa
   resolve baru (dipakai retry player bila token kedaluwarsa). */
const adultPlayCache = new Map(); // slug -> { at, promise }
const ADULT_PLAY_TTL_MS = 120 * 1000;
function adultPlayCached(slug, fresh) {
    const hit = adultPlayCache.get(slug);
    if (!fresh && hit && Date.now() - hit.at < ADULT_PLAY_TTL_MS) return hit.promise;
    const promise = adultPlay(slug).then((p) => {
        if (!p) { adultPlayCache.delete(slug); return null; }
        registerSohibReferer(p.file, p.embed);
        warmAdultPlaylist(p.file, p.embed); // fire-and-forget
        return p;
    }, (e) => { adultPlayCache.delete(slug); throw e; });
    if (adultPlayCache.size >= 200) adultPlayCache.delete(adultPlayCache.keys().next().value);
    adultPlayCache.set(slug, { at: Date.now(), promise });
    return promise;
}

app.get("/movies/:slug/play", async (req, res) => {
    if (!freshRateLimit(req, res)) return;
    const slug = req.params.slug;
    if (isAdultSlug(slug)) {
        try {
            const p = await adultPlayCached(slug, !!req.query.fresh);
            if (!p) return res.status(404).json({ status: false, message: "Player tidak ditemukan" });
            return res.json({ status: true, title: p.title, poster: p.poster, hls: hlsUrl(p.file), direct: null, kind: "hls", provider: "adult", adult: true });
        } catch (e) {
            console.error("[adult play]", e && e.message); return res.status(502).json({ status: false, message: "Sumber dewasa gagal, coba lagi nanti" });
        }
    }
    playLog("request", slug, "fresh=" + (req.query.fresh ? 1 : 0));
    if (!req.query.fresh) {
        const hit = playCacheGet(slug);
        if (hit) {
            // Panaskan lagi segmen + daftarkan host dinamis (fire-and-forget),
            // supaya segmen pertama langsung HIT saat player minta.
            const u = hit.body && (hit.body.direct || hit.body.hls_final);
            if (u) warmPlayCache(u);
            // Sohib21: daftarkan lagi Referer embed VIDCUY (registry TTL
            // 120 mnt bisa kedaluwarsa sebelum cache /play) supaya /hls
            // tetap bisa meneruskan Referer embed saat player minta MP4.
            if (hit.body && hit.body.provider === "juraganfilm" && hit.body.embedUrl && u) registerJuraganReferer(u, hit.body.embedUrl);
            if (hit.body && hit.body.provider === "sohib21" && hit.body.kind === "mp4" && hit.body.embedUrl && u) registerSohibReferer(u, hit.body.embedUrl);
            playLog("cache_hit", slug);
            return res.status(hit.code).json(hit.body);
        }
        const stale = playCacheStale(slug);
        if (stale) { swrRefresh(slug); playLog("cache_stale_swr", slug); return res.status(stale.code).json(stale.body); }
        // Blacklist stream-kosong (usulan Muse): 404 cepat tanpa resolve ulang.
        if (playNegGet(slug)) {
            playLog("blacklist_hit", slug);
            return res.status(404).json({ status: false, message: "Player tidak ditemukan (blacklisted, coba ?fresh=1)", cached_negative: true });
        }
        // Negative cache 404-timeout (patch Muse 5 Des): timeout 30 dtk bukan
        // bukti mati permanen — di-cache hanya 20 mnt, klik ulang jadi instan.
        if (playNegTimeoutGet(slug)) {
            playLog("negtimeout_hit", slug);
            return res.status(404).json({ status: false, message: "Player tidak ditemukan (timeout, coba lagi nanti atau ?fresh=1)", cached_negative: true });
        }
    }
    // Semaphore /play (3 Des 2026, patch Muse): resolve dingin antre FIFO.
    // t0 diukur sejak sebelum antre -> timedOut mencakup waktu antre (konservatif,
    // hasil antrean lama tidak diracuni ke cache). 503 shed tidak cache/blacklist.
    const t0 = Date.now();
    // P1: deadline absolut race /play — diteruskan ke byseResolve supaya
    // PoW inline hanya memakai sisa waktu (dikurangi cadangan). t0 diukur
    // SEBELUM antre semaphore, jadi waktu antre ikut memakan budget.
    // v4 (c): slug series pakai deadline lebih panjang (45 dtk) — rantai
    // pra-fallback series terbukti ~34 dtk sebelum seriesFallbackPlay sempat jalan.
    const isSeriesSlug = /-season-\d+(-episode-\d+)?(-\d{4})?$/i.test(slug) || /-episode-\d+(-\d{4})?$/i.test(slug);
    const deadlineAt = t0 + (isSeriesSlug ? PLAY_DEADLINE_SERIES_MS : PLAY_DEADLINE_MS);
    let out;
    try {
        if (playInflight.has(slug)) { out = await playInflight.get(slug); if (out && out.code) return res.status(out.code).json(out.body); }
        const resolveJob = (async () => playSemaphore.run(() => Promise.race([
            resolveMoviePlay(slug, { deadlineAt }),
            // v4 (b): seriesFallbackPlay dijalankan PARALEL sejak awal (bukan
            // menunggu resolver embed utama gagal) — resolver utama biasanya
            // gagal cepat (<8 dtk) untuk series, dan race Promise.race akan
            // memakai hasil pertama yang sukses.
            (async () => {
                // film: jangan pernah menang race (resolve dengan promise yang
                // tak pernah settle, bukan null — null akan menang Promise.race
                // dan membuat `out` null → out.code TypeError → 500)
                if (!isSeriesSlug) return new Promise(() => {});
                await new Promise((r) => setTimeout(r, 8000)); // beri resolver embed utama jalan dulu
                const sf = await seriesFallbackPlay(slug);
                // fallback gagal: diam (promise tak pernah settle) — biarkan
                // resolver utama / timer deadline yang menang, bukan undefined
                if (!sf) return new Promise(() => {});
                return sf;
            })(),
            // Patch Muse 14 Des (ditulis ulang di basis repo oleh Hermes, deskripsi
            // pesan bridge 52fb476d): sumber maraton tv13/nontondrama — slug
            // episode dari listing maraton tidak dikenal resolver lama (404)
            // padahal rantai nontondramaEpisodeHls bisa. Kontender paralel,
            // gagal = diam (never-settle), bukan 404 — biar kontender lain /
            // timer tetap punya kesempatan.
            (async () => {
                if (!/-season-\d+-episode-\d+/i.test(slug)) return new Promise(() => {});
                try {
                    // Alias judul sama beda nama sumber: Deception (mirror
                    // generik, file .fd mentah) = Lies di nontondrama (HLS).
                    const epSlug = slug
                        .replace(/^100-days-of-deception-season-/, "100-days-lies-season-")
                        .replace(/^(100-days-lies-season-\d+-episode-\d+)$/, "$1-2026");
                    const ep = await nontondramaEpisodeHls(epSlug);
                    if (!ep || !ep.file) return new Promise(() => {});
                    // Fix review Muse 14 Des: warm throw tidak boleh membuang
                    // ep yang sudah ketemu - bungkus warm try/catch sendiri.
                    try { warmPlayCache(ep.file); } catch (wErr) {}
                    return { code: 200, body: { status: true, title: ep.title || slug, poster: ep.poster || null, hls: hlsUrl(ep.file), direct: ep.file, provider: "nontondrama", kind: streamKind(ep.file) } };
                } catch (e) { return new Promise(() => {}); }
            })(),
            (async () => {
                if (!slug.startsWith("the-")) return new Promise(() => {});
                try {
                    const v = await resolveMoviePlay(slug.slice(4), { deadlineAt });
                    if (v && v.code === 200) return v;
                } catch (e) {}
                return new Promise(() => {});
            })(),
            new Promise((resolve) => setTimeout(() => resolve({ code: 404, body: { status: false, message: "Player tidak ditemukan" } }), isSeriesSlug ? PLAY_DEADLINE_SERIES_MS : PLAY_DEADLINE_MS))
        ])))();
        playInflight.set(slug, resolveJob);
        try { out = await resolveJob; } finally { playInflight.delete(slug); }
    } catch (e) {
        if (e && (e.code === "PLAY_SEMAPHORE_TIMEOUT" || e.code === "PLAY_SEMAPHORE_QUEUE_FULL")) {
            playLog("shed", slug, "reason=" + e.code + " waitMs=" + (e.waitMs || 0) + " stats=" + JSON.stringify(playSemaphore.stats()));
            res.set("Retry-After", "5");
            return res.status(503).json({ status: false, message: "Server sedang sibuk, coba lagi sebentar.", retry_after_seconds: 5 });
        }
        throw e;
    }
    const effDeadlineMs = isSeriesSlug ? PLAY_DEADLINE_SERIES_MS : PLAY_DEADLINE_MS;
    const timedOut = Date.now() - t0 >= effDeadlineMs - 100;
    // Fallback byse via jalur /stream (7 Des, temuan Muse + verifikasi
    // Hermes: /play 404 padahal /stream resolve embed byse yang SAMA jadi
    // HLS valid — akar masalah: rantai /play kehabisan budget sebelum
    // sempat fetch halaman base & melihat embed byse, bukan embed hilang).
    // Revisi live (temuan Muse 7 Des, /play masih 404 setelah deploy):
    // (a) fallback streamMovies() scrape LIVE ~12-33 dtk dingin dan kena
    //     withTimeout 10000 — sekarang pakai hasil /stream ter-cache dulu;
    // (b) verifikasi HLS byse dari egress VM bisa diblokir CDN — kalau
    //     hls_final byse sudah terverifikasi di /stream, pakai langsung.
    // Kalau resolve gagal juga, jatuh ke perilaku lama (cache negative).
    if (out.code === 404) {
        try {
            const scHit = streamCacheGet(slug);
            const scRes = scHit && scHit.result;
            if (scRes && scRes.hls_final) {
                warmPlayCache(scRes.hls_final);
                const ok = { code: 200, body: { status: true, title: scRes.title || slug, poster: scRes.poster || null, hls: hlsUrl(scRes.hls_final), direct: scRes.hls_final, provider: scRes.provider || "byse" } };
                playCacheSet(slug, ok);
                return res.status(200).json(ok.body);
            }
            const stream = (scRes && scRes.stream && scRes.stream.length) ? scRes : await withTimeout(streamMovies(slug), 10000);
            const byseItem = stream && stream.stream && stream.stream.find((s) => s && s.href &&
                (/(bysesayeveum\.com|n1mwq\.org)\/e\//.test(s.href) || /^https?:\/\/byselapuix\.com\/d\//.test(s.href)));
            if (byseItem) {
                const byseHref = byseItem.href.replace(/^https?:\/\/byselapuix\.com\/d\//, "https://byselapuix.com/e/");
                const parent = (process.env.LK21_BASE_MOVIE_2 || process.env.LK21_BASE_MOVIE || "") + slug;
                // deadlineAt: PoW byse dingin dibatasi — jangan sampai /play
                // total ~60-75 dtk setelah deadline utama (catatan review Muse).
                const byse = await byseResolve(byseHref, parent, { deadlineAt: t0 + effDeadlineMs + 15000 });
                if (byse && byse.hls) {
                    warmPlayCache(byse.hls);
                    const ok = { code: 200, body: { status: true, title: (stream && stream.title) || slug, poster: (stream && stream.poster) || null, hls: hlsUrl(byse.hls), direct: byse.hls, provider: "byse" } };
                    playCacheSet(slug, ok);
                    return res.status(200).json(ok.body);
                }
            }
        } catch (e) { /* fallback gagal — lanjut perilaku lama di bawah */ }
    }
    // 404 karena race 30 dtk kehabisan waktu (bukan "tidak ada player")
    // 500/502 transient tidak di-blacklist (bisa pulih sendiri).
    // deadline efektif: series 45 dtk, film 30 dtk (dipakai untuk timedOut
    // juga, supaya series yang 404 di 35-45 dtk tidak salah masuk
    // negative-timeout cache 20 mnt — harus blacklist 6 jam)
    playLog(out.code === 200 ? "resolve_ok" : (timedOut ? "resolve_timeout" : "resolve_fail"), slug,
        "code=" + out.code + " dtMs=" + (Date.now() - t0) + " timedOut=" + (timedOut ? 1 : 0));
    if (out.code === 404 && timedOut) playNegTimeoutSet(slug);
    if (out.code === 404 && !timedOut) playNegSet(slug);
    if (!timedOut) playCacheSet(slug, out);
    return res.status(out.code).json(out.body);
});

// Host CDN vidara yang diizinkan /hls — didaftarkan dinamis tiap /play
// memanggil vidara API. Host CDN vidara rotasi per file (s1q2105.com,
// 97bf1.com, ...) sehingga tak bisa whitelist statis. Hanya host yang
// server sendiri dapat dari vidara.to yang masuk; kedaluwarsa 8 jam.
const dynamicHosts = new Map();
function isPrivateHost(h) {
    h = String(h || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")
        || h.endsWith(".internal") || h.endsWith(".home.arpa")) return true;
    // IPv6: loopback, unspecified, link-local fe80::/10, ULA fc00::/7,
    // dan IPv4-mapped ::ffff:a.b.c.d / ::ffff:7f00:1 (URL menormalkan
    // bentuk desimal/oktal/heksadesimal IPv4, tapi mapped tetap lolos).
    if (h.includes(":")) {
        if (h === "::1" || h === "::" || /^fe[89ab]/.test(h) || /^f[cd]/.test(h)) return true;
        const mapped = /^::ffff:(.+)$/.exec(h);
        if (mapped) {
            const tail = mapped[1];
            if (tail.includes(".")) return isPrivateHost(tail);
            const parts = tail.split(":");
            if (parts.length === 2) {
                const n = (parseInt(parts[0], 16) << 16) + parseInt(parts[1], 16);
                return isPrivateHost([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
            }
            return true;
        }
        return false;
    }
    const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
    if (!m) return false;
    const [a, b] = [parseInt(m[1], 10), parseInt(m[2], 10)];
    return a === 0 || a === 10 || a === 127 || a >= 224
        || (a === 100 && b >= 64 && b <= 127)          // CGNAT 100.64/10
        || (a === 169 && b === 254)                    // link-local/metadata
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && (b === 168 || b === 0))       // 192.168/16, 192.0.0/24
        || (a === 198 && (b === 18 || b === 19));      // benchmarking 198.18/15
}
/* Fetch dengan revalidasi redirect (audit 20 Des 2026): fetch bawaan
   mengikuti redirect tanpa cek, jadi host allowlist yang 302 ke
   169.254.169.254/localhost = SSRF internal. Tiap hop: protokol
   http/https + bukan host privat; bila allowHost diberikan, tiap hop
   juga harus lolos allowHost. Maks 5 redirect. */
async function fetchChecked(url, opts, allowHost) {
    let current = String(url);
    for (let hop = 0; hop <= 5; hop++) {
        let u;
        try { u = new URL(current); } catch (e) { throw new Error("bad url"); }
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("bad protocol");
        if (isPrivateHost(u.hostname)) throw new Error("private host blocked");
        if (allowHost && !allowHost(u.hostname)) throw new Error("host tidak diizinkan");
        const r = await fetch(current, { ...opts, redirect: "manual" });
        if (![301, 302, 303, 307, 308].includes(r.status)) return r;
        const loc = r.headers.get("location");
        if (!loc || hop === 5) return r;
        try { if (r.body) await r.body.cancel(); } catch (e) {}
        current = new URL(loc, u).toString();
    }
    throw new Error("too many redirects");
}
function allowDynamicHost(fileUrl) {
    try {
        const h = new URL(fileUrl).hostname;
        if (isPrivateHost(h)) return;
        dynamicHosts.set(h, Date.now() + 8 * 3600 * 1000);
    } catch (e) {}
}
function dynamicHostAllowed(h) {
    const exp = dynamicHosts.get(h);
    if (!exp) return false;
    if (Date.now() > exp) { dynamicHosts.delete(h); return false; }
    return true;
}

// Proxy HLS: rewrite playlist agar segmen lewat kita juga
const rlMap = new Map(); // ip -> {count, reset}
function clientIp(req) {
    const sock = String(req.socket.remoteAddress || "").replace(/^::ffff:/, "");
    const cf = String(req.headers["cf-connecting-ip"] || "").trim();
    // cf-connecting-ip hanya dipercaya bila request datang lewat tunnel
    // lokal (socket loopback/privat, header diset Cloudflare) atau env
    // eksplisit. Di domain Railway langsung header ini bisa dipalsukan
    // klien untuk memutar bucket rate-limit.
    if (cf && (process.env.TRUST_CF_CONNECTING_IP === "1" || isPrivateHost(sock) || sock === "::1"))
        return cf.slice(0, 64);
    // X-Forwarded-For: entri TERAKHIR ditambah edge (Railway), entri awal
    // bisa dipalsukan klien.
    const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1].slice(0, 64);
    return sock.slice(0, 64) || "unknown";
}
function rateLimit(req, res, max, windowMs) {
    // Bucket terpisah per (max,window): /search 60/mnt tidak ikut
    // menghitung segmen /hls 900/mnt dari IP yang sama.
    const ip = max + "/" + windowMs + ":" + clientIp(req);
    const now = Date.now();
    let e = rlMap.get(ip);
    if (!e || now > e.reset) { e = { count: 0, reset: now + windowMs }; rlMap.set(ip, e); }
    e.count++;
    if (rlMap.size > 5000) { // buang yang kedaluwarsa saja, jangan reset semua
        for (const [k, v] of rlMap) if (now > v.reset) rlMap.delete(k);
    }
    if (e.count > max) { res.set("Retry-After", "60"); res.status(429).end("Terlalu banyak request, tunggu sebentar."); return false; }
    return true;
}

// Pre-warm cache /hls (2026-11-07): prefetch 2-3 segmen ke depan supaya
// segmen lambat/flaky (host s501740, 44-210KB/s) sudah ada di memori saat
// player memintanya. Segmen kini berekstensi .woff (~55KB), bukan .ts —
// cache menyimpan buffer + content-type apa adanya, tanpa asumsi ekstensi.
const SEG_CACHE_MAX_ENTRIES = 200;
const SEG_CACHE_MAX_BYTES = 200 * 1024 * 1024; // 200MB
const SEG_CACHE_TTL = 8 * 3600 * 1000; // 8 jam, sejalan allowlist dinamis
const segCache = new Map(); // url -> {buf, ct, ts}
let segCacheBytes = 0;
const segInflight = new Set(); // url yang sedang di-prefetch
const segIndex = new Map(); // segUrl -> {list, idx}

// Cache teks m3u8 (2026-12-02): master + variant vidara masing-masing
// ~3-4 dtk dari upstream. Playlist VOD statis; varian di dalam master
// TANPA token, jadi teks yang sudah di-rewrite aman di-cache singkat.
// Key = URL lengkap (termasuk token) — token berbeda = entri berbeda.
const M3U8_CACHE_TTL_MS = 5 * 60 * 1000;
const M3U8_CACHE_MAX = 1000;
const m3u8Cache = new Map(); // url -> { txt, segList, directSegs, ts }
function m3u8CacheGet(url) {
    const e = m3u8Cache.get(url);
    if (!e) return null;
    if (Date.now() - e.ts > M3U8_CACHE_TTL_MS) { m3u8Cache.delete(url); return null; }
    return e;
}
function m3u8CacheSet(url, txt, segList, directSegs, ranges) {
    if (m3u8Cache.size >= M3U8_CACHE_MAX) { const k = m3u8Cache.keys().next().value; m3u8Cache.delete(k); }
    m3u8Cache.set(url, { txt: txt, segList: segList, directSegs: !!directSegs, ranges: ranges || null, ts: Date.now() });
}
function segCachePrune() {
    while ((segCache.size > SEG_CACHE_MAX_ENTRIES || segCacheBytes > SEG_CACHE_MAX_BYTES) && segCache.size) {
        const k = segCache.keys().next().value;
        segCacheBytes -= segCache.get(k).buf.length;
        segCache.delete(k);
    }
}
function segCacheSet(url, buf, ct, total) {
    const old = segCache.get(url);
    if (old) segCacheBytes -= old.buf.length;
    segCache.set(url, { buf, ct, total: total || null, ts: Date.now() });
    segCacheBytes += buf.length;
    segCachePrune();
}
function segCacheGet(url) {
    const e = segCache.get(url);
    if (!e) return null;
    if (Date.now() - e.ts > SEG_CACHE_TTL) { segCacheBytes -= e.buf.length; segCache.delete(url); return null; }
    return e;
}
function segContentType(ctUp) {
    const isMedia = /^(video|audio)\//.test(ctUp) || ctUp.includes("octet-stream");
    return isMedia ? ctUp : "video/mp2t";
}
async function segPrefetch(url) {
    if (segCacheGet(url) || segInflight.has(url)) return;
    let h; try { h = new URL(url).hostname; } catch { return; }
    if (!/(^|\.)playcdn\.de$|(^|\.)videonode\.de$|(^|\.)seneng\.store$|(^|\.)s1q2105\.com$|^esse\.[a-z0-9-]+\.[a-z]+$|^[a-z]+\.[a-z]+\.xyz$|(^|\.)stream121\.space$|(^|\.)stream\d+\.online$|(^|\.)gdriveplayer\.to$|(^|\.)owphbf24\.com$|(^|\.)r66nv9ed\.com$/.test(h) && !dynamicHostAllowed(h)) return;
    const ref = (/(owphbf24|r66nv9ed)\.com$/.test(h)) ? "https://layarkaca21.city/" : (/seneng\.store$|^esse\./.test(h)) ? "https://sharer.link/" : (/s1q2105\.com$/.test(h) ? "https://vidara.to/" : (/stream121\.space$/.test(h) ? "https://gdriveplayer.to/" : "https://playcdn.de/"));
    segInflight.add(url);
    try {
        const r = await fetchChecked(url, { signal: AbortSignal.timeout(30000), headers: { "User-Agent": "Mozilla/5.0", "Referer": ref } });
        if (!r.ok) return;
        if (parseInt(r.headers.get("content-length"), 10) > 32 * 1024 * 1024) return;
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 32 * 1024 * 1024) return;
        segCacheSet(url, buf, segContentType(r.headers.get("content-type") || ""));
    } catch (e) { /* prefetch gagal diam-diam; request asli tetap fetch langsung */ }
    finally { segInflight.delete(url); }
}
function segWarmAhead(list, idx, n) {
    for (let i = 1; i <= n; i++) {
        const u = list[idx + i];
        if (u) segPrefetch(u); // fire-and-forget
    }
}

/* Prefetch segmen byte-range Dewasa 18+ (20 Des 2026): segmen juicycodes
   adalah potongan Range dari satu file besar, throughput upstream per
   koneksi lambat (~90KB/s terukur, seg0 1,5MB = 17 dtk) sehingga klik
   Putar lama sekali keputar. Prefetch HARUS memakai Range persis +
   Referer embed + UA Chrome penuh (tanpa itu upstream 401 / file penuh).
   Hasil disimpan per url|zr; /hls menyajikan dari cache sebelum fetch. */
const RANGE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/* Fetch satu potongan byte-range sebagai 4 sub-range paralel: upstream
   juicycodes membatasi throughput per koneksi (~66-90KB/s terukur),
   segmen 1-1,5MB butuh 15-17 dtk satu koneksi. Mengembalikan
   { chunks: [Promise<Buffer>...], total } atau null bila upstream
   mengabaikan Range / gagal (pemanggil fallback fetch tunggal). */
async function fetchRangeChunks(url, zr, referer) {
    const m = /^(\d+)-(\d+)$/.exec(zr || "");
    if (!m) return null;
    const start = parseInt(m[1], 10), end = parseInt(m[2], 10);
    const len = end - start + 1;
    const n = len >= 512 * 1024 ? 4 : 1;
    const part = Math.ceil(len / n);
    const jobs = [];
    for (let i = 0; i < n; i++) {
        const a = start + i * part, b = Math.min(end, a + part - 1);
        if (a > b) break;
        jobs.push({ a, b });
    }
    const resps = await Promise.all(jobs.map(async ({ a, b }) => {
        const r = await fetchChecked(url, {
            signal: AbortSignal.timeout(60000),
            headers: { "User-Agent": RANGE_UA, "Referer": referer || "https://bezplay.xyz/", "Range": "bytes=" + a + "-" + b },
        });
        const cr = r.headers.get("content-range") || "";
        if (r.status !== 206 || !cr.startsWith("bytes " + a + "-" + b + "/")) {
            try { if (r.body) await r.body.cancel(); } catch (e) {}
            throw new Error("range tidak dihormati upstream: " + r.status + " " + cr);
        }
        return { r, total: parseInt(cr.split("/")[1], 10) || null, want: b - a + 1 };
    }));
    return {
        total: resps[0].total,
        chunks: resps.map(({ r, want }) => r.arrayBuffer().then((ab) => {
            const buf = Buffer.from(ab);
            if (buf.length !== want) throw new Error("chunk ukuran salah");
            return buf;
        })),
    };
}
async function segPrefetchRange(url, zr, referer) {
    const key = url + "|" + zr;
    if (segCacheGet(key) || segInflight.has(key)) return;
    segInflight.add(key);
    try {
        const got = await fetchRangeChunks(url, zr, referer);
        if (!got) return;
        const buf = Buffer.concat(await Promise.all(got.chunks));
        segCacheSet(key, buf, "video/mp2t", got.total);
    } catch (e) { /* prefetch gagal diam-diam; request asli fetch langsung */ }
    finally { segInflight.delete(key); }
}
/* Warm berurutan, BUKAN paralel antar-segmen: 6 prefetch paralel terbukti
   berebut bandwidth upstream dan memperlambat seg0 yang sedang ditunggu
   player. Seg0 dulu sampai beres, baru segmen berikutnya. */
async function segWarmRanges(segList, ranges, referer, fromIdx, n) {
    if (!segList || !ranges) return;
    for (let i = fromIdx; i < Math.min(segList.length, fromIdx + n); i++) {
        if (segList[i] && ranges[i]) await segPrefetchRange(segList[i], ranges[i], referer);
    }
}
function segWarmRanges(segList, ranges, referer, fromIdx, n) {
    if (!segList || !ranges) return;
    for (let i = fromIdx; i < Math.min(segList.length, fromIdx + n); i++) {
        if (segList[i] && ranges[i]) segPrefetchRange(segList[i], ranges[i], referer);
    }
}

// Segmen DIRECT (03 Des 2026): host stream*.online (vidhide/gdframe)
// terbukti ACAO "*" + tanpa cek Referer - player HP boleh ambil segmen
// langsung ke upstream tanpa lewat proxy /hls (lebih cepat, hemat egress
// VM). Host tokenized (sprintcdn/byse, 97bf1/vidara, esse/sharer) TETAP
// lewat proxy (token bisa terikat IP). gdriveplayer (stream121.space)
// belum teruji CORS-nya - tetap proxy.
const SEG_DIRECT_RE = /^(?:[a-z0-9-]+\.)?stream\d+\.online$/i; // stream111.online + lowhls11.stream111.online (gdframe/vidhide, ACAO * terverifikasi 3 Des)
function isDirectSegUrl(u) { try { return SEG_DIRECT_RE.test(new URL(u).hostname); } catch (e) { return false; } }

// Warm cache saat /play (2026-11-07): /play memberi head start - ambil
// playlist m3u8 di server & prefetch 10 segmen pertama SEBELUM player minta
// seg#0. Fire-and-forget: /play tidak menunggu prefetch selesai.
// Master playlist (vidara: 1 varian) diikuti ke varian dulu.
async function warmPlayCache(fileUrl) {
    try {
        // MP4 progressive: tidak ada segmen playlist untuk dipanaskan.
        if (/\.mp4(\?|$)/i.test(fileUrl || '')) return;
        let h; try { h = new URL(fileUrl).hostname; } catch { return; }
        const ref = (/owphbf24\.com$/.test(h)) ? "https://layarkaca21.city/" : (/seneng\.store$|^esse\./.test(h)) ? "https://sharer.link/" : ((/s1q2105\.com$/.test(h) || /streamix\.so$/.test(h)) ? "https://vidara.to/" : (/stream121\.space$/.test(h) ? "https://gdriveplayer.to/" : "https://playcdn.de/"));
        const r = await fetchChecked(fileUrl, { signal: AbortSignal.timeout(30000), headers: { "User-Agent": "Mozilla/5.0", "Referer": ref } });
        if (!r.ok) return;
        const txt = await r.text();
        if (/#EXT-X-STREAM-INF/.test(txt)) {
            const lines = txt.split("\n").map(x => x.trim()).filter(x => x && !x.startsWith("#"));
            if (!lines.length) return;
            return warmPlayCache(new URL(lines[0], new URL(fileUrl)).toString());
        }
        const base = new URL(fileUrl);
        const segList = [];
        for (const line of txt.split("\n")) {
            const t = line.trim();
            if (t && !t.startsWith("#")) { try { segList.push(new URL(t, base).toString()); } catch (e) {} }
        }
        for (const m of txt.matchAll(/https?:\/\/[^"'\s<>]+/g)) { try { allowDynamicHost(m[0]); } catch (e) {} }
        for (const u of segList) allowDynamicHost(u);
        if (segList.length) {
            for (let i = 0; i < segList.length; i++) segIndex.set(segList[i], { list: segList, idx: i });
            // Segmen direct (stream*.online) tidak pernah lewat /hls -
            // jangan buang egress untuk memanaskannya.
            if (segList.some((u) => !isDirectSegUrl(u))) segWarmAhead(segList, -1, 10); // panaskan 10 segmen pertama
        }
    } catch (e) { /* warm gagal diam-diam; /hls tetap jalan normal */ }
}


/* Registry URL segmen pendek (20 Des 2026): playlist byte-range Dewasa
   berisi 365 URL token ~600 char = 252KB, transfer+parse-nya sendiri
   1,2-2,5 dtk. Segmen diganti /hls?s=<id>.<idx>, URL asli + range +
   referer disimpan server-side (TTL 3 jam untuk sesi putar/seek). */
const segRegistry = new Map(); // id -> { segList, ranges, referer, ts }
function registerSegPlaylist(playlistUrl, segList, ranges, referer) {
    const id = require("crypto").createHash("sha1").update(playlistUrl).digest("hex").slice(0, 12);
    if (segRegistry.size >= 300) {
        const now = Date.now();
        for (const [k, v] of segRegistry) { if (now - v.ts > 3 * 3600 * 1000) segRegistry.delete(k); }
        if (segRegistry.size >= 300) segRegistry.delete(segRegistry.keys().next().value);
    }
    segRegistry.set(id, { segList, ranges, referer, ts: Date.now() });
    return id;
}

/* Rewrite playlist HLS untuk player: segmen direct dibiarkan absolut,
   sisanya lewat /hls?u=, range byte-range ditanam sebagai &zr=.
   Mengembalikan teks + daftar segmen + ranges sejajar (untuk prefetch). */
function rewriteHlsPlaylist(txt, playlistUrl, shortId) {
    const base = new URL(playlistUrl);
    const segList = [];
    const ranges = [];
    let pendingRange = null;
    const out = txt.split("\n").map(line => {
        const t = line.trim();
        const br = /^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?/.exec(t);
        if (br) pendingRange = { len: parseInt(br[1], 10), off: parseInt(br[2] || "0", 10) };
        if (!t || t.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/g, (_, x) => { const abs = new URL(x, base).toString(); return isDirectSegUrl(abs) ? 'URI="' + abs + '"' : 'URI="/hls?u=' + encodeURIComponent(abs) + '"'; });
        }
        const abs = new URL(t, base).toString();
        const segIdx = segList.length;
        segList.push(abs);
        ranges.push(pendingRange ? pendingRange.off + "-" + (pendingRange.off + pendingRange.len - 1) : null);
        if (isDirectSegUrl(abs)) { pendingRange = null; return abs; }
        if (shortId && pendingRange) { pendingRange = null; return "/hls?s=" + shortId + "." + segIdx; }
        const zr = pendingRange ? "&zr=" + pendingRange.off + "-" + (pendingRange.off + pendingRange.len - 1) : "";
        pendingRange = null;
        return "/hls?u=" + encodeURIComponent(abs) + zr;
    }).join("\n");
    return { txt: out, segList, ranges };
}

/* Warm Dewasa 18+ saat /play di-resolve (termasuk prefetch warmPlay dari
   UI saat detail dibuka): ambil playlist sekarang (upstream 2-6 dtk),
   simpan ke m3u8Cache, lalu prefetch segmen pertama berurutan dengan
   Range persis. Klik Putar sesudahnya: /play cache + playlist cache +
   seg0 dari memori, bukan resolve+playlist+segmen dingin berurutan
   (terukur total 26 dtk sebelum ini). Fire-and-forget. */
async function warmAdultPlaylist(fileUrl, embedUrl) {
    try {
        if (m3u8CacheGet(fileUrl)) return;
        const r = await fetchChecked(fileUrl, {
            signal: AbortSignal.timeout(30000),
            headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                "Referer": embedUrl || "https://bezplay.xyz/",
            },
        });
        if (!r.ok) return;
        const raw = await r.text();
        if (!raw.includes("#EXTM3U")) return;
        for (const m of raw.matchAll(/https?:\/\/[^"'\s<>]+/g)) {
            try { allowDynamicHost(m[0]); } catch (e) {}
        }
        const first = rewriteHlsPlaylist(raw, fileUrl);
        const shortId = first.ranges.some(Boolean)
            ? registerSegPlaylist(fileUrl, first.segList, first.ranges, embedUrl) : null;
        const { txt, segList, ranges } = shortId
            ? rewriteHlsPlaylist(raw, fileUrl, shortId) : first;
        for (let i = 0; i < segList.length; i++) {
            segIndex.set(segList[i], { list: segList, idx: i, ranges, referer: embedUrl });
            if (embedUrl) registerSohibReferer(segList[i], embedUrl);
        }
        m3u8CacheSet(fileUrl, txt, segList, false, ranges);
        segWarmRanges(segList, ranges, embedUrl, 0, 4);
    } catch (e) { /* warm gagal diam-diam; jalur normal tetap jalan */ }
}

const IMG_HOST_RE = /(^|\.)lk21asia\.com$|(^|\.)layarkaca21\.city$|(^|\.)idlix\.bar$|(^|\.)film21idlix\.biz$|(^|\.)idlixfilm\.bar$|(^|\.)lk21-layarkaca21\.fit$|(^|\.)lk21-layarkaca21\.live$|(^|\.)lk21official\.cloud$|(^|\.)lk21official\.cc$|(^|\.)lk21official\.dev$|(^|\.)nontondrama\.vip$|(^|\.)zonafilm\.shop$|(^|\.)onty\.website$|(^|\.)img\.onty\.website$|(^|\.)poster\.assetsy\.de$|(^|\.)rts\.gdn$|(^|\.)lk21-layarkaca21\.online$|(^|\.)lk21asiabaru\.com$|(^|\.)idlix\.me$|(^|\.)indoxxidlix\.site$|(^|\.)indoxxidlix\.com$|(^|\.)image\.tmdb\.org$|(^|\.)lk21movie\.mom$|(^|\.)tompkinsworkforceny\.org$|(^|\.)nontonfilm21\.live$|(^|\.)layarkaca21\.shop$|(^|\.)nblh\.org$|^159\.223\.68\.21$/;
const HLS_HOST_RE = /(^|\.)playcdn\.de$|(^|\.)videonode\.de$|(^|\.)seneng\.store$|(^|\.)s1q2105\.com$|^esse\.[a-z0-9-]+\.[a-z]+$|^[a-z]+\.[a-z]+\.xyz$|(^|\.)stream121\.space$|(^|\.)stream\d+\.online$|(^|\.)gdriveplayer\.to$|(^|\.)owphbf24\.com$|(^|\.)streamix\.so$|(^|\.)icefile\.web\.id$|(^|\.)watch\.asiastream\.cc$|(^|\.)r2\.cdnvidcuy\.xyz$|(^|\.)sssrr\.org$/;
const hlsHostAllowed = (h) => HLS_HOST_RE.test(h) || dynamicHostAllowed(h);

// Proxy poster gambar (fix "No Poster"): browser HP tidak bisa memuat gambar
// langsung dari lk21asia/layarkaca21 (hotlink/filter ISP), jadi gambar
// disajikan lewat domain sendiri. Anti-SSRF: hanya host gambar yang dipakai.
app.get("/img", async (req, res) => {
    if (!rateLimit(req, res, 900, 60000)) return;
    const u = req.query.u;
    if (!u || !/^https?:\/\//.test(u)) return res.status(400).end("bad url");
    let h; try { h = new URL(u).hostname; } catch { return res.status(400).end("bad url"); }
    if (!IMG_HOST_RE.test(h) || isPrivateHost(h)) return res.status(403).end("host tidak diizinkan");
    try {
        // Redirect dicek ulang per hop ke allowlist yang sama (anti-SSRF).
        const r = await fetchChecked(u, { signal: AbortSignal.timeout(20000), headers: { "User-Agent": "Mozilla/5.0", "Referer": new URL(u).origin + "/" } }, (hh) => IMG_HOST_RE.test(hh));
        if (!r.ok) return res.status(502).end("upstream " + r.status);
        const ct = r.headers.get("content-type") || "";
        if (!/^image\//.test(ct)) return res.status(502).end("bukan gambar");
        if (parseInt(r.headers.get("content-length"), 10) > 5 * 1024 * 1024) return res.status(502).end("gambar terlalu besar");
        const chunks = []; let total = 0;
        for await (const chunk of r.body) {
            total += chunk.length;
            if (total > 5 * 1024 * 1024) { try { await r.body.cancel(); } catch (e) {} return res.status(502).end("gambar terlalu besar"); }
            chunks.push(chunk);
        }
        const buf = Buffer.concat(chunks);
        res.set("Content-Type", ct);
        res.set("Cache-Control", "public, max-age=86400");
        return res.send(buf);
    } catch (e) {
        return res.status(502).end("gagal mengambil gambar");
    }
});

// [play-log] (08 Des 2026): logging ringan jalur /hls untuk diagnosa
// mati-menit-30 — satu baris JSON per request playlist/segmen: status,
// ukuran vs content-length upstream, err.message kalau gagal. File
// dirotasi >5MB. Non-breaking: semua log dibungkus try/catch diam.
const HLS_LOG_PATH = process.env.HLS_LOG_PATH || "/tmp/zona-hls-playlog.jsonl";
const HLS_LOG_MAX = 5 * 1024 * 1024;
const fs = require("fs");
function hlsLog(kind, url, status, bytes, expected, err) {
    try {
        try { if (fs.existsSync(HLS_LOG_PATH) && fs.statSync(HLS_LOG_PATH).size > HLS_LOG_MAX) fs.renameSync(HLS_LOG_PATH, HLS_LOG_PATH + ".1"); } catch (e) {}
        let host = "", tail = "";
        try { const _u = new URL(url); host = _u.hostname; tail = _u.pathname.split("/").pop().slice(0, 48); } catch (e) {}
        fs.appendFileSync(HLS_LOG_PATH, JSON.stringify({
            ts: new Date().toISOString(), kind, host, file: tail,
            status: status, bytes: bytes, expected: expected || null,
            err: err ? String(err.message || err).slice(0, 200) : null
        }) + "\n");
    } catch (e) { /* logging tidak boleh bikin playback gagal */ }
}

app.get("/hls", async (req, res) => {
    if (!rateLimit(req, res, 900, 60000)) return;
    let u = req.query.u;
    let zrQ = req.query.zr || null;
    if (!u && req.query.s) {
        const sm = /^([a-f0-9]{12})\.(\d+)$/.exec(String(req.query.s));
        const reg = sm && segRegistry.get(sm[1]);
        const idx = sm ? parseInt(sm[2], 10) : -1;
        if (!reg || !reg.segList[idx]) return res.status(404).end("segmen kedaluwarsa, muat ulang player");
        reg.ts = Date.now();
        u = reg.segList[idx];
        if (reg.ranges && reg.ranges[idx]) zrQ = reg.ranges[idx];
        if (reg.referer) registerSohibReferer(u, reg.referer);
    }
    if (!u || !/^https?:\/\//.test(u)) return res.status(400).end("bad url");
    // Anti-SSRF: hanya izinkan host video yang dipakai player (review sonnet-4.5)
    let h; try { h = new URL(u).hostname; } catch { return res.status(400).end("bad url"); }
    // CDN rotasi sumber memakai pola <hewan>.<brand>.xyz (duck/bunny/cat/... × qornexia/blaytoro/...)
    // + byse/SprintCDN: edge*.sprintcdn.owphbf24.com (resolver bysesayeveum, HLS 1080p).
    if (isPrivateHost(h) || !hlsHostAllowed(h)) { hlsLog("blocked", u, 403, 0, null); return res.status(403).end("host tidak diizinkan"); }
    // Sohib21 (04 Des 2026): VIDCUY MP4 (r2.cdnvidcuy.xyz) — Referer =
    // halaman embed vidcuy/crotvids dari registry server-side (pola
    // juraganfilm); tanpa entri registry, pakai origin vidcuy (probe:
    // Range 206 JUGA tanpa Referer, jadi fallback ini kemungkinan
    // besar tetap jalan). ASIASTREAM (watch.asiastream.cc; host segmen
    // mis. asiatik01.site didaftarkan dinamis dari playlist) terbukti
    // 200 TANPA Referer di semua tingkat — Referer di sini hanya
    // konsistensi dengan kondisi probe, bukan syarat.
    const isVidcuy = /\.r2\.cdnvidcuy\.xyz$/i.test(h);
    const isIcefile = /\.icefile\.web\.id$/i.test(h);
    const isRangeSeg = /(bezplay|barplay)\.xyz$|^amb[ae]r\./i.test(h);
    const ref = isIcefile
        ? (juraganRefererFor(u) || "https://tv54.juragan.film/")
        : (isVidcuy
        ? (sohib21RefererFor(u) || "https://vidcuy.xyz/")
        : ((/\.sssrr\.org$/.test(h)) ? (sohib21RefererFor(u) || "")
        : ((/(bezplay|barplay)\.xyz$|^amb[ae]r\./.test(h)) ? (sohib21RefererFor(u) || "https://bezplay.xyz/") : ((/owphbf24\.com$/.test(h)) ? "https://layarkaca21.city/" : (/seneng\.store$|^esse\./.test(h)) ? "https://sharer.link/" : (/s1q2105\.com$/.test(h) ? "https://vidara.to/" : (/stream121\.space$/.test(h) ? "https://gdriveplayer.to/" : (/watch\.asiastream\.cc$/.test(h) ? "https://watch.asiastream.cc/" : "https://playcdn.de/")))))));
    // m3u8 dari cache (playlist VOD statis, TTL 5 mnt) — hemat ~3-4 dtk
    // per playlist. Tetap panaskan 10 segmen pertama dari segList tersimpan.
    if (u.includes(".m3u8")) {
        const mhit = m3u8CacheGet(u);
        if (mhit) {
            if (mhit.ranges) segWarmRanges(mhit.segList, mhit.ranges, sohib21RefererFor(u), 0, 4);
            else if (mhit.segList && mhit.segList.length && !mhit.directSegs) segWarmAhead(mhit.segList, -1, 10);
            res.set("Content-Type", "application/vnd.apple.mpegurl");
            res.set("Cache-Control", "no-store");
            res.set("X-Zona-Cache", "HIT-m3u8");
            return res.send(mhit.txt);
        }
    }
    // Segmen byte-range dari cache prefetch: sajikan sebelum fetch upstream
    // (fetch dulu = seg0 tetap membayar upstream lambat walau sudah di memori).
    if (zrQ && /^(\d+)-(\d+)$/.test(zrQ)) {
        const cachedRange = segCacheGet(u + "|" + zrQ);
        if (cachedRange) {
            const ent0 = segIndex.get(u);
            if (ent0 && ent0.ranges) segWarmRanges(ent0.list, ent0.ranges, ent0.referer || ref, ent0.idx + 1, 4);
            hlsLog("seg-range-cache", u, 206, cachedRange.buf.length, null);
            res.status(206);
            res.set("Content-Type", "video/mp2t");
            res.set("Content-Range", "bytes " + zrQ + "/" + (cachedRange.total || "*"));
            res.set("Content-Length", String(cachedRange.buf.length));
            res.set("Accept-Ranges", "bytes");
            res.set("Cache-Control", "public, max-age=86400");
            res.set("X-Zona-Cache", "HIT-range");
            return res.send(cachedRange.buf);
        }
        const ent1 = segIndex.get(u);
        if (ent1 && ent1.ranges) segWarmRanges(ent1.list, ent1.ranges, ent1.referer || ref, ent1.idx + 1, 4);
    }
    // Segmen byte-range cache-miss: fetch 4 sub-range paralel dan stream
    // berurutan (chunk pertama ~250KB tiba jauh lebih cepat daripada
    // segmen utuh satu koneksi). Gagal sebelum byte pertama -> fallback
    // jalur fetch tunggal di bawah.
    if (zrQ && /^(\d+)-(\d+)$/.test(zrQ)) {
        try {
            const got = await fetchRangeChunks(u, zrQ, ref);
            if (got) {
                const zm = /^(\d+)-(\d+)$/.exec(zrQ);
                res.status(206);
                res.set("Content-Type", "video/mp2t");
                res.set("Content-Range", "bytes " + zrQ + "/" + (got.total || "*"));
                res.set("Content-Length", String(parseInt(zm[2], 10) - parseInt(zm[1], 10) + 1));
                res.set("Accept-Ranges", "bytes");
                res.set("Cache-Control", "public, max-age=86400");
                res.set("X-Zona-Cache", "MISS-chunked");
                const bufs = [];
                for (const chunkP of got.chunks) {
                    const buf = await chunkP;
                    bufs.push(buf);
                    if (!res.write(buf)) await new Promise(ok => res.once("drain", ok));
                }
                res.end();
                segCacheSet(u + "|" + zrQ, Buffer.concat(bufs), "video/mp2t", got.total);
                hlsLog("seg-range-chunked", u, 206, bufs.reduce((a, b) => a + b.length, 0), null);
                return;
            }
        } catch (e) {
            if (res.headersSent) { try { res.end(); } catch (_) {} return; }
            /* lanjut fallback fetch tunggal */
        }
    }
    try {
        // Sohib21 VIDCUY MP4: teruskan Range browser ke upstream (player
        // <video> butuh seek; tanpa ini seeking mati) dan timeout 10 mnt,
        // bukan 30 dtk — streaming progresif satu film berlangsung lama,
        // abort 30 dtk akan memotong putaran di tengah jalan. Req close
        // dari player tetap membatalkan reader (lihat bawah).
        // Juicycodes (bezplay/barplay): token HLS terikat UA Chrome penuh,
        // UA pendek "Mozilla/5.0" dibalas 401.
        const hlsUa = /(bezplay|barplay)\.xyz$|^amb[ae]r\./.test(h)
            ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            : "Mozilla/5.0";
        let r = await fetchChecked(u, { signal: AbortSignal.timeout((isVidcuy || isIcefile) ? 600000 : 30000), headers: { "User-Agent": hlsUa, "Referer": ref, ...((isVidcuy || isIcefile || isRangeSeg) && (zrQ || req.headers.range) ? { "Range": zrQ ? "bytes=" + zrQ : req.headers.range } : {}), ...(isIcefile ? { "Connection": "close" } : {}) } });
        // Juraganfilm MP4 dingin (04 Des 2026, terbukti live): icefile
        // membalas 202 {"success":false,"code":202,"retryAfter":3} saat
        // file belum hangat di PoP Cloudflare yang melayani request itu
        // (FRA hangat/206, CDG dingin/202 — 202 ini state per-PoP,
        // BUKAN timer: 6x poll ke CDG 18 dtk tetap 202). Ulangi GET
        // CEPAT (jeda 0,5 dtk, koneksi baru tiap percobaan supaya bisa
        // pindah PoP hangat — terbukti 10/12 -> 206) sampai 206 / maks
        // 12 percobaan. Tanpa ini player menerima JSON 202 sebagai
        // video. Kalau tetap 202 setelah itu -> 502 jujur di bawah
        // (bukan video palsu).
        if (isIcefile) {
            for (let att = 0; att < 12 && r.status === 202; att++) {
                try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
                await new Promise((ok) => setTimeout(ok, 500));
                r = await fetchChecked(u, { signal: AbortSignal.timeout(600000), headers: { "User-Agent": "Mozilla/5.0", "Referer": ref, "Connection": "close", ...(req.headers.range ? { "Range": req.headers.range } : {}) } });
            }
            if (r.status === 202) return res.status(502).end("upstream warming (202)");
        }
        // Upstream gagal (mis. streamix.so 521) -> JANGAN pipe halaman error HTML
        // sebagai video 200 (false success). Teruskan statusnya supaya player
        // bisa fallback ke sumber lain (direct / server berikutnya).
        if (!r.ok) return res.status(502).end("upstream " + r.status);
        const ct = r.headers.get("content-type") || "";
        // FAKE-200 guard (HLS-DEAD ext 04 Des 2026): upstream kadang balas
        // HTTP 200 berisi JSON error (Streamtape get_video dari IP server:
        // {"status":500,...} 48B) — bukan video. Jangan pipe sebagai 200;
        // 502 supaya player fallback ke direct/sumber berikut. Video asli
        // tidak pernah ber-content-type application/json.
        if (ct.includes("application/json")) return res.status(502).end("upstream bukan video (json)");
        if (u.includes(".m3u8") || ct.includes("mpegurl")) {
            let txt = await r.text();
            hlsLog("playlist", u, r.status, Buffer.byteLength(txt), parseInt(r.headers.get("content-length"), 10));
            const base = new URL(u);
            const segList = [];
            for (const line of txt.split("\n")) {
                const t = line.trim();
                if (t && !t.startsWith("#")) { try { segList.push(new URL(t, base).toString()); } catch (e) {} }
            }
            // FAKE-200 guard (HLS-DEAD ext 04 Des 2026): playlist yang
            // bukan playlist (#EXTM3U tidak ada) atau playlist media
            // kosong (tanpa #EXTINF dan tanpa varian #EXT-X-STREAM-INF)
            // = file mati — 502, jangan 200 kosong. Master playlist
            // wajar: punya varian (segList terisi).
            if (!txt.includes("#EXTM3U") || (!txt.includes("#EXT-X-STREAM-INF") && segList.length === 0)) {
                hlsLog("playlist-bad", u, 502, Buffer.byteLength(txt), null, new Error("playlist mati/kosong"));
                return res.status(502).end("playlist mati/kosong");
            }
            // Daftarkan host segmen yang disebut playlist ini (prefix + brand
            // CDN seneng.store rotasi: esse./fast./... x rosmala/bisniskreatif/...).
            // Hanya host yang server sendiri lihat di playlist dari sumber
            // yang sudah diizinkan yang masuk; segmen dicek ke allowlist ini.
            for (const m of txt.matchAll(/https?:\/\/[^"'\s<>]+/g)) {
                try { allowDynamicHost(m[0]); } catch (e) {}
            }
            // Segmen stream*.online dibiarkan absolut (direct) - player
            // ambil langsung ke upstream (CORS *, tanpa cek Referer);
            // yang lain tetap lewat /hls?u= (tokenized / belum teruji).
            const directSegs = segList.length > 0 && segList.every(isDirectSegUrl);
            let rw = rewriteHlsPlaylist(txt, u);
            if (rw.ranges.some(Boolean)) {
                const shortId = registerSegPlaylist(u, rw.segList, rw.ranges, ref);
                rw = rewriteHlsPlaylist(txt, u, shortId);
            }
            txt = rw.txt;
            const ranges = rw.ranges;
            const hasRanges = ranges.some(Boolean);
            if (segList.length) {
                for (let i = 0; i < segList.length; i++) {
                    segIndex.set(segList[i], { list: segList, idx: i, ranges, referer: ref });
                    if (hasRanges) registerSohibReferer(segList[i], ref);
                }
                if (segIndex.size > 20000) { for (const k of segIndex.keys()) { segIndex.delete(k); if (segIndex.size <= 15000) break; } }
                if (hasRanges) segWarmRanges(segList, ranges, ref, 0, 4); // byte-range: prefetch Range persis, bukan file penuh
                else if (!directSegs) segWarmAhead(segList, -1, 10);
            }
            m3u8CacheSet(u, txt, segList, directSegs, hasRanges ? ranges : null);
            res.set("Content-Type", "application/vnd.apple.mpegurl");
            res.set("Cache-Control", "no-store");
            res.set("X-Zona-Cache", "MISS-m3u8");
            return res.send(txt);
        }
        // segmen binary → pipe response fetch #1 langsung (JANGAN fetch ulang:
        // fetch ganda = 2 koneksi berebut bandwidth, segmen jadi 3x lebih lambat)
        // Pre-warm: kalau segmen sudah di-cache (di-prefetch saat segmen
        // sebelumnya diminta), sajikan dari memori — tanpa fetch ke CDN.
        const cached = req.headers.range ? null : segCacheGet(u);
        const ent = segIndex.get(u);
        if (ent && !zrQ) segWarmAhead(ent.list, ent.idx, 10);
        if (cached) {
            hlsLog("seg-cache", u, 200, cached.buf.length, null);
            res.set("Content-Type", cached.ct);
            res.set("Cache-Control", "public, max-age=86400");
            res.set("X-Zona-Cache", "HIT");
            return res.send(cached.buf);
        }

        // Kalau segmen sedang di-prefetch (mis. warm saat /play), tunggu
        // hasilnya daripada fetch ganda berebut bandwidth ke CDN lambat.
        // Prefetch gagal -> segInflight hilang -> lanjut fetch langsung.
        if (!req.headers.range && !zrQ && segInflight.has(u)) {
            const t0 = Date.now();
            let waited = null;
            while (Date.now() - t0 < 30000) {
                await new Promise(r => setTimeout(r, 200));
                waited = segCacheGet(u);
                if (waited) break;
                if (!segInflight.has(u)) break;
            }
            if (waited) {
                res.set("Content-Type", waited.ct);
                res.set("Cache-Control", "public, max-age=86400");
                res.set("X-Zona-Cache", "HIT-wait");
                return res.send(waited.buf);
            }
        }
        res.set("X-Zona-Cache", "MISS");
        // Sohib21 VIDCUY MP4: teruskan status 206 + header Range upstream
        // (tanpa ini respons selalu 200 dan seeking <video> rusak).
        if (isVidcuy || isIcefile || isRangeSeg) {
            res.status(r.status);
            for (const hn of ["content-range", "content-length", "accept-ranges"]) {
                const hv = r.headers.get(hn);
                if (hv) res.set(hn === "content-range" ? "Content-Range" : hn === "content-length" ? "Content-Length" : "Accept-Ranges", hv);
            }
        }
        const ctUp = ct;
        // CDN kadang salah label segmen TS (image/x-pict, font/woff, ...) — paksa
        // video/mp2t bila tipenya bukan media, biar player HP ketat tetap terima
        const isMedia = /^(video|audio)\//.test(ctUp) || ctUp.includes("octet-stream");
        const fallbackCt = /\.mp4(\?|$)/i.test(u) ? "video/mp4" : "video/mp2t";
        res.set("Content-Type", zrQ ? "video/mp2t" : (isMedia ? ctUp : fallbackCt));
        res.set("Cache-Control", "public, max-age=86400");
        const reader = r.body.getReader();
        req.on("close", () => reader.cancel().catch(()=>{}));
        // Juicycodes byte-range: upstream kadang membalas 206 file penuh
        // walau Range diminta potongan kecil; hls.js lalu abort. Potong
        // sendiri di proxy supaya respons persis Range yang diminta.
        const rangeM = isRangeSeg && ((zrQ && /^(\d+)-(\d+)$/.exec(zrQ)) || (req.headers.range && /^bytes=(\d+)-(\d+)$/.exec(req.headers.range)));
        if (rangeM) {
            const start = parseInt(rangeM[1], 10), end = parseInt(rangeM[2], 10);
            const total = parseInt((r.headers.get("content-range") || "").split("/")[1], 10) || parseInt(r.headers.get("content-length"), 10);
            const upRange = r.headers.get("content-range") || "";
            if (!upRange.startsWith(`bytes ${start}-${end}/`)) {
                res.status(206);
                res.set("Content-Range", `bytes ${start}-${end}/${total || "*"}`);
                res.set("Content-Length", String(end - start + 1));
                res.set("Accept-Ranges", "bytes");
                let pos = 0, sent = 0;
                while (sent < end - start + 1) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    const chunkStart = pos, chunkEnd = pos + value.length - 1;
                    pos += value.length;
                    if (chunkEnd < start) continue;
                    if (chunkStart > end) break;
                    const slice = value.subarray(Math.max(0, start - chunkStart), Math.min(value.length, end - chunkStart + 1));
                    if (!res.write(slice)) await new Promise(ok => res.once("drain", ok));
                    sent += slice.length;
                }
                try { await reader.cancel(); } catch (e) {}
                res.end();
                hlsLog("seg-range-slice", u, 206, sent, end - start + 1);
                return;
            }
        }
        // FAKE-200 guard (HLS-DEAD ext 04 Des 2026): dokumen error kecil
        // yang lolos sebagai 200 tanpa content-type json (mis. JSON
        // Streamtape 48B) — video asli tidak pernah berupa dokumen <1KB
        // yang diawali "{" atau "<". Cek chunk pertama saja; chunk video
        // normal (>=1KB) langsung ditulis tanpa menunggu.
        let first = await reader.read();
        if (first.done) { hlsLog("seg-empty", u, 502, 0, parseInt(r.headers.get("content-length"), 10)); return res.status(502).end("upstream kosong"); }
        let totalSent = 0;
        let second = null;
        if (first.value.length < 1024) {
            second = await reader.read();
            if (second.done) {
                const b0 = first.value[0];
                if (b0 === 0x7b || b0 === 0x3c) return res.status(502).end("upstream bukan video (<1KB)");
            }
        }
        if (!res.write(first.value)) await new Promise(ok => res.once("drain", ok));
        totalSent += first.value.length;
        if (second && !second.done) { if (!res.write(second.value)) await new Promise(ok => res.once("drain", ok)); totalSent += second.value.length; }
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!res.write(value)) { await new Promise(ok => res.once("drain", ok)); }
            totalSent += value.length;
        }
        res.end();
        hlsLog("seg", u, 200, totalSent, parseInt(r.headers.get("content-length"), 10));
    } catch (err) {
        hlsLog("seg-err", u, 502, 0, null, err);
        res.status(502).end("proxy error");
    }
});

// Front end statis

app.use((req, res, next) => {
    if (/\.(b64|map|env|json|ya?ml|toml|lock)$/i.test(req.path) && !req.path.startsWith("/api"))
        return res.status(404).json({ status: false, message: "Tidak ditemukan" });
    next();
});
app.use(express.static(__dirname + "/public", {
    dotfiles: "deny", index: "index.html",
    setHeaders(res, filePath) {
        if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
        else if (filePath.includes("/_astro/")) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        else res.setHeader("Cache-Control", "public, max-age=86400");
    }
}));

// API root
app.get("/api", (_, res) => {
    res.json({
        status: true,
        developers: Developers,
        message: "Welcome to LK21 Unofficial API"
    });
});

// Cache /stream (03 Des 2026): halaman detail memanggil /stream tiap buka
// judul; tanpa cache resolve ulang 15-22 dtk tiap kali. TTL 120 mnt sama
// seperti /play (token HLS byse/vidara berlaku ~3 jam, jadi aman).
// Hanya respons status:true yang di-cache; 404 tidak (judul bisa dapat
// sumber baru). Map khusus supaya slug /stream tidak mengusir halaman
// listing dari __listingCache.
const streamCache = new Map(); // slug -> { out, ts }
const STREAM_CACHE_TTL_MS = 120 * 60 * 1000;
const STREAM_CACHE_MAX = 1000;
function streamCacheGet(slug) {
    const e = streamCache.get(slug);
    if (!e) return null;
    if (Date.now() - e.ts > STREAM_CACHE_TTL_MS) { streamCache.delete(slug); return null; }
    return e.out;
}
function streamCacheSend(req, res, out) {
    if (out && out.status === true) {
        if (streamCache.size >= STREAM_CACHE_MAX) { const k = streamCache.keys().next().value; streamCache.delete(k); }
        streamCache.set(req.params.slug, { out, ts: Date.now() });
    }
    return res.json(out);
}

app.get("/movies/:slug/stream", async (req, res) => {
    if (!freshRateLimit(req, res)) return;
    try {
        if (isAdultSlug(req.params.slug)) {
            const stream = await adultStream(req.params.slug);
            return res.json({ status: true, developers: Developers, result: stream });
        }
        const scHit = streamCacheGet(req.params.slug);
        if (scHit) return res.json(scHit);
        const negStream = negGet("stream:" + req.params.slug, req.query.fresh);
        if (negStream) {
            return res.status(negStream.status).json({ status: false, developers: Developers, message: negStream.message, cached_negative: true });
        }
        let stream = null;
        let vidaraErr = null;
        try {
            stream = await streamMovies(req.params.slug);
        } catch (e) {
            vidaraErr = e.message;
        }
        if (!stream || !stream.stream || stream.stream.length === 0) {
            // Film lk21asia (tema muvipro): halaman film tidak punya iframe,
            // jadi streamMovies selalu kosong — coba resolver muvipro dulu.
            try {
                const mv = await movieMuvipro(req.params.slug);
                if (mv && mv.file) {
                    warmPlayCache(mv.file);
                    return streamCacheSend(req, res, { status: true, developers: Developers, result: {
                        slug: req.params.slug, provider: "muvipro",
                        title: cleanTitle(mv.title, req.params.slug), poster: mv.poster || null,
                        hls: hlsUrl(mv.file), direct: mv.file
                    }});
                }
            } catch (e) { /* lanjut ke gdframe */ }
            // FALLBACK gdframe/sharer (resolver alternatif, host cepat)
            try {
                const g = await gdframeResolve(req.params.slug);
                if (isGdframeBadFile(g.hlsFinal)) throw new Error("gdframe file salah isi (denylist)");
                warmPlayCache(g.hlsFinal); // daftarkan host segmen gdriveplayer (fix stall gdframe)
                // Judul asli dari sumber WP kalau ada; kalau tidak, bersihkan slug.
                let gdTitle = cleanTitle("", req.params.slug);
                let gdPoster = null;
                try { const wp = await wpTitleBySlug(req.params.slug); if (wp && wp.title) { gdTitle = wp.title; gdPoster = wp.image || null; } } catch (_) {}
                return streamCacheSend(req, res, { status: true, developers: Developers, result: {
                    slug: req.params.slug, provider: "gdframe",
                    title: gdTitle, poster: gdPoster,
                    hls: hlsUrl(g.hlsFinal), hls_final: g.hlsFinal
                }});
            } catch (e) {
                // Film tidak ada playernya — tapi judul ASLI dari sumber WP
                // (kalau ada) tetap dikembalikan supaya halaman detail
                // menampilkan judul bersih, bukan slug mentah.
                try {
                    const wp = await wpTitleBySlug(req.params.slug);
                    if (wp && wp.title) {
                        return streamCacheSend(req, res, { status: true, developers: Developers, result: {
                            slug: req.params.slug, provider: null, no_stream: true,
                            title: wp.title, poster: wp.image || null, image: wp.image || null,
                            quality: "N/A", rating: "N/A", duration: "N/A",
                            genres: [], country: "N/A", release: "N/A",
                            stars: [], directors: [], stream: []
                        }});
                    }
                } catch (_) {}
                console.error("[stream 404]", req.params.slug, vidaraErr || "", e && e.message);
                negPut("stream:" + req.params.slug, 404, "Movie not found");
                return res.status(404).json({ status: false, developers: Developers, message: "Movie not found" });
            }
        }
        // Byse: kalau ada embed bysesayeveum di daftar stream (layarkaca21.city),
        // resolve jadi HLS dan lampirkan (daftar stream tetap dipertahankan).
        try {
            const byseItem = (stream.stream || []).find((s) => s && s.href && (/(bysesayeveum\.com|n1mwq\.org)\/e\//.test(s.href) || /^https?:\/\/byselapuix\.com\/d\//.test(s.href)));
            if (byseItem) {
                const parent = (process.env.LK21_BASE_MOVIE_2 || process.env.LK21_BASE_MOVIE || "") + req.params.slug;
                const byseHref = byseItem.href.replace(/^https?:\/\/byselapuix\.com\/d\//, "https://byselapuix.com/e/");
                const byse = await byseResolve(byseHref, parent);
                if (byse && byse.hls) {
                    stream.hls = hlsUrl(byse.hls);
                    stream.hls_final = byse.hls;
                    stream.provider = "byse";
                }
            }
        } catch (e) { /* byse gagal — biarkan daftar stream apa adanya */ }
        return streamCacheSend(req, res, { status: true, developers: Developers, result: stream });
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

// Filter dewasa untuk listing umum (03 Des 2026, perintah Bos): pakai
// denylist yang sama dengan pemisahan genre (bygenre.js getAdultSlugs —
// slug halaman-1 ketujuh genre dewasa, cache 10 mnt di sana). Kalau
// denylist gagal/kosong, tetap saring via label genre.
async function dropAdult(items) {
    let adultSet = null;
    try {
        const [a, b] = await Promise.allSettled([getAdultSlugs(), getAdultSourceSlugs()]);
        adultSet = new Set([
            ...(a.status === "fulfilled" ? a.value : []),
            ...(b.status === "fulfilled" ? b.value : []),
        ]);
    } catch (e) { adultSet = null; }
    if (adultSet && adultSet.size) return (items || []).filter((m) => m && !isAdultSlug(m.slug) && !adultSet.has(m.slug) && !isAdultGenreLabel(m.genre));
    return (items || []).filter((m) => m && !isAdultSlug(m.slug) && !isAdultGenreLabel(m.genre));
}


/* Restore siang 30 Des 2026 (perintah Bos): agregator katalog malam
   dibuang (negara 17/46 ok median 29 dtk 500) — kembali perilaku
   siang: satu halaman sumber per request + cache route. Yang
   dipertahankan selektif: daftar negara kanonis 46 kemarin + alias
   slug taksonomi (korea->south-korea, united-kingdom->uk; menu
   sumber menyusut 34 dan dua slug itu isi 0), katalog publik domain
   Railway baru + token play, featured/updated/maraton 50, fallback
   series genre, varian play the-. */
const COUNTRY_ALIAS = { korea: "south-korea", "united-kingdom": "uk", inggris: "uk", amerika: "usa", "united-states": "usa" };
const COUNTRIES_CANON = [
    ["Amerika", "usa"], ["Australia", "australia"], ["Cina", "china"],
    ["India", "india"], ["Inggris", "uk"], ["Jepang", "japan"],
    ["Korea", "south-korea"], ["Thailand", "thailand"], ["Malaysia", "malaysia"],
    ["Filipina", "philippines"], ["Perancis", "france"], ["Jerman", "germany"],
    ["Itali", "italy"], ["Rusia", "russia"], ["Meksiko", "mexico"],
    ["Hongkong", "hong-kong"], ["Taiwan", "taiwan"], ["Kanada", "canada"],
    ["Afrika Selatan", "south-africa"], ["Argentina", "argentina"],
    ["Austria", "austria"], ["Bangladesh", "bangladesh"], ["Belanda", "netherlands"],
    ["Belgia", "belgium"], ["Brasil", "brazil"], ["Ceko", "czech-republic"],
    ["Denmark", "denmark"], ["Finlandia", "finland"], ["Iran", "iran"],
    ["Irlandia", "ireland"], ["Israel", "israel"], ["Kolombia", "colombia"],
    ["Mesir", "egypt"], ["Nigeria", "nigeria"], ["Norwegia", "norway"],
    ["Polandia", "poland"], ["Portugal", "portugal"], ["Selandia Baru", "new-zealand"],
    ["Singapura", "singapore"], ["Spanyol", "spain"], ["Swedia", "sweden"],
    ["Swiss", "switzerland"], ["Turki", "turkey"], ["Vietnam", "vietnam"],
    ["Yunani", "greece"], ["Rumania", "romania"],
].map(([name, href]) => ({ name, href }));

app.get("/search", async (req, res) => {
    if (!rateLimit(req, res, 60, 60000)) return;
    try {
        const query = typeof req.query.s === "string" ? req.query.s.trim() : "";
        const page = validPage(req, res);
        if (page === null) return;
        if (!query || query.length > 100) return res.status(400).json({ status: false, developers: Developers, message: "Missing search query (?s=)" });
        // Cache pencarian 5 mnt (03 Des: tiap cari scrape ulang 6-7 dtk,
        // call ke-2 pun tetap lambat karena tidak ada cache sama sekali).
        // Katalog berubah pelan (rilis baru harian) - TTL 5 mnt aman.
        const out = await catalogPage("search:" + String(query).toLowerCase().trim(), page, 3600000, (p) => async () => {
            const { results, total_pages } = await searchMovie(query, p);
            return { status: true, developers: Developers, current_page: p, total_pages, results: await dropAdult(results) };
        }, { staleMs: 3600000 });
        res.json(out);
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});


// Cache listing (29 Nov 2026): /movies/latest dkk fetch live dari 5 sumber WP
// (6-21 dtk) tiap request, jadi homepage memuat lama. Cache in-memory agar
// pengunjung berikutnya langsung dapat. Katalog tidak berubah tiap detik.
// TTL listing DIPERPANJANG 7 Des 2026 (Bos: homepage ~25 dtk spinner, cek live 02:43 WIB):
// latest 5->20 mnt, lainnya 10->30 mnt. Warmer tiap 4 mnt tapi re-warm dingin
// butuh 12-30 dtk/endpoint dan server jenuh saat dingin serentak — TTL 5/10 mnt
// menyisakan jendela cache dingin. Katalog berubah pelan (rilis harian), jadi
// listing 20-30 mnt masih segar; warmer kini punya margin 5-7x.
const __listingCache = new Map();
const __listingCacheMax = 500; // 03 Des: 200 terlalu kecil (genre x halaman x latest x search) - clear-all bikin semua listing dingin berkala
function __cacheGet(key, ttlMs) {
    const e = __listingCache.get(key);
    if (!e) return null;
    if (Date.now() - e.ts > ttlMs) { __listingCache.delete(key); return null; }
    return e.val;
}
function __cacheSet(key, val) {
    // LRU: buang entri TERLAMA saja, jangan clear-all (03 Des: clear-all saat
    // >200 entri bikin semua halaman listing dingin serentak 5-19 dtk).
    if (__listingCache.size >= __listingCacheMax && !__listingCache.has(key)) { const k = __listingCache.keys().next().value; __listingCache.delete(k); }
    // delete+set supaya urutan Map = urutan pemakaian terakhir (LRU nyata).
    __listingCache.delete(key);
    __listingCache.set(key, { ts: Date.now(), val });
}

/* SWR listing (30 Des 2026 malam): pola play-cache diterapkan ke
   katalog. Dulu TTL lewat = entri dihapus keras, pengunjung pertama
   menanggung scrape dingin 18-28 dtk dan request bersamaan scrape dobel
   (belum ada single-flight listing). Sekarang: segar -> sajikan; lewat TTL
   tapi masih dalam jendela stale -> sajikan stale INSTAN + refresh
   background (maks 2 bersamaan, gagal refresh stale tetap dipakai);
   dingin total -> satu scrape bersama (single-flight) untuk semua
   penunggu. Loader gagal saat ada stale lama -> stale disajikan, bukan
   500. Isi/route/pagination tidak berubah, hanya cara cache bekerja. */
const __listingInflight = new Map();
let __listingRefreshActive = 0;
const __LISTING_STALE_MS = 6 * 3600 * 1000; // stale maks 6 jam sesudah TTL
function __listingLoad(key, loader, cacheEmpty) {
    if (__listingInflight.has(key)) return __listingInflight.get(key);
    const job = (async () => {
        const out = await loader();
        if (cacheEmpty || (out && Array.isArray(out.results) && out.results.length)) __cacheSet(key, out);
        return out;
    })();
    __listingInflight.set(key, job);
    job.then(() => __listingInflight.delete(key), () => __listingInflight.delete(key));
    return job;
}
async function cachedListing(key, ttlMs, loader, opts) {
    const staleMs = (opts && opts.staleMs) || __LISTING_STALE_MS;
    const cacheEmpty = !!(opts && opts.cacheEmpty);
    const e = __listingCache.get(key);
    if (e) {
        const age = Date.now() - e.ts;
        if (age <= ttlMs) {
            // sentuh LRU tanpa mengubah ts kesegaran
            __listingCache.delete(key); __listingCache.set(key, e);
            return e.val;
        }
        if (age <= ttlMs + staleMs) {
            if (!__listingInflight.has(key) && __listingRefreshActive < 2) {
                __listingRefreshActive++;
                __listingLoad(key, loader, cacheEmpty)
                    .catch(() => { /* gagal refresh: stale tetap dipakai */ })
                    .finally(() => { __listingRefreshActive--; });
            }
            return e.val;
        }
    }
    try {
        return await __listingLoad(key, loader, cacheEmpty);
    } catch (err) {
        if (e) return e.val; // scrape gagal total: stale lama > 500
        throw err;
    }
}

/* Pagination ujung konkret semua katalog (30 Des 2026 malam, Bos:
   Film Terbaru halaman 1913 HTTP 400; katalog lain cek, halaman error
   hapus tombolnya dari pagination). Semua listing berpaginasi lewat
   catalogPage: halaman lewat ujung / kosong / scrape gagal sesudah
   retry sekali -> 200 kosong total konkret (bukan 400/500), batas
   ujung terbukti diingat 6 jam sehingga total_pages halaman 1 ikut
   turun dan tombol halaman error hilang dari pager UI. Halaman >100
   belajar total dari halaman 1 dulu (biasanya cache) supaya halaman
   sampah tidak di-scrape; halaman 1 error tetap error apa adanya
   (gangguan nyata, bukan ujung). Gagal scrape + halaman 1 ikut gagal
   = outage: balas kosong tanpa mengingat cap, tombol kembali sendiri
   sesudah sumber pulih. */
const __catalogCap = new Map(); // baseKey -> {cap, ts}
const __CATALOG_CAP_MS = 6 * 3600 * 1000;
function __capGet(k) {
    const e = __catalogCap.get(k);
    if (!e) return 0;
    if (Date.now() - e.ts > __CATALOG_CAP_MS) { __catalogCap.delete(k); return 0; }
    return e.cap;
}
function __capSet(k, cap) {
    if (!(cap >= 1)) return;
    const old = __capGet(k);
    __catalogCap.set(k, { cap: old ? Math.min(old, cap) : cap, ts: Date.now() });
}
async function catalogPage(baseKey, page, ttlMs, makeLoader, opts) {
    const emptyOut = (total) => ({ status: true, developers: Developers,
        current_page: page, total_pages: Math.max(1, total), results: [] });
    const cap0 = __capGet(baseKey);
    if (cap0 && page > cap0) return emptyOut(cap0);
    if (page > 100) {
        try {
            const first = await cachedListing(baseKey + ":1", ttlMs, makeLoader(1), opts);
            const ft = (first && first.total_pages) || 0;
            const capF = __capGet(baseKey);
            const known = capF ? Math.min(ft || capF, capF) : ft;
            if (known && page > known) { __capSet(baseKey, known); return emptyOut(known); }
        } catch (e) { /* halaman 1 gagal belajar: lanjut scrape halaman ini */ }
    }
    let out = null, err = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        try { out = await cachedListing(baseKey + ":" + page, ttlMs, makeLoader(page), opts); err = null; break; }
        catch (e) { err = e; if (page === 1) throw e; }
    }
    const results = (out && out.results) || [];
    if (!err && results.length) {
        const cap = __capGet(baseKey);
        let total = Math.max(out.total_pages || 0, page);
        if (cap) total = Math.min(total, Math.max(cap, page));
        return total === out.total_pages ? out : { ...out, total_pages: total };
    }
    if (page === 1) return emptyOut(1); // katalog kosong: pager hilang
    if (!err) {
        // Kosong terbukti (sumber hidup): ujung = min(page-1, total klaim
        // sumber bila lebih kecil). Tombol halaman ini hilang sesudahnya.
        const claimed = (out && out.total_pages) || 0;
        const cap = claimed && claimed < page ? claimed : page - 1;
        __capSet(baseKey, cap);
        return emptyOut(__capGet(baseKey) || cap);
    }
    // Scrape gagal 2x: pelajari total halaman 1; hanya ingat cap bila
    // halaman 1 hidup (bukti ujung, bukan outage).
    try {
        const first = await cachedListing(baseKey + ":1", ttlMs, makeLoader(1), opts);
        const ft = (first && first.total_pages) || 0;
        const cap = ft ? Math.min(page - 1, ft) : page - 1;
        __capSet(baseKey, cap);
        return emptyOut(__capGet(baseKey) || cap);
    } catch (e) {
        return emptyOut(page - 1);
    }
}

// Paling fresh dulu (31 Des 2026, perintah Bos): Film Terbaru, Series
// Update, Series Unggulan ambil yang paling fresh dari sumber. Urutan
// sumber "latest" = baru ditambahkan, jadi film lama yang baru masuk
// katalog bisa nongol di atas. Urut tahun rilis terbaru dulu, urutan
// sumber asli jadi penentu seri (stabil); Unggulan seri tahun sama
// diurut rating. Isi/pagination tidak berubah, hanya urutan.
function freshFirst(items, ratingTie) {
    return (items || []).map((m, i) => [m, i]).sort((a, b) => {
        const ya = parseInt(a[0] && a[0].year, 10) || 0;
        const yb = parseInt(b[0] && b[0].year, 10) || 0;
        if (yb !== ya) return yb - ya;
        if (ratingTie) {
            const ra = parseFloat(a[0] && a[0].rating) || 0;
            const rb = parseFloat(b[0] && b[0].rating) || 0;
            if (rb !== ra) return rb - ra;
        }
        return a[1] - b[1];
    }).map((x) => x[0]);
}

async function loadLatest(page) {
    return catalogPage("latest-fresh", page, 1800000, (p) => async () => {
        const { total_pages, movies } = await latestMovies(p);
        return { status: true, developers: Developers, current_page: p, total_pages, results: freshFirst(await dropAdult(movies)) };
    });
}
app.get("/movies/latest", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        res.json(await loadLatest(page));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

/* Film Populer (1 Jan 2027, perintah Bos): /movies/populer dari
   tv.lk21online.de/populer / mirror resmi lk21official, urutan
   populer sumber dipertahankan (tanpa freshFirst), dewasa disaring
   dropAdult seperti listing umum lain. */
async function loadPopuler(page) {
    return catalogPage("movies-populer", page, 1800000, (p) => async () => {
        const { total_pages, movies } = await populerMovies(p);
        return { status: true, developers: Developers, current_page: p, total_pages, results: await dropAdult(movies) };
    });
}
app.get("/movies/populer", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        res.json(await loadPopuler(page));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/movies/genres", async (_, res) => {
    try {
        // TTL 6-12 jam (8 Des): daftar genre nyaris tak pernah berubah.
        res.json(await cachedListing("genres", 9 * 3600 * 1000, async () =>
            ({ status: true, developers: Developers, results: await getGenresMovies() })));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/movies/years", async (_, res) => {
    try {
        res.json(await cachedListing("years", 9 * 3600 * 1000, async () =>
            ({ status: true, developers: Developers, results: await getYearsMovies() })));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/movies/countries", async (_, res) => {
    try {
        res.json(await cachedListing("countries", 9 * 3600 * 1000, async () =>
            ({ status: true, developers: Developers, results: COUNTRIES_CANON })));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

/* Dewasa 18+ terpisah (19 Des 2026): satu-satunya pintu katalog semi.
   UI hanya menautkan ini dari halaman Genre -> Dewasa 18+. */
app.get("/movies/adult/:category", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        const out = await catalogPage("movies-adult:" + req.params.category, page, 1800000, (p) => async () => {
            const { total_pages, movies } = await getAdultByCategory(req.params.category, p);
            return { status: true, developers: Developers, current_page: p, total_pages, results: movies };
        }, { staleMs: 2 * 3600 * 1000 });
        const movies = out.results || [];
        res.json(out);
        /* Warm 4 judul teratas halaman 1 di background (berurutan): resolve
           + playlist + seg0 siap sebelum kartu diklik. Cache resolve 120
           dtk, jadi hanya membantu klik dalam jendela itu. */
        if (page === 1) {
            (async () => {
                for (const m of movies.slice(0, 4)) {
                    try { await adultPlayCached(m.slug, false); } catch (e) {}
                    await new Promise(r => setTimeout(r, 500));
                }
            })();
        }
    } catch (err) {
        res.status(err.status || 500).json({ status: false, developers: Developers, message: err.status === 404 ? "Kategori tidak dikenal" : "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/movies/genre/:genre", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        res.json(await catalogPage("movies-genre:" + req.params.genre, page, 3600000, (p) => async () => {
            const { total_pages, movies } = await getMovieByGenre(req.params.genre, p);
            return { status: true, developers: Developers, current_page: p, total_pages, results: await dropAdult(movies) };
        }));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/movies/year/:year", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        res.json(await catalogPage("movies-year:" + req.params.year, page, 3600000, (p) => async () => {
            const { total_pages, movies } = await getMovieByYears(req.params.year, p);
            return { status: true, developers: Developers, current_page: p, total_pages, results: await dropAdult(movies) };
        }));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/movies/country/:country", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        const country = COUNTRY_ALIAS[String(req.params.country).toLowerCase()] || req.params.country;
        res.json(await catalogPage("movies-country:" + country, page, 3600000, (p) => async () => {
            const { total_pages, movies } = await getMovieByCountry(country, p);
            return { status: true, developers: Developers, current_page: p, total_pages, results: await dropAdult(movies) };
        }));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

/* Sumber baru 13 Des 2026 (perintah Bos): tv13 (maraton drakor) +
   tv1.nontondrama.vip (asian) — listing gabungan, detail, dan play episode.
   Detail episode memakai rantai videonode/playcdn existing. */
app.get("/series/maraton-drakor", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        return res.json(await loadMaraton(page));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});
async function loadMaraton(page) {
    return catalogPage("nd-maraton50", page, 1800000, (p) => () => loadMaratonRaw(p));
}
async function loadMaratonRaw(page) {
    return (async () => {
        const [r1, r2] = await Promise.allSettled([
            getNontondramaListing((page - 1) * 2 + 1),
            getNontondramaListing((page - 1) * 2 + 2),
        ]);
        const seenM = new Set(); const mergedM = []; let srcTotalM = 0;
        for (const r of [r1, r2]) {
            if (r.status !== "fulfilled") continue;
            srcTotalM = Math.max(srcTotalM, r.value.total_pages || 0);
            for (const m of r.value.series || []) {
                if (m && m.slug && !seenM.has(m.slug)) { seenM.add(m.slug); mergedM.push(m); }
            }
        }
        // Total konkret: ingat total terbesar yang pernah terbukti; halaman
        // lewat ujung balas 200 kosong (bukan 500) dengan total itu.
        if (srcTotalM) global.__maratonTotalPages = Math.max(global.__maratonTotalPages || 0, Math.ceil(srcTotalM / 2));
        if (!mergedM.length) {
            if (page === 1 && r1.status === "rejected") throw r1.reason;
            return { status: true, developers: Developers, current_page: page,
                total_pages: global.__maratonTotalPages || Math.max(1, page - 1), results: [] };
        }
        return { status: true, developers: Developers, current_page: page,
            total_pages: global.__maratonTotalPages || Math.ceil(srcTotalM / 2),
            results: (await dropAdult(mergedM)).slice(0, 50) };
    })();
}

// Detail sumber baru: slug tv13 302-redirect ke nontondrama, jadi detail
// langsung diambil di tv1.nontondrama.vip (getNontondramaDetail).
app.get("/series/nontondrama/:slug/", async (req, res) => {
    if (!freshRateLimit(req, res)) return;
    try {
        const slug = req.params.slug;
        if (!global.__zonaNdCache) global.__zonaNdCache = new Map();
        const cached = global.__zonaNdCache.get(slug);
        if (cached && Date.now() - cached.ts < 30 * 60 * 1000 && !req.query.fresh) {
            return res.json({ status: true, developers: Developers, result: cached.data, cached: true });
        }
        const detail = await getNontondramaDetail(slug);
        global.__zonaNdCache.set(slug, { ts: Date.now(), data: detail });
        res.json({ status: true, developers: Developers, result: detail });
    } catch (err) {
        res.status(404).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

// Player episode sumber baru: iframe videonode di halaman episode
// tv1.nontondrama.vip -> api.php -> playcdn verify (rantai existing).
app.get("/series/nontondrama/:slug/stream", async (req, res) => {
    try {
        const slug = req.params.slug;
        const mm = /-season-(\d+)-episode-(\d+)(?:-(\d{4}))?$/i.exec(slug);
        if (!mm) return res.status(400).json({ status: false, developers: Developers, message: "Slug harus slug episode (…-season-N-episode-M-YYYY)" });
        const ep = await nontondramaEpisodeHls(slug);
        warmPlayCache(ep.file);
        res.json({ status: true, developers: Developers, result: {
            slug, season: parseInt(mm[1], 10), episode: parseInt(mm[2], 10),
            title: ep.title || slug, poster: ep.poster || null,
            hls: hlsUrl(ep.file), direct: ep.file, kind: streamKind(ep.file),
            source: "nontondrama"
        }});
    } catch (err) {
        res.status(404).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/series/genres", async (_, res) => {
    try {
        return res.json(await cachedListing("series-genres", 9 * 3600 * 1000, async () =>
            ({ status: true, developers: Developers, results: await getGenresSeries() })));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/series/genre/:genre", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        return res.json(await catalogPage("series-genre:" + req.params.genre, page, 3600000, (p) => async () => {
        const r = await getSeriesByGenre(req.params.genre, p);
        let items = await dropAdult(r.series);
        let total_pages = r.total_pages;
        if (!items.length) {
            // Sumber series /genre/<slug> 0 untuk 27/29 genre: ambil
            // series dari taksonomi genre film yang sama (is_series).
            const g = await getMovieByGenre(req.params.genre, p);
            items = await dropAdult((g.movies || []).filter((m) => m && m.is_series));
            total_pages = g.total_pages;
        }
        return { status: true, developers: Developers, current_page: p, total_pages, results: items };
        }, { cacheEmpty: true }));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/series/countries", async (_, res) => {
    try {
        return res.json(await cachedListing("series-countries", 9 * 3600 * 1000, async () =>
            ({ status: true, developers: Developers, results: await getCountriesSeries() })));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/series/country/:country", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        const scountry = COUNTRY_ALIAS[String(req.params.country).toLowerCase()] || req.params.country;
        res.json(await catalogPage("series-country:" + scountry, page, 3600000, (p) => async () => {
            const { total_pages, series } = await getSeriesByCountry(scountry, p);
            return { status: true, developers: Developers, current_page: p, total_pages, results: await dropAdult(series) };
        }, { cacheEmpty: true }));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/series/years", async (_, res) => {
    try {
        return res.json(await cachedListing("series-years", 9 * 3600 * 1000, async () =>
            ({ status: true, developers: Developers, results: await getYearsSeries() })));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

app.get("/series/year/:year", async (req, res) => {
    try {
        const page = validPage(req, res);
        if (page === null) return;
        res.json(await catalogPage("series-year:" + req.params.year, page, 3600000, (p) => async () => {
            const { total_pages, series } = await getSeriesByYears(req.params.year, p);
            return { status: true, developers: Developers, current_page: p, total_pages, results: await dropAdult(series) };
        }, { cacheEmpty: true }));
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

// featured/updated/latest isinya sama (latestSeries): satu cache bersama
// + dedupe request bersamaan, supaya dua section beranda tidak scrape
// halaman yang sama dua kali saat dingin (terukur ~3 dtk/halaman dingin).
async function seriesLatestCached(page) {
    return cachedListing("series-latest:" + page, 1800000, async () => {
        const { total_pages, series } = await latestSeries(page);
        return { status: true, developers: Developers, current_page: page, total_pages, results: await dropAdult(series) };
    }, { cacheEmpty: true });
}
async function seriesPool50(page, sortRating) {
    return catalogPage(sortRating ? "series-featured50-fresh" : "series-updated50-fresh",
        page, 1800000, (p) => () => seriesPool50Load(p, sortRating));
}
async function seriesLatestPage(page) {
    return catalogPage("series-latest-fresh", page, 1800000, (p) => async () => {
        const { total_pages, series } = await latestSeries(p);
        return { status: true, developers: Developers, current_page: p, total_pages, results: freshFirst(await dropAdult(series)) };
    }, { cacheEmpty: true });
}
async function seriesPool50Load(page, sortRating) {
    const srcPages = [];
    for (let i = 0; i < 10; i++) srcPages.push((page - 1) * 10 + 1 + i);
    const settled = await Promise.allSettled(srcPages.map((sp) => seriesLatestCached(sp)));
    const seen = new Set(); const items = []; let srcTotal = 0;
    for (const r of settled) {
        if (r.status !== "fulfilled" || !r.value) continue;
        srcTotal = Math.max(srcTotal, r.value.total_pages || 0);
        for (const m of r.value.results || []) {
            if (m && m.slug && !seen.has(m.slug)) { seen.add(m.slug); items.push(m); }
        }
    }
    // Total konkret: total_pages sumber berubah tergantung halaman yang
    // ditanya (hal.1 bilang 51, hal.60 bilang 91) sehingga pager UI
    // membengkak di tengah. Halaman 1 probe satu halaman sumber jauh
    // untuk tahu total sebenarnya; total terbesar diingat sesudahnya.
    if (page === 1 && srcTotal > 10) {
        try {
            const probe = await seriesLatestCached(srcTotal + 9);
            if (probe && (probe.results || []).length) srcTotal = Math.max(srcTotal, probe.total_pages || 0);
        } catch (e) { /* probe gagal: pakai total yang ada */ }
    }
    if (srcTotal) global.__seriesPoolSrcTotal = Math.max(global.__seriesPoolSrcTotal || 0, srcTotal);
    const totalPages = global.__seriesPoolSrcTotal
        ? Math.max(1, Math.ceil(global.__seriesPoolSrcTotal / 10)) : page;
    const ordered = freshFirst(items, sortRating);
    return { status: true, developers: Developers, current_page: page,
        total_pages: totalPages,
        results: ordered.slice(0, 50) };
}
for (const route of ["/series/latest", "/series/featured", "/series/updated"]) {
    app.get(route, async (req, res) => {
        try {
            const page = validPage(req, res);
            if (page === null) return;
            if (route === "/series/latest") return res.json(await seriesLatestPage(page));
            res.json(await seriesPool50(page, route === "/series/featured"));
        } catch (err) {
            res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
        }
    });
}

app.get("/series/:slug/stream", async (req, res) => {
    try {
        const slug = req.params.slug;
        const polaEp = /-season-(\d+)-episode-(\d+)(?:-(\d{4}))?$/i;
        const m = polaEp.exec(slug);
        if (m) {
            // slug EPISODE → resolve HLS langsung (pola sama dgn /movies/:slug/play)
            // Jalur baru: sharer.link 540.php (slug episode)
            try {
                const sh = await sharerHls(slug);
                if (sh && sh.file) {
                    warmPlayCache(sh.file); // head start: panaskan segmen sebelum player minta
                    return res.json({ status: true, developers: Developers, result: {
                        slug: slug, season: parseInt(m[1], 10), episode: parseInt(m[2], 10),
                        title: slug, poster: sh.poster || null,
                        hls: hlsUrl(sh.file), direct: sh.file, kind: streamKind(sh.file)
                    }});
                }
            } catch (e) { /* lanjut ke jalur lama */ }
            // Episode series (lk21asia): player muvipro AJAX -> vidara.to -> m3u8
            try {
                const ep = await episodeHls(slug);
                if (ep && ep.file) {
                    warmPlayCache(ep.file); // head start: panaskan segmen sebelum player minta
                    return res.json({ status: true, developers: Developers, result: {
                        slug: slug, season: parseInt(m[1], 10), episode: parseInt(m[2], 10),
                        title: ep.title || slug, poster: ep.poster || null,
                        hls: hlsUrl(ep.file), direct: ep.file, kind: streamKind(ep.file)
                    }});
                }
            } catch (e) { /* lanjut ke jalur lama */ }
            let iframe = null;
            // (A2) Halaman episode ada di /eps/<slug>/, bukan di root — URL lama
            // selalu 404 sehingga fallback videonode tidak pernah tercapai.
            // Bungkus try/catch supaya gagal fetch = 404 bersih, bukan 500.
            try {
                const page = await ambil(`${process.env.LK21_BASE_SERIES}eps/${slug}/`);
                const $p = cheerio.load(page.data);
                iframe = $p("iframe#main-player").attr("src") || null;
            } catch (e) { iframe = null; }
            if (!iframe) return res.status(404).json({ status: false, developers: Developers, message: "Player episode tidak ditemukan", result: { slug, hls: null } });
            const mm = /\/iframe3\/([a-z0-9]+)\/([A-Za-z0-9_-]+)/.exec(iframe);
            if (!mm) return res.status(404).json({ status: false, developers: Developers, message: "ID player tidak terbaca" });
            const [, host, id] = mm;
            const embedRes = await fetch("https://videonode.de/api.php", {
                signal: AbortSignal.timeout(8000),
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded", "Referer": iframe, "User-Agent": "Mozilla/5.0" },
                body: `host=${host}&id=${id}`
            });
            const embedJson = await embedRes.json();
            const embed = embedJson.embedUrl;
            if (!embed) return res.status(502).json({ status: false, developers: Developers, message: "embedUrl kosong" });
            const slug2 = new URL(embed).pathname.split("/").filter(Boolean).pop();
            const ver = await fetch("https://playcdn.de/verify/" + encodeURIComponent(slug2), { signal: AbortSignal.timeout(8000), headers: { "Referer": embed, "User-Agent": "Mozilla/5.0" } });
            const verJson = await ver.json();
            if (!verJson.fileUrl) return res.status(502).json({ status: false, developers: Developers, message: "fileUrl kosong" });
            warmPlayCache(verJson.fileUrl); // head start: panaskan segmen sebelum player minta
            return res.json({ status: true, developers: Developers, result: {
                slug, season: parseInt(m[1],10), episode: parseInt(m[2],10),
                title: verJson.title, poster: verJson.poster,
                hls: hlsUrl(verJson.fileUrl), direct: verJson.fileUrl
            }});
        }
        // slug SERIES utama → info + daftar episode per season
        const detail = await getEpisode(slug);
        const episodes = [];
        for (const eps of Object.values(detail.episodes_by_season || {})) {
            for (const e of eps) episodes.push(e);
        }
        return res.json({ status: true, developers: Developers, result: {
            slug, title: detail.title, image: detail.image,
            season_count: detail.season_count,
            episodes,
            play_pattern: "/series/<slug-episode>/stream  →  result.hls"
        }});
    } catch (err) {
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

/* Negative cache 15 mnt (patch Muse 7 Des, review Hermes LOLOS): vonis
   404/500 di jalur detail series & stream film dibayar sekali lalu instan
   15 mnt — pola sama dengan playNegTimeoutCache di /play (20 mnt).
   ?fresh=1 melewati neg cache untuk cek manual. Cap 2000 entri (FIFO). */
function negPut(key, status, message) {
    // Patch 14 Des (usulan Muse): error >=500 (timeout transient) tidak masuk
    // neg cache — bukan bukti mati permanen, jangan biarkan klik ulang 15 mnt.
    if (status >= 500) return;
    if (!global.__zonaSeriesNeg) global.__zonaSeriesNeg = new Map();
    if (global.__zonaSeriesNeg.size > 2000) global.__zonaSeriesNeg.delete(global.__zonaSeriesNeg.keys().next().value);
    global.__zonaSeriesNeg.set(key, { ts: Date.now(), status, message });
}
function negGet(key, fresh) {
    if (!global.__zonaSeriesNeg || fresh) return null;
    const neg = global.__zonaSeriesNeg.get(key);
    if (!neg) return null;
    if (Date.now() - neg.ts > 15 * 60 * 1000) { global.__zonaSeriesNeg.delete(key); return null; }
    return neg;
}

app.get("/series/:slug/", async (req, res) => {
    if (!freshRateLimit(req, res)) return;
    try {
        /* Cache TTL 30 menit per slug — jangan fetch ulang ke sumber
           setiap kali judul yang sama dibuka (jangan agresif ke sumber).
           ?fresh=1 melewati POSITIVE cache juga (8 Des: sebelumnya fresh
           hanya melewati neg cache, jadi ?fresh=1 setelah judul sukses
           tetap balik data cache — berguna untuk trace jalur detail). */
        if (!global.__zonaSeriesCache) global.__zonaSeriesCache = new Map();
        if (!req.query.fresh) {
            const cached = global.__zonaSeriesCache.get(req.params.slug);
            if (cached && Date.now() - cached.ts < 30 * 60 * 1000) {
                return res.json({ status: true, developers: Developers, result: cached.data, cached: true });
            }
        }
        const neg = negGet(req.params.slug, req.query.fresh);
        if (neg) {
            return res.status(neg.status).json({ status: false, developers: Developers, message: neg.message, cached_negative: true });
        }
        /* Patch Muse 14 Des (ditulis ulang di basis repo oleh Hermes, deskripsi
           pesan bridge 52fb476d): slug dari listing tv13/nontondrama (mis.
           100-days-lies-2026) tidak ada di mirror generik -> dulu 500 dan UI
           bilang belum ada player, padahal episodenya lengkap di nontondrama.
           Balapan paralel: yang pertama selesai DAN bawa episodes > 0 menang;
           detail generik tanpa episode disimpan sebagai cadangan, dipakai hanya
           kalau nontondrama kosong/gagal; dua-duanya gagal -> reject error
           terakhir supaya jalur 404/negPut di bawah tetap sama. */
        let detail;
        try {
            const ntSlug = req.params.slug === "100-days-of-deception-2026" ? "100-days-lies-2026" : req.params.slug;
            const genericP = getEpisode(req.params.slug);
            const ntdP = getNontondramaDetail(ntSlug);
            const hasEps = (d) => d && Object.values(d.episodes_by_season || {}).some((l) => l && l.length);
            // Yang pertama selesai DENGAN episode menang; generik tanpa episode
            // diam dulu (bukan menang race), ntd kosong dianggap gagal.
            detail = await Promise.race([
                genericP.then((d) => hasEps(d) ? d : new Promise(() => {})),
                ntdP.then((d) => hasEps(d) ? d : Promise.reject(new Error("ntd_empty"))),
            ]).catch(async () => {
                // Keduanya selesai tanpa episode pemenang: pakai cadangan
                // generik kalau ada; kalau dua-duanya gagal/kosong total ->
                // reject supaya jalur 404/negPut di bawah tetap sama.
                const [g, n] = await Promise.allSettled([genericP, ntdP]);
                // Fix review Muse/Keira 14 Des (pesan eb52ecf7/ecadfb00): kalau
                // generik REJECT cepat sementara ntd sukses lambat dengan
                // episode, race reject duluan dan allSettled jangan buang
                // detail ntd yang sukses - cek ntd ber-episode DULU, baru
                // cadangan generik.
                if (n.status === "fulfilled" && hasEps(n.value)) return n.value;
                if (g.status === "fulfilled" && g.value) return g.value;
                throw (n.status === "rejected" && n.reason) || (g.status === "rejected" && g.reason) || new Error("Series not found");
            });
        } catch (err) {
            detail = null;
        }
        if (!detail) {
            negPut(req.params.slug, 404, "Series not found");
            return res.status(404).json({ status: false, developers: Developers, message: "Series not found" });
        }
        global.__zonaSeriesCache.set(req.params.slug, { ts: Date.now(), data: detail });
        res.json({ status: true, developers: Developers, result: detail });
    } catch (err) {
        negPut(req.params.slug, 500, "Terjadi kesalahan di server, coba lagi nanti");
        res.status(500).json({ status: false, developers: Developers, message: "Terjadi kesalahan di server, coba lagi nanti" });
    }
});

// 404 + error handler generik: jangan bocorkan stack/path internal
// (default Express menampilkan stack bila NODE_ENV bukan production).
app.use((req, res) => res.status(404).json({ status: false, message: "Tidak ditemukan" }));
app.use((err, req, res, next) => {
    console.error("[error]", req.method, req.path, err && err.message);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ status: false, message: "Terjadi kesalahan di server, coba lagi nanti" });
});

// Prewarm prioritas (mode API saja, 30 Des 2026 malam): endpoint beranda
// halaman 1 + daftar statis tiap 12 mnt (sebelum TTL 30 mnt habis),
// 1 worker berurutan dengan jeda, lewat loader cache yang sama (dulu
// latestMovies langsung TIDAK mengisi cache route). SWR membuat prewarm
// ini jaring pengaman sesudah redeploy, bukan satu-satunya pertahanan.
// Negara/genre/tahun per item TIDAK dipanaskan massal (verifikasi detail
// per film berat, prewarm 46 negara terbukti bikin 500/timeout).
if (!UI_PROXY_ONLY) {
    let prewarming = false;
    const runPrewarm = async () => {
        if (prewarming) return; prewarming = true;
        try {
            for (const job of [
                () => loadLatest(1),
                () => loadPopuler(1),
                () => seriesPool50(1, true),
                () => seriesPool50(1, false),
                () => loadMaraton(1),
                () => cachedListing("genres", 9 * 3600 * 1000, async () =>
                    ({ status: true, developers: Developers, results: await getGenresMovies() })),
                () => cachedListing("years", 9 * 3600 * 1000, async () =>
                    ({ status: true, developers: Developers, results: await getYearsMovies() })),
                () => cachedListing("countries", 9 * 3600 * 1000, async () =>
                    ({ status: true, developers: Developers, results: COUNTRIES_CANON })),
                // Probe halaman ujung Film Terbaru: hangatkan + pelajari
                // cap ujung nyata sebelum tombolnya diklik pengunjung.
                async () => {
                    const first = await loadLatest(1);
                    if (first && first.total_pages > 1) await loadLatest(first.total_pages);
                },
                // Panaskan play 12 judul teratas Film Terbaru (31 Des 2026,
                // Bos: lambat muter film): resolve dingin dibayar di
                // background, klik Putar pengunjung kena play-cache 120 mnt.
                // Berurutan + jeda, hanya yang belum hangat, gagal diam.
                async () => {
                    const first = await loadLatest(1);
                    const slugs = ((first && first.results) || []).slice(0, 12)
                        .map((m) => m && m.slug).filter(Boolean);
                    for (const slug of slugs) {
                        if (playCacheGet(slug) || playInflight.has(slug)) continue;
                        try {
                            const out = await resolveMoviePlay(slug, { deadlineAt: Date.now() + PLAY_DEADLINE_MS });
                            if (out && out.code === 200) playCacheSet(slug, out);
                        } catch (e) {}
                        await new Promise((r) => setTimeout(r, 1000));
                    }
                },
            ]) {
                try { await job(); } catch (e) {}
                await new Promise((r) => setTimeout(r, 1000));
            }
        } finally { prewarming = false; }
    };
    setTimeout(runPrewarm, 5000).unref();
    setInterval(runPrewarm, 12 * 60 * 1000).unref();
}

// Start server
app._test = { isPrivateHost, fetchChecked, clientIp };
module.exports = app;
