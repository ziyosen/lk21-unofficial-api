const { fetchSeriesHtml } = require("./fallback");
require("dotenv").config();

/* Daftar tahun series — diambil dari homepage (link /year/).
   UPDATE 05 Des 2026: lk21asia 522 — kini mengikuti rantai fallback
   yang sama dengan listing series (primer -> _2 (.fit) -> _3
   (indoxxidlix) -> _4 bila di-set). Homepage yang 200 tapi tanpa link
   /year/ (tema beda) dihitung gagal dan dicoba base berikut. Link
   di-resolve terhadap base yang melayani, bukan selalu primer. */
async function getYearsSeries() {
    try {
        const { $, base } = await fetchSeriesHtml((b) => b, ($, b) => {
            if ($("a[href*=\"/year/\"]").length === 0) throw new Error("Daftar tahun kosong dari " + b);
        });
        const years = [];
        $("a[href*=\"/year/\"]").each((i, el) => {
            const name = $(el).text().trim();
            const link = $(el).attr("href");
            if (!link || !name) return;
            const href = new URL(link, base).pathname.split("/").filter(Boolean).pop();
            if (!href) return;
            if (!years.find((y) => y.href === href)) years.push({ name, href });
        });
        return years;
    } catch (err) {
        console.log("error: ", err);
        throw err;
    }
}

module.exports = {
    getYearsSeries
};