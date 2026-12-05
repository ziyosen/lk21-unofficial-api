/* Fallback listing series (05 Des 2026): lk21asia.com (primer) 522 sejak
   22:19 WIB 4 Des — 3 seksi homepage (Maraton Drakor, SERIES UNGGULAN,
   SERIES UPDATE) 500 karena keempat scraper listing series hanya memakai
   satu base LK21_BASE_SERIES. Mirror .fit + indoxxidlix tema GMR identik
   (skema URL sama, parser existing tanpa perubahan).
   Rantai: LK21_BASE_SERIES (primer, tetap pertama — self-healing saat
   lk21asia pulih) -> LK21_BASE_SERIES_2 (lk21-layarkaca21.fit) ->
   LK21_BASE_SERIES_3 (indoxxidlix.com). Base yang terakhir berhasil
   diingat 60 dtk supaya halaman 2-3 + request berikut tidak mengulang
   penalti timeout primer yang mati (~12 dtk per percobaan ambil()).
   LISTING SAJA — detail/play series tetap base primer (belum terverifikasi
   via .fit); jangan ubah nilai LK21_BASE_SERIES. Tanpa env _2/_3, perilaku
   sama seperti sekarang (satu base). */
require("dotenv").config();
const cheerio = require("cheerio");
const { ambil } = require("../fetcher");
const { parseListing } = require("../listing");

const STICKY_TTL_MS = 60000;
let stickyBase = null;
let stickyTs = 0;

function seriesBases() {
    const bases = [process.env.LK21_BASE_SERIES, process.env.LK21_BASE_SERIES_2, process.env.LK21_BASE_SERIES_3].filter(Boolean);
    return [...new Set(bases.map((b) => (b.endsWith("/") ? b : b + "/")))];
}

/* Satu halaman listing dari base pertama yang berhasil (berurutan).
   urlForBase: (base) => URL listing untuk base itu. Semua gagal -> throw
   error terakhir (route mengubahnya jadi 500 seperti sekarang). */
async function fetchSeriesPage(urlForBase) {
    const bases = seriesBases();
    const ordered = [];
    if (stickyBase && Date.now() - stickyTs < STICKY_TTL_MS && bases.includes(stickyBase)) ordered.push(stickyBase);
    for (const b of bases) if (!ordered.includes(b)) ordered.push(b);
    let lastErr = null;
    for (const base of ordered) {
        try {
            const resp = await ambil(urlForBase(base));
            const $ = cheerio.load(resp.data);
            stickyBase = base;
            stickyTs = Date.now();
            return parseListing($);
        } catch (e) { lastErr = e; }
    }
    stickyBase = null;
    throw lastErr || new Error("Semua base series gagal");
}

module.exports = { seriesBases, fetchSeriesPage };
