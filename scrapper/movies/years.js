const { fetchMovieLinkList } = require("./fallback");
require("dotenv").config()

async function getYearsMovies(){
    try{
        // Daftar tahun dibaca dari homepage base pertama yang memberi
        // hasil (lk21asia -> LK21_BASE_MOVIES_2 -> _3, lihat fallback.js).
        // Sebelum patch: hanya LK21_BASE_MOVIE — 500 saat lk21asia mati.
        return await fetchMovieLinkList(
            (base) => base,
            ($, base) => {
                const years = [];
                const seen = new Set();
                $('a[href*="/year/"]').each((i, el) => {
                    const name = $(el).text().trim();
                    const link = $(el).attr("href");
                    const href = new URL(link, base).pathname.split('/').filter(Boolean).pop();
                    if (!href || seen.has(href)) return;
                    seen.add(href);
                    years.push({name, href});
                });
                return years;
            }
        );
    } catch (err){
        console.log("error: ", err);
        throw err;
    }
}

module.exports = {
    getYearsMovies
}