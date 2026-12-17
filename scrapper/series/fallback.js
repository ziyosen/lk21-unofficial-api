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
   UPDATE 05 Des 2026 (patch detail+filter): helper yang sama kini dipakai
   detail series (scrapper/series/details.js) + daftar filter
   (genres.js, country.js, years.js) lewat fetchSeriesHtml() — detail dan
   filter yang tadinya single-base kini mengikuti rantai yang sama.
   Yang tetap base primer: /play episode (stream.js, sharerHls,
   episodeHls) — belum terverifikasi via mirror. Jangan ubah nilai
   LK21_BASE_SERIES. Tanpa env _2/_3, perilaku sama seperti sekarang
   (satu base).
   Rantai boleh dibaca sampai LK21_BASE_SERIES_4 bila di-set (opsional,
   cadangan GMR lain) — tv12/tv13 TIDAK cocok jadi _4 (tema A/Muvipro,
   bukan GMR; lihat NOTES patch detail). */
require("dotenv").config();
const cheerio = require("cheerio");
const { ambil } = require("../fetcher");
const { parseListing } = require("../listing");

const STICKY_TTL_MS = 600000; // 10 mnt (patch Muse 7 Des: sebelumnya 60 dtk)
const BASE_DEAD_MS = 10 * 60 * 1000;
const deadUntil = new Map(); // base -> timestamp boleh dicoba lagi
let stickyBase = null;
let stickyTs = 0;

function seriesBases() {
    const bases = [process.env.LK21_BASE_SERIES, process.env.LK21_BASE_SERIES_2, process.env.LK21_BASE_SERIES_3, process.env.LK21_BASE_SERIES_4].filter(Boolean);
    return [...new Set(bases.map((b) => (b.endsWith("/") ? b : b + "/")))];
}/* Satu halaman HTML (cheerio) dari base pertama yang lolos (berurutan).
   urlForBase: (base) => URL halaman untuk base itu.
   validate: opsional ($, base) => void; boleh throw Error bermakna bila
   halaman tidak boleh dipakai (mis. judul 'tidak ditemukan' di detail,
   atau daftar link kosong di homepage filter). Throw itu ditangkap
   per-base dan dicoba base berikut; kalau semua base gagal, error
   TERAKHIR dilempar (route mengubahnya jadi 500 seperti sekarang), jadi
   pesan 'tidak ditemukan' tetap keluar bila slug memang tidak ada di
   semua base. Mengembalikan { $, base } — base adalah yang melayani,
   dipakai pemanggil untuk resolve link relatif. */
async function fetchSeriesHtml(urlForBase, validate) {
    const bases = seriesBases();
    const ordered = [];
    if (stickyBase && Date.now() - stickyTs < STICKY_TTL_MS && bases.includes(stickyBase)) ordered.push(stickyBase);
    for (const b of bases) if (!ordered.includes(b)) ordered.push(b);
    // Circuit breaker per-base (patch Muse 7 Des): base yang gagal network/
    // timeout di-skip 10 mnt. Verdict konten (404 / 'tidak ditemukan') TIDAK
    // menandai base mati — slug memang tidak ada di base itu, bukan base rusak.
    const alive = ordered.filter((b) => (deadUntil.get(b) || 0) <= Date.now());
    const attempt = alive.length ? alive : ordered;
    let lastErr = null;
    for (const base of attempt) {
        let resp;
        try {
            resp = await ambil(urlForBase(base));
        } catch (e) {
            lastErr = e;
            // 404 dari ambil = vonis konten (halaman memang tak ada), base SEHAT —
            // jangan tandai mati. Error lain dari ambil (network/timeout) = base mati 10 mnt.
            if (e.status !== 404) deadUntil.set(base, Date.now() + BASE_DEAD_MS);
            continue;
        }
        try {
            const $ = cheerio.load(resp.data);
            if (validate) validate($, base);
            stickyBase = base;
            stickyTs = Date.now();
            deadUntil.delete(base);
            return { $, base };
        } catch (e) {
            // Throw dari validate() (mis. 'Daftar tahun/genre/negara kosong')
            // TIDAK pernah menandai base mati — hanya coba base berikut.
            lastErr = e;
        }
    }
    throw lastErr || new Error("Semua base series gagal");
}

/* Satu halaman listing dari base pertama yang berhasil (berurutan).
   urlForBase: (base) => URL listing untuk base itu. Semua gagal -> throw
   error terakhir (route mengubahnya jadi 500 seperti sekarang). */
async function fetchSeriesPage(urlForBase) {
    const { $ } = await fetchSeriesHtml(urlForBase);
    const r = parseListing($);
    // Dump homepage upstream (page lewat batas, 232-244 kartu) bukan
    // halaman listing sah (24 kartu) — kembalikan kosong, bukan sampah.
    if ((r.movies || []).length > 100) return { total_pages: 0, movies: [] };
    return r;
}

module.exports = { seriesBases, fetchSeriesPage, fetchSeriesHtml };