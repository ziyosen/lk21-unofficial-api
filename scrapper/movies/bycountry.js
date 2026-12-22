const { fetchListingsMulti } = require("../bases");
require("dotenv").config()

/* Listing film per negara (23 Des 2026, contoh endpoint Bos:
   tv14.lk21official.cc/populer/type/movie/country/usa).
   Dua pola digabung dedup slug: /country/<slug> (mirror WP, terbaru)
   + /populer/type/movie/country/<slug> (lk21official tv14, populer
   khusus movie). */
async function getMovieByCountry(countryid, page = 1) {
    try{
        const p = Math.max(1, page);
        return await fetchListingsMulti([
            (base) => p > 1 ? `${base}country/${countryid}/page/${p}/` : `${base}country/${countryid}`,
            (base) => p > 1 ? `${base}populer/type/movie/country/${countryid}/page/${p}` : `${base}populer/type/movie/country/${countryid}`,
        ]);
    } catch(err){
        console.log("error: ", err.message);
        throw err;
    }
}

module.exports = {
    getMovieByCountry
}
