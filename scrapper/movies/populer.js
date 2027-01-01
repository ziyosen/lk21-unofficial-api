const cheerio = require("cheerio");
const { ambil } = require("../fetcher");
const { parseListing } = require("../listing");
const { fetchListings } = require("../bases");
require("dotenv").config();

/* Film Populer (1 Jan 2027, perintah Bos): sumber exact
   tv.lk21online.de/populer dicoba dulu server-side; bila IP host
   diblokir Cloudflare, mirror resmi lk21official (tv1/tv13/tv14,
   base film yang sama dengan katalog) memakai jalur /populer yang
   sama, lalu pola tv14 /populer/type/movie. Urutan hasil = urutan
   populer sumber, TIDAK diurut ulang. Satu pola pertama yang
   menghasilkan kartu dipakai utuh (tidak dicampur pola lain supaya
   urutan populer tidak rusak). */
const POPULER_EXACT_BASE = "https://tv.lk21online.de/";

async function fetchExact(page) {
    const p = Math.max(1, page);
    const url = p > 1 ? `${POPULER_EXACT_BASE}populer/page/${p}` : `${POPULER_EXACT_BASE}populer`;
    const resp = await ambil(url);
    const parsed = parseListing(cheerio.load(resp.data));
    const movies = (parsed.movies || []).filter((m) => m && m.slug && m.slug !== "N/A" && m.title && m.title !== "N/A");
    if (!movies.length || movies.length > 100) throw new Error("Populer exact kosong/dump");
    return { total_pages: parsed.total_pages || 1, movies };
}

async function populerMovies(page = 1) {
    const p = Math.max(1, page);
    const attempts = [
        () => fetchExact(p),
        () => fetchListings((base) => `${base}populer/page/${p}`),
        () => fetchListings((base) => p > 1 ? `${base}populer/type/movie/page/${p}` : `${base}populer/type/movie`),
    ];
    let lastErr = null;
    for (const attempt of attempts) {
        try {
            const out = await attempt();
            const movies = (out.movies || []).filter((m) => m && !m.is_series);
            if (movies.length) return { total_pages: out.total_pages || 1, movies };
        } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("Semua sumber populer gagal / 0 hasil");
}

module.exports = { populerMovies };
