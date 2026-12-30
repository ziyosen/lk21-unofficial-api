const { fetchSeriesPage } = require("./fallback");
require("dotenv").config();

/* Listing series terbaru — sumber lk21asia (tema GMR, domain pindah
   ke lk21asiabaru.com). Indeks series: /tv/page/N (12 kartu/halaman,
   terverifikasi 30 Des 2026); /latest-series/page/N kini 404 di semua
   base GMR, jadi dipakai sebagai fallback saja. */
async function latestSeries(page = 1) {
    try {
        const fetchPage = async (p) => {
            try {
                return await fetchSeriesPage((base) => `${base}tv/page/${Math.max(1, p)}`);
            } catch (e) {
                return fetchSeriesPage((base) => `${base}latest-series/page/${Math.max(1, p)}`);
            }
        };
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
        return { total_pages, series: series.length ? series : movies };
    } catch (err) {
        console.log("error: ", err.message);
        throw err;
    }
}

module.exports = {
    latestSeries,
};
