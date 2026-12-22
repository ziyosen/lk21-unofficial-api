const { fetchListings, fetchListingsMulti, isPrimaryBase } = require("../bases");
const { wpBases, wpByCategory, mergeWpMovies, wpPostersBySlugs, dropIdlixOnly, nonIdlixTitleKeys } = require("./wpsource");
require("dotenv").config()

// Genre dewasa (18+/semi) — punya "rumah tersendiri", TIDAK boleh bocor ke
// listing genre umum (02 Des 2026, perintah Bos). Slug dari daftar
// /movies/genres yang live. Judul yang masuk kategori ini disaring keluar
// dari semua genre non-dewasa berdasarkan slug (denylist), karena field
// "genre" satu judul tidak bisa diandalkan (mis. film 18+ bisa ber-genre
// "Drama"/"Documentary" di listing).
const ADULT_GENRE_SLUGS = new Set([
    "18", "adult", "semi", "semi-jepang", "semi-philippines", "semi-korea", "terlarang",
]);
// Label genre (field "genre" pada item) yang juga menandai konten dewasa.
// Filter sekunder — hanya menangkap sebagian (3/20 bocoran drama ber-genre
// "18+"), denylist slug adalah filter utama.
const ADULT_GENRE_LABELS = new Set([
    "adult", "semi", "18+", "semi jepang", "semi philippines", "semi korea", "terlarang", "erotic",
]);

// Cache denylist slug dewasa (TTL 10 mnt, sama seperti cache genre di route).
const ADULT_TTL_MS = 600000;
let _adultCache = { at: 0, set: null, promise: null };

// Ambil listing mentah satu genre (HTML + WP, gabung + dedup + poster),
// TANPA filter dewasa. Dipakai getMovieByGenre dan pembangun denylist.
async function fetchGenreRaw(genreid, page = 1){
    const GENRE_ID = { action: 'aksi', adventure: 'petualangan', 'action-adventure': 'aksi-petualangan', animation: 'animasi', comedy: 'komedi', crime: 'kejahatan', documentary: 'dokumenter', drama: 'drama', family: 'keluarga', fantasy: 'fantasi', history: 'sejarah', horror: 'kengerian', music: 'musik', mystery: 'misteri', romance: 'percintaan', 'sci-fi': 'sci-fi-fantasy', 'science-fiction': 'sci-fi-fantasy', thriller: 'cerita-seru', war: 'war', 'tv-movie': 'film-tv' };
    const idSlug = GENRE_ID[(genreid || '').toLowerCase()] || genreid;
    const enSlug = (genreid || '').toLowerCase();
    // lk21asia pakai slug kategori Indonesia (/category/aksi/),
    // layarkaca21.city pakai slug Inggris (/category/action/).
    // Sumber WP (lk21official + idlix) pakai slug Inggris via wp-json.
    const wpPromise = (async () => {
        const bases = wpBases();
        if (!bases.length) return [];
        const settled = await Promise.allSettled(bases.map((s) => wpByCategory(s.base, enSlug, page)));
        let merged = [];
        settled.forEach((r, i) => {
            if (r.status === "fulfilled" && r.value && r.value.movies) {
                merged = mergeWpMovies(merged, r.value.movies, bases[i].name);
            }
        });
        return merged;
    })();
    let baseRes;
    try {
        // tv12/tv13/nontondrama (17 Des 2026): genre di /genre/<slug>/
        // page/N (slug Inggris). tv14 lk21official (23 Des 2026, contoh
        // Bos /populer/type/movie/country/usa): pola filter populer
        // /populer/type/movie/genre/<slug>. Dua pola digabung dedup.
        const p = Math.max(1, page);
        baseRes = await fetchListingsMulti([
            (base) => `${base}genre/${enSlug}/page/${p}`,
            (base) => p > 1 ? `${base}populer/type/movie/genre/${enSlug}/page/${p}` : `${base}populer/type/movie/genre/${enSlug}`,
        ]);
    } catch (e) {
        const wpMovies = await wpPromise;
        if (wpMovies.length) return { total_pages: 1, movies: wpMovies };
        throw e;
    }
    const wpMovies = await wpPromise;
    const movies = dropIdlixOnly(mergeWpMovies(baseRes.movies, wpMovies), nonIdlixTitleKeys(baseRes.movies, wpMovies));
    // Isi poster yang kosong ("N/A") dari listing HTML text-only (idlix.bar):
    // ambil featured image via WP API berdasarkan slug. Hanya yang "N/A"
    // yang diisi; yang sudah punya poster tidak disentuh.
    const missing = movies.filter((m) => !m.images || m.images === "N/A").map((m) => m.slug);
    if (missing.length) {
        try {
            const posters = await wpPostersBySlugs(missing);
            for (const m of movies) {
                if ((!m.images || m.images === "N/A") && posters.has(m.slug)) m.images = posters.get(m.slug);
            }
        } catch (e) { /* poster tetap N/A; frontend tampilkan placeholder */ }
    }
    return {
        total_pages: baseRes.total_pages,
        movies
    };
}

// Denylist slug dewasa: gabungan slug halaman-1 semua kategori dewasa
// (HTML + WP). Dibangun paralel, di-cache 10 mnt; promise yang sedang
// berjalan dipakai bersama supaya tidak ada thundering herd.
async function getAdultSlugs(){
    const now = Date.now();
    if (_adultCache.set && (now - _adultCache.at) < ADULT_TTL_MS) return _adultCache.set;
    if (_adultCache.promise) return _adultCache.promise;
    _adultCache.promise = (async () => {
        const settled = await Promise.allSettled([...ADULT_GENRE_SLUGS].map((g) => fetchGenreRaw(g, 1)));
        const set = new Set();
        for (const r of settled) {
            if (r.status === "fulfilled" && r.value && r.value.movies) {
                for (const m of r.value.movies) if (m && m.slug) set.add(m.slug);
            }
        }
        _adultCache = { at: Date.now(), set, promise: null };
        return set;
    })();
    return _adultCache.promise;
}

function isAdultGenreLabel(g){
    if (!g) return false;
    return ADULT_GENRE_LABELS.has(String(g).trim().toLowerCase());
}

async function getMovieByGenre(genreid, page = 1){
    try{
        const enSlug = (genreid || '').toLowerCase();
        const isAdult = ADULT_GENRE_SLUGS.has(enSlug);
        // Bangun denylist paralel dengan fetch utama (kecuali genre dewasa
        // sendiri yang memang hanya berisi judul dewasa).
        const adultPromise = isAdult ? null : getAdultSlugs();
        const raw = await fetchGenreRaw(genreid, page);
        let movies = raw.movies;
        if (!isAdult) {
            const adultSet = adultPromise ? await adultPromise : null;
            if (adultSet && adultSet.size) {
                movies = movies.filter((m) => !adultSet.has(m.slug) && !isAdultGenreLabel(m.genre));
            } else {
                // Denylist gagal/kosong — tetap saring via label genre.
                movies = movies.filter((m) => !isAdultGenreLabel(m.genre));
            }
        }
        return {
            total_pages: raw.total_pages,
            movies
        };

    } catch(err){
        console.log("error: ", err.message);
        throw err;
    }
}

module.exports = {
    getMovieByGenre,
    ADULT_GENRE_SLUGS,
    getAdultSlugs,
    isAdultGenreLabel,
}
