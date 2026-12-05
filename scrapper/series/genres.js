const { fetchSeriesHtml } = require("./fallback");
require("dotenv").config();

/* Daftar genre series — diambil dari homepage (link /category/).
   UPDATE 05 Des 2026: lk21asia 522 — kini mengikuti rantai fallback
   yang sama dengan listing series (primer -> _2 (.fit) -> _3
   (indoxxidlix) -> _4 bila di-set). Homepage yang 200 tapi tanpa link
   /category/ (tema beda) dihitung gagal dan dicoba base berikut. Link
   di-resolve terhadap base yang melayani, bukan selalu primer. */
async function getGenresSeries() {
    try {
        const { $, base } = await fetchSeriesHtml((b) => b, ($, b) => {
            if ($("a[href*=\"/category/\"]").length === 0) throw new Error("Daftar genre kosong dari " + b);
        });
        const genres = [];
        const seen = new Set();
        $("a[href*=\"/category/\"]").each((i, el) => {
            const name = $(el).text().trim();
            const link = $(el).attr("href");
            if (!link || !name) return;
            const href = new URL(link, base).pathname.split("/").filter(Boolean).pop();
            if (!href || href === "uncategorized" || seen.has(href)) return;
            seen.add(href);
            genres.push({ name, href });
        });
        return genres;
    } catch (err) {
        console.log("error: ", err);
        throw err;
    }
}

module.exports = {
    getGenresSeries
};
