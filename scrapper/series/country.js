const { fetchSeriesHtml } = require("./fallback");
require("dotenv").config();

/* Daftar negara series — diambil dari homepage (link /country/).
   UPDATE 05 Des 2026: lk21asia 522 — kini mengikuti rantai fallback
   yang sama dengan listing series (primer -> _2 (.fit) -> _3
   (indoxxidlix) -> _4 bila di-set). Homepage yang 200 tapi tanpa link
   /country/ (tema beda) dihitung gagal dan dicoba base berikut. Link
   di-resolve terhadap base yang melayani, bukan selalu primer. */
async function getCountriesSeries() {
    try {
        const { $, base } = await fetchSeriesHtml((b) => b, ($, b) => {
            if ($("a[href*=\"/country/\"]").length === 0) throw new Error("Daftar negara kosong dari " + b);
        });
        const countries = [];
        const seen = new Set();
        $("a[href*=\"/country/\"]").each((i, el) => {
            const name = $(el).text().trim();
            const link = $(el).attr("href");
            if (!link || !name) return;
            const href = new URL(link, base).pathname.split("/").filter(Boolean).pop();
            if (!href || seen.has(href)) return;
            seen.add(href);
            /* UI duplikat "Korea"/"KR" (temuan Muse 8 Des): kedua kategori ada
               beneran di sumber (korea = drakor utama, kr = kategori terpisah
               berisi ~10 judul). Jangan dihapus (bukan duplikat data), cukup
               label dibedakan supaya menu Negara tidak terlihat dobel. */
            const label = /^kr$/i.test(name) ? "Korea (KR)" : name;
            countries.push({ name: label, href });
        });
        return countries;
    } catch (err) {
        console.log("error: ", err);
        throw err;
    }
}

module.exports = {
    getCountriesSeries
};
