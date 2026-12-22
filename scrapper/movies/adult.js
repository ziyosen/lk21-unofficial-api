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
/* Audit kemurnian negara 20 Des 2026 (semua halaman 3 kategori + tag WP
   3 mirror): satu-satunya judul nyampur = "gayuma" (film Philippines
   2015) yang di mirror tompkinsworkforceny ter-tag Semi Korea, di
   nontonfilm21 ter-tag Semi Philippines. Kunci ke Philippines saja,
   jangan sampai muncul di Korea. Tambah entri di sini bila audit
   berikutnya menemukan judul nyampur lain. */
const ADULT_COUNTRY_OVERRIDE = { "gayuma": "semi-philippines" };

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
            const onlyCat = ADULT_COUNTRY_OVERRIDE[m.slug];
            if (onlyCat && onlyCat !== String(category).toLowerCase()) continue;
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

/* Detail halaman film semi dari mirror pertama yang menjawab.
   Hasil parse (termasuk URL embed, yang stabil) di-cache 30 mnt +
   singleflight: /stream saat detail dibuka dan /play saat Putar
   diklik tidak scrape halaman yang sama dua kali. Token HLS tetap
   di-resolve fresh dari embed di adultPlay. */
const _adultDetailCache = new Map(); // rawSlug -> { at, promise }
const ADULT_DETAIL_TTL_MS = 30 * 60 * 1000;
async function fetchAdultDetail(rawSlug) {
    const hit = _adultDetailCache.get(rawSlug);
    if (hit && Date.now() - hit.at < ADULT_DETAIL_TTL_MS) return hit.promise;
    const promise = (async () => {
        let lastErr = null;
        for (const base of ADULT_BASES) {
            try {
                const resp = await ambil(base + rawSlug + "/");
                return { base, data: resp.data, parsed: parseAdultDetail(resp.data, rawSlug) };
            } catch (e) { lastErr = e; }
        }
        _adultDetailCache.delete(rawSlug);
        throw lastErr || new Error("Detail film dewasa tidak ditemukan");
    })();
    if (_adultDetailCache.size >= 500) _adultDetailCache.delete(_adultDetailCache.keys().next().value);
    _adultDetailCache.set(rawSlug, { at: Date.now(), promise });
    return promise;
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
    const { parsed: d } = await fetchAdultDetail(raw);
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

async function resolveAdultEmbed(base, d, raw) {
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

async function adultPlay(slug) {
    const raw = rawAdultSlug(slug);
    const first = await fetchAdultDetail(raw);
    const got = await resolveAdultEmbed(first.base, first.parsed, raw).catch(() => null);
    if (got) return got;
    /* Embed mirror pertama bisa mati/transient padahal mirror lain
       punya embed hidup untuk judul yang sama (terukur Nightbird /
       Secret Door 404 sesaat) — coba mirror sisanya sebelum menyerah. */
    for (const base of ADULT_BASES) {
        if (base === first.base) continue;
        try {
            const resp = await ambil(base + raw + "/");
            const alt = await resolveAdultEmbed(base, parseAdultDetail(resp.data, raw), raw).catch(() => null);
            if (alt) return alt;
        } catch (e) { /* mirror ini gagal, lanjut */ }
    }
    return null;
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
