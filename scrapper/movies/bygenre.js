const { fetchListings, isPrimaryBase } = require("../bases");
const { wpBases, wpByCategory, mergeWpMovies, wpPostersBySlugs, dropIdlixOnly, nonIdlixTitleKeys } = require("./wpsource");
require("dotenv").config()

async function getMovieByGenre(genreid, page = 1){
    const GENRE_ID = { action: 'aksi', adventure: 'petualangan', 'action-adventure': 'aksi-petualangan', animation: 'animasi', comedy: 'komedi', crime: 'kejahatan', documentary: 'dokumenter', drama: 'drama', family: 'keluarga', fantasy: 'fantasi', history: 'sejarah', horror: 'kengerian', music: 'musik', mystery: 'misteri', romance: 'percintaan', 'sci-fi': 'sci-fi-fantasy', 'science-fiction': 'sci-fi-fantasy', thriller: 'cerita-seru', war: 'war', 'tv-movie': 'film-tv' };
    try{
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
            baseRes = await fetchListings((base) => {
                const slug = isPrimaryBase(base) ? idSlug : enSlug;
                let url = `${base}category/${slug}/`;
                if (page > 1){
                    url = `${base}category/${slug}/page/${page}/`;
                }
                return url;
            });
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

    } catch(err){
        console.log("error: ", err.message);
        throw err;
    }
}

module.exports = {
    getMovieByGenre,
}
