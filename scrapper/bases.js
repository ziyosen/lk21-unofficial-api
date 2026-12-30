/* Multi-source film (28 Nov 2026): base 1 lk21asia.com (utama) + base 2
   layarkaca21.city (cadangan). Kedua situs tema WP Muvipro/GMR yang sama,
   parser listing (parseListing) kompatibel tanpa perubahan. */
require("dotenv").config();
const cheerio = require("cheerio");
const { ambil } = require("./fetcher");
const { parseListing } = require("./listing");

function movieBases() {
    // Semua base film (28 Nov 2026): 1 lk21asia + 2 layarkaca21.city + 3 lk21official
    // + 4 idlix + 5 zonafilm. /play butuh semuanya (zonafilm = byselapuix).
    // tv14.lk21official.cc (23 Des 2026, perintah Bos): sumber lk21official
    // terbaru, pola filter /populer/type/movie/country/<slug>. Default
    // langsung aktif; LK21_BASE_TV14 bisa override (mis. domain pindah).
    const tv14 = process.env.LK21_BASE_TV14 || "https://tv14.lk21official.cc/";
    const bases = [process.env.LK21_BASE_MOVIE, process.env.LK21_BASE_MOVIE_2, process.env.LK21_BASE_MOVIE_3, process.env.LK21_BASE_MOVIE_4, process.env.LK21_BASE_MOVIE_5, process.env.LK21_BASE_MOVIE_6, process.env.LK21_BASE_MOVIE_7, tv14].filter(Boolean);
    return [...new Set(bases.map((b) => (b.endsWith("/") ? b : b + "/")))];
}

function isPrimaryBase(base) {
    const p = (process.env.LK21_BASE_MOVIE || "").replace(/\/+$/, "");
    return base.replace(/\/+$/, "") === p;
}

/* Listing dari semua base film secara paralel, gabung + dedup berdasarkan slug.
   urlForBase: (base) => URL listing untuk base itu. total_pages = nilai terbesar.
   Satu base yang gagal/404 tidak menggagalkan hasil dari base lain. */
async function fetchListings(urlForBase) {
    const bases = movieBases();
    const settled = await Promise.allSettled(bases.map(async (base) => {
        const resp = await ambil(urlForBase(base));
        const $ = cheerio.load(resp.data);
        return parseListing($);
    }));
    const bySlug = new Map();
    const movies = [];
    let total_pages = 0;
    for (const s of settled) {
        if (s.status !== "fulfilled" || !s.value) continue;
        // Page lewat batas layanan upstream (tv12/tv13 >50) membalas dump
        // homepage 232-244 kartu, bukan halaman listing — buang sumber itu
        // (listing sah per base 24 kartu; ambang 100 jauh di atasnya).
        if ((s.value.movies || []).length > 100) continue;
        const tp = s.value.total_pages || 0;
        if (tp > total_pages) total_pages = tp;
        for (const m of (s.value.movies || [])) {
            const key = (m && m.slug) || "";
            if (!key || key === "N/A") continue;
            const prev = bySlug.get(key);
            if (!prev) { bySlug.set(key, m); movies.push(m); continue; }
            /* Judul sama dari base lain (tv13 vs nontondrama): lengkapi field
               kosong/N/A dari duplikatnya (genre/rating/episodes/is_series)
               alih-alih membuangnya. */
            for (const f of ["genre", "rating", "quality", "duration", "year", "images"]) {
                if ((!prev[f] || prev[f] === "N/A") && m[f] && m[f] !== "N/A") prev[f] = m[f];
            }
            if (m.is_series) prev.is_series = true;
            if (!prev.episodes && m.episodes) prev.episodes = m.episodes;
        }
    }
    if (!movies.length) {
        const err = new Error("Semua base film gagal / 0 hasil");
        err.code = "ALL_BASES_FAILED";
        throw err;
    }
    return { total_pages, movies };
}

/* Beberapa pola URL listing sekaligus (23 Des 2026): pola lama mirror WP
   (/country/<slug>, /genre/<slug>, /year/<tahun>) + pola lk21official
   tv14 (/populer/type/movie/country|genre|year/<slug>). Tiap pola
   fetchListings sendiri (base yang tidak mendukung pola itu gagal
   sendiri-sendiri), hasil digabung dedup slug, urutan pola pertama dulu. */
async function fetchListingsMulti(urlFns) {
    const settled = await Promise.allSettled(urlFns.map((fn) => fetchListings(fn)));
    const seen = new Set();
    const movies = [];
    let total_pages = 0;
    let lastErr = null;
    for (const s of settled) {
        if (s.status !== "fulfilled") { lastErr = s.reason; continue; }
        if ((s.value.total_pages || 0) > total_pages) total_pages = s.value.total_pages;
        for (const m of (s.value.movies || [])) {
            if (!m || !m.slug || seen.has(m.slug)) continue;
            seen.add(m.slug);
            movies.push(m);
        }
    }
    if (!movies.length) throw lastErr || new Error("Semua base film gagal / 0 hasil");
    return { total_pages, movies };
}

/* Detail film: semua base PARALEL, yang pertama sukses dipakai
   (31 Des 2026, Bos: lambat muter film — dulu berurutan, base pertama
   yang lambat/403 menahan detail+play belasan detik sebelum base
   berikutnya dicoba). Halaman redirect/kosong tidak dihitung sukses. */
async function fetchDetail(slug) {
    const bases = movieBases();
    let lastErr = null;
    const jobs = bases.map(async (base) => {
        const resp = await ambil(base + slug);
        const data = resp && resp.data;
        if (!data || String(data).length < 500) throw new Error("Detail kosong dari " + base);
        return { base, data };
    });
    try {
        return await Promise.any(jobs);
    } catch (e) {
        lastErr = (e && e.errors && e.errors[e.errors.length - 1]) || e;
    }
    throw lastErr || new Error("Detail film tidak ditemukan di semua base");
}

module.exports = { movieBases, isPrimaryBase, fetchListings, fetchListingsMulti, fetchDetail };
