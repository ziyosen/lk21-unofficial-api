/* Genre Dewasa 18+ terpisah (19 Des 2026, perintah Bos).
   Sumber semi Jepang/Korea/Philippines dari tiga mirror yang Bos kasih
   (katalog sama, saling cadangan). Modul ini SENGAJA terpisah dari
   movieBases() umum: judul semi hanya keluar lewat endpoint
   /movies/adult/:kategori, tidak pernah masuk latest/search/genre umum.
   Slug kartu diberi prefix "adult--" supaya detail/play tidak tertukar
   dengan katalog umum dan gampang disaring di mana pun. */
const cheerio = require("cheerio");
const { ambil } = require("../fetcher");
const { parseListing } = require("../listing");
const { cleanTitle } = require("../title");

const ADULT_BASES = [
    "https://lk21movie.mom/",
    "https://tompkinsworkforceny.org/",
    "https://nontonfilm21.live/",
];
const ADULT_CATEGORIES = {
    "semi-jepang": { path: "film-semi-jepang", label: "Semi Jepang", country: "Jepang" },
    "semi-korea": { path: "film-semi-korea", label: "Semi Korea", country: "Korea" },
    "semi-philippines": { path: "film-semi-philippines", label: "Semi Philippines", country: "Philippines" },
};
const ADULT_PREFIX = "adult--";

function isAdultSlug(slug) {
    return String(slug || "").startsWith(ADULT_PREFIX);
}
function rawAdultSlug(slug) {
    return String(slug || "").slice(ADULT_PREFIX.length);
}

function yearOf(m) {
    if (m.year) return m.year;
    const ym = /-((?:19|20)\d{2})-/.exec(m.images || "") || /-((?:19|20)\d{2})(?:-|$)/.exec(m.slug || "");
    return ym ? ym[1] : "";
}

/* Listing satu kategori semi, gabung tiga mirror + dedup slug.
   total_pages = terbesar (mirror bisa beda tipis jumlah halamannya). */
async function getAdultByCategory(category, page = 1) {
    const cat = ADULT_CATEGORIES[String(category || "").toLowerCase()];
    if (!cat) {
        const e = new Error("Kategori dewasa tidak dikenal");
        e.status = 404;
        throw e;
    }
    const p = Math.max(1, parseInt(page, 10) || 1);
    const settled = await Promise.allSettled(ADULT_BASES.map(async (base) => {
        const url = p > 1 ? `${base}${cat.path}/page/${p}/` : `${base}${cat.path}/`;
        const resp = await ambil(url);
        return parseListing(cheerio.load(resp.data));
    }));
    const bySlug = new Map();
    let total_pages = 0;
    for (const s of settled) {
        if (s.status !== "fulfilled" || !s.value) continue;
        if ((s.value.total_pages || 0) > total_pages) total_pages = s.value.total_pages;
        for (const m of (s.value.movies || [])) {
            if (!m.slug || m.slug === "N/A") continue;
            if (bySlug.has(m.slug)) {
                const old = bySlug.get(m.slug);
                if ((!old.images || old.images === "N/A") && m.images && m.images !== "N/A") old.images = m.images;
                if (!old.year) old.year = yearOf(m);
                continue;
            }
            bySlug.set(m.slug, {
                slug: ADULT_PREFIX + m.slug,
                title: m.title,
                year: yearOf(m),
                rating: m.rating,
                quality: m.quality === "N/A" ? "HD" : m.quality,
                duration: m.duration,
                genre: "Dewasa 18+",
                images: m.images,
                is_series: false,
                episodes: null,
                adult: true,
                adult_category: String(category).toLowerCase(),
            });
        }
    }
    const movies = [...bySlug.values()];
    if (!movies.length) {
        const e = new Error("Semua sumber dewasa gagal / 0 hasil");
        e.status = 502;
        throw e;
    }
    return { total_pages: total_pages || 1, movies };
}

/* Slug halaman-1 semua kategori semi (tanpa prefix) untuk denylist
   katalog umum — judul semi yang kebetulan juga ada di sumber umum
   tetap disaring keluar dari latest/search/genre umum. */
let _adultSlugCache = { at: 0, set: null, promise: null };
async function getAdultSourceSlugs() {
    const now = Date.now();
    if (_adultSlugCache.set && now - _adultSlugCache.at < 600000) return _adultSlugCache.set;
    if (_adultSlugCache.promise) return _adultSlugCache.promise;
    _adultSlugCache.promise = (async () => {
        const settled = await Promise.allSettled(Object.keys(ADULT_CATEGORIES).map((c) => getAdultByCategory(c, 1)));
        const set = new Set();
        for (const s of settled) {
            if (s.status !== "fulfilled") continue;
            for (const m of s.value.movies) set.add(rawAdultSlug(m.slug));
        }
        _adultSlugCache = { at: Date.now(), set, promise: null };
        return set;
    })();
    return _adultSlugCache.promise;
}

