/* Fallback link-list movies (05 Des 2026): lk21asia.com (primer) 522 sejak
   22:19 WIB 4 Des — /movies/countries + /movies/years 500 karena kedua
   scraper daftar-link (scrapper/movies/country.js + years.js) hanya memakai
   satu base LK21_BASE_MOVIE. Listing film lain (latest/bycountry/byyear/
   bygenre/genres) TIDAK kena: sudah multi-base paralel via fetchListings()
   / movieBases() (LK21_BASE_MOVIE.._5) + sumber WP — ini patch HANYA
   menambal dua scraper daftar-link.
   Rantai: LK21_BASE_MOVIE (primer, tetap pertama — self-healing saat
   lk21asia pulih) -> LK21_BASE_MOVIELINKS_2 (lk21-layarkaca21.fit) ->
   LK21_BASE_MOVIELINKS_3 (indoxxidlix.com). Base yang terakhir berhasil
   diingat 60 dtk supaya request berikut tidak mengulang penalti timeout
   primer yang mati (~12-20 dtk per percobaan ambil()).
   PERHATIAN NAMA ENV: LK21_BASE_MOVIELINKS_2/_3 (jamak = daftar-link) sengaja
   berbeda dari LK21_BASE_MOVIE_2.._5 (MOVIE, tunggal) yang dipakai
   fetchListings() — jangan tertukar saat set env. Tanpa env _2/_3,
   perilaku sama seperti sekarang (satu base).
   LISTING-LINK SAJA — detail/play film tetap rantai lama; jangan ubah
   nilai LK21_BASE_MOVIE. */
require("dotenv").config();
const cheerio = require("cheerio");
const { ambil } = require("../fetcher");

const STICKY_TTL_MS = 60000;
let stickyBase = null;
let stickyTs = 0;

function movieLinkBases() {
    const bases = [process.env.LK21_BASE_MOVIE, process.env.LK21_BASE_MOVIELINKS_2, process.env.LK21_BASE_MOVIELINKS_3].filter(Boolean);
    return [...new Set(bases.map((b) => (b.endsWith("/") ? b : b + "/")))];
}

/* Daftar-link (negara/tahun) dari base pertama yang memberi hasil
   non-kosong (berurutan). urlForBase: (base) => URL untuk base itu
   (daftar-link dibaca dari homepage, jadi biasanya (base) => base).
   parseFn: ($, base) => array hasil. Array kosong dihitung GAGAL dan
   lanjut ke base berikut (mirror beda tema bisa 200 tapi tanpa link
   /country/ atau /year/ di homepage). Semua gagal -> throw error
   terakhir (route mengubahnya jadi 500 seperti sekarang). */
async function fetchMovieLinkList(urlForBase, parseFn) {
    const bases = movieLinkBases();
    const ordered = [];
    if (stickyBase && Date.now() - stickyTs < STICKY_TTL_MS && bases.includes(stickyBase)) ordered.push(stickyBase);
    for (const b of bases) if (!ordered.includes(b)) ordered.push(b);
    let lastErr = null;
    for (const base of ordered) {
        try {
            const resp = await ambil(urlForBase(base));
            const $ = cheerio.load(resp.data);
            const list = parseFn($, base);
            if (list && list.length) {
                stickyBase = base;
                stickyTs = Date.now();
                return list;
            }
            lastErr = new Error("0 hasil daftar-link dari " + base);
        } catch (e) { lastErr = e; }
    }
    stickyBase = null;
    throw lastErr || new Error("Semua base movies gagal");
}

module.exports = { movieLinkBases, fetchMovieLinkList };