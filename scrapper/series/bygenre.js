const { fetchSeriesPage } = require("./fallback");
const { wpBases, wpByCategory, mergeWpMovies } = require("../movies/wpsource");
require("dotenv").config();

/* Listing series — sumber lk21asia.com (tema GMR).
   Genre di sana: /category/<slug>/ (bukan /genre/).
   Hasil difilter series saja (is_series dari parser GMR).
   Kalau kategori tidak ada di upstream (404 di SEMUA base, mis. /category/18)
   — fallback ke sumber WP lalu kembalikan kosong (bukan 500) bila memang
   tidak ada series di genre itu (02 Des 2026). Error non-404 (gangguan
   jaringan) dicoba dulu ke base berikut (fallback.js); kalau semua base
   gagal, tetap dilempar supaya outage terlihat. */
async function getSeriesByGenre(genreid, page = 1) {
    try {
        // tv12/tv13/nontondrama (17 Des 2026): /genre/<slug>/page/N
        // (/category/<slug>/ 404 di sumber ini, dulu hasil 0).
        const fetchPage = async (p) => fetchSeriesPage((base) => `${base}genre/${genreid}/page/${Math.max(1, p)}`);
        let { total_pages, movies } = await fetchPage(page);
        const series = movies.filter((x) => x.is_series);
        let p = page;
        while (page === 1 && series.length < 8 && p < Math.min(total_pages, 3)) {
            p += 1;
            const next = await fetchPage(p);
            total_pages = next.total_pages;
            for (const it of next.movies.filter((x) => x.is_series)) {
                if (!series.find((s) => s.slug === it.slug)) series.push(it);
            }
        }
        return { total_pages, series };
    } catch (err) {
        // Hanya 404 yang di-fallback: kategori memang tidak ada di upstream.
        if (err && err.status !== 404 && !/404/.test(String(err.message || ""))) throw err;
        try {
            const bases = wpBases();
            let merged = [];
            if (bases.length) {
                const settled = await Promise.allSettled(
                    bases.map((s) => wpByCategory(s.base, String(genreid || "").toLowerCase(), page))
                );
                settled.forEach((r, i) => {
                    if (r.status === "fulfilled" && r.value && r.value.movies) {
                        merged = mergeWpMovies(merged, r.value.movies, bases[i].name);
                    }
                });
            }
            const series = merged.filter((x) => x.is_series);
            if (series.length) return { total_pages: 1, series };
            return { total_pages: 0, series: [] };
        } catch (_) {
            // WP juga gagal — kembalikan kosong, bukan 500.
            return { total_pages: 0, series: [] };
        }
    }
}

module.exports = {
    getSeriesByGenre,
};
