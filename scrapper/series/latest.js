const { fetchSeriesPage } = require("./fallback");
require("dotenv").config();

/* Listing series terbaru — sumber lk21asia.com (tema GMR).
   Halaman indeks series: /tv/ (bukan /tv/latest/ — upstream itu 404).
   Hasil difilter series saja (is_series dari parser GMR). */
async function latestSeries(page = 1) {
    try {
        // tv12/tv13/nontondrama (17 Des 2026): /latest-series/page/N
        // (/tv/ = dump agregator 216+ judul, total_pages terbaca 1).
        const fetchPage = async (p) => fetchSeriesPage((base) => `${base}latest-series/page/${Math.max(1, p)}`);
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
        console.log("error: ", err.message);
        throw err;
    }
}

module.exports = {
    latestSeries,
};