/* Detail halaman film semi dari mirror pertama yang menjawab. */
async function fetchAdultDetail(rawSlug) {
    let lastErr = null;
    for (const base of ADULT_BASES) {
        try {
            const resp = await ambil(base + rawSlug + "/");
            return { base, data: resp.data };
        } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("Detail film dewasa tidak ditemukan");
}

function parseAdultDetail(html, rawSlug) {
    const $ = cheerio.load(html);
    const title = cleanTitle($("h1").first().text().trim(), rawSlug);
    const image = $('meta[property="og:image"]').attr("content") || null;
    let synopsis = "";
    for (const sel of [".synopsis", ".entry-content-single p", "[itemprop='description']", ".description p"]) {
        const t = $(sel).first().text().replace(/\s+/g, " ").trim()
            .replace(/^Nonton\s+.+?\s+Sub Indo\s*[-–]\s*\S+\s*/i, "");
        if (t.length > 40) { synopsis = t; break; }
    }
    const embed = $("iframe").map((_, el) => $(el).attr("src") || $(el).attr("data-src")).get()
        .find((u) => /^https:\/\/(bezplay|barplay)\.xyz\/embed\/[A-Za-z0-9]+/.test(u || "")) || null;
    const ym = /\((\d{4})\)/.exec($("h1").first().text()) || /-((?:19|20)\d{2})-/.exec(image || "");
    return { title, image, synopsis: synopsis || "N/A", embed, year: ym ? ym[1] : "N/A" };
}

async function adultStream(slug) {
    const raw = rawAdultSlug(slug);
    const { data } = await fetchAdultDetail(raw);
    const d = parseAdultDetail(data, raw);
    return {
        slug,
        title: d.title,
        year: d.year,
        image: d.image,
        quality: "HD",
        rating: "N/A",
        duration: "N/A",
        genres: ["Dewasa 18+"],
        genre: "Dewasa 18+",
        country: "N/A",
        release: d.year,
        stars: [],
        directors: [],
        synopsis: d.synopsis,
        adult: true,
        stream: d.embed ? [{ text: "Player Utama", href: d.embed }] : [],
    };
}

/* Decoder payload juicycodes (bezplay/barplay): base64url -> simbol jadi
   digit -> chunk 4 digit %1000 - salt(3 char terakhir) -> JS config
   berisi sources.src HLS. Token HLS berumur pendek, jadi resolve selalu
   fresh, jangan di-cache lama. */
function decodeJuicycodes(payload) {
    const salt = parseInt(payload.slice(-3).split("").map((c) => String(c.charCodeAt(0) - 100)).join(""), 10);
    const body = payload.slice(0, -3).replace(/_/g, "+").replace(/-/g, "/");
    const sym = ["`", "%", "-", "+", "*", "$", "!", "_", "^", "="];
    const digits = Buffer.from(body, "base64").toString("latin1")
        .split("").map((c) => String(sym.indexOf(c))).join("");
    return (digits.match(/.{4}/g) || [])
        .map((c) => String.fromCharCode(parseInt(c, 10) % 1000 - salt)).join("");
}

async function adultPlay(slug) {
    const raw = rawAdultSlug(slug);
    const { base, data } = await fetchAdultDetail(raw);
    const d = parseAdultDetail(data, raw);
    if (!d.embed) return null;
    /* Token HLS juicycodes terikat cara embed diminta: fetch polos dengan
       Referer halaman detail (pola browser) menghasilkan token yang
       diterima playlist; lewat ambil() (Referer tv12 + XHR header)
       playlist membalas 401. */
    const er = await fetch(d.embed, {
        signal: AbortSignal.timeout(15000),
        headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Referer": base + raw + "/",
        },
    });
    if (!er.ok) return null;
    const html = await er.text();
    const seg = html.slice(html.indexOf("_juicycodes("));
    const payload = [...seg.slice(0, seg.indexOf("</script>")).matchAll(/"([^"]+)"/g)].map((m) => m[1]).join("");
    if (!payload) return null;
    const cfg = decodeJuicycodes(payload);
    const src = (cfg.match(/"src":"([^"]+)"/) || [])[1];
    if (!src) return null;
    const file = src.replace(/\\\//g, "/");
    if (!/^https:\/\/[a-z]+\.(bezplay|barplay)\.xyz\//.test(file)) return null;
    return { title: d.title, poster: d.image, file, embed: d.embed, base };
}

module.exports = {
    ADULT_CATEGORIES,
    ADULT_PREFIX,
    isAdultSlug,
    getAdultByCategory,
    getAdultSourceSlugs,
    adultStream,
    adultPlay,
    decodeJuicycodes,
};
