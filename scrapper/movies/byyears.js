const { fetchListings, fetchListingsMulti } = require("../bases");
const { wpBases, wpByYear, mergeWpMovies, dropIdlixOnly, nonIdlixTitleKeys } = require("./wpsource");
require("dotenv").config()

async function getMovieByYears(yearsid, page = 1) {
    try{
        // Sumber WP: filter tahun TERBIT post (perkiraan, lihat wpsource.js).
        const wpPromise = (async () => {
            const bases = wpBases();
            if (!bases.length) return [];
            const settled = await Promise.allSettled(bases.map((s) => wpByYear(s.base, yearsid, page)));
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
            // Pola lama /year/<tahun> + pola lk21official tv14
            // /populer/type/movie/year/<tahun> (23 Des 2026), digabung dedup.
            const p = Math.max(1, page);
            baseRes = await fetchListingsMulti([
                (base) => p > 1 ? `${base}year/${yearsid}/page/${p}/` : `${base}year/${yearsid}`,
                (base) => p > 1 ? `${base}populer/type/movie/year/${yearsid}/page/${p}` : `${base}populer/type/movie/year/${yearsid}`,
            ]);
        } catch (e) {
            const wpMovies = await wpPromise;
            if (wpMovies.length) return { total_pages: 1, movies: wpMovies };
            throw e;
        }
        const wpMovies = await wpPromise;
        return {
            total_pages: baseRes.total_pages,
            movies: dropIdlixOnly(mergeWpMovies(baseRes.movies, wpMovies), nonIdlixTitleKeys(baseRes.movies, wpMovies))
        };

    } catch(err){
        console.log("error: ", err.message);
        throw err;
    }
}

module.exports = {
    getMovieByYears
}
