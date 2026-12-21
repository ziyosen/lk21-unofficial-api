const { movieBases } = require("../bases");
const { ambil } = require("../fetcher");
const cheerio = require("cheerio");
require("dotenv").config()

// Genre dewasa tidak boleh masuk daftar genre umum (punya rumah sendiri
// di balik chip "Lainnya", perintah Bos 19-21 Des 2026).
const ADULT_SLUGS = new Set(["18", "adult", "semi", "semi-jepang", "semi-philippines", "semi-korea", "terlarang", "erotic"]);
const ADULT_NAMES = new Set(["18+", "adult", "semi", "semi jepang", "semi philippines", "semi korea", "terlarang", "erotic"]);

function parseGenreLinks(html, base) {
    const $ = cheerio.load(html);
    const genres = [];
    const seen = new Set();
    $('a[href*="/genre/"], a[href*="/category/"]').each((i, el) => {
        const name = $(el).text().trim().replace(/\s+/g, " ");
        const link = $(el).attr("href");
        if (!link) return;
        let href;
        try { href = new URL(link, base).pathname.split('/').filter(Boolean).pop(); } catch { return; }
        if (!href || !name || seen.has(href)) return;
        if (ADULT_SLUGS.has(href.toLowerCase()) || ADULT_NAMES.has(name.toLowerCase())) return;
        // Buang label bukan genre (angka halaman, "semua", dll.)
        if (/^\d+$/.test(name) || name.length > 40) return;
        seen.add(href);
        genres.push({ name, href });
    });
    return genres;
}

async function getGenresMovies() {
    // Semua genre umum yang ada di sumber (perintah Bos 21 Des 2026):
    // menu homepage saja cuma ~20 genre; halaman indeks /genre/ memuat
    // taksonomi lengkap (mis. tv-movie, short, talk). Ambil keduanya
    // dari tiap base, gabung + dedup by href, urutan menu dulu lalu
    // genre tambahan urut abjad.
    const bases = movieBases();
    const jobs = [];
    for (const base of bases) {
        jobs.push({ base, url: base, menu: true });
        jobs.push({ base, url: base + "genre/", menu: false });
    }
    const settled = await Promise.allSettled(jobs.map(async ({ base, url, menu }) => {
        const response = await ambil(url, {
            headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
            }
        });
        return { menu, genres: parseGenreLinks(response.data, base) };
    }));
    const seen = new Set();
    const menuGenres = [];
    const extraGenres = [];
    for (const s of settled) {
        if (s.status !== "fulfilled") continue;
        for (const g of (s.value.genres || [])) {
            if (seen.has(g.href)) continue;
            seen.add(g.href);
            (s.value.menu ? menuGenres : extraGenres).push(g);
        }
    }
    extraGenres.sort((a, b) => a.name.localeCompare(b.name));
    const genres = [...menuGenres, ...extraGenres];
    if (!genres.length) throw new Error("Genre tidak ditemukan di semua base");
    return genres;
}

module.exports = {
    getGenresMovies
}
