const cheerio = require("cheerio");
const { fetchListingsMulti, fetchDetail } = require("../bases");
require("dotenv").config()

/* Listing film per negara (23 Des 2026, contoh endpoint Bos:
   tv14.lk21official.cc/populer/type/movie/country/usa).
   Dua pola digabung dedup slug: /country/<slug> (mirror WP, terbaru)
   + /populer/type/movie/country/<slug> (lk21official tv14, populer
   khusus movie).

   Filter negara utama (23 Des 2026, Bos: Yunani/Spanyol/semuanya
   campur aduk): taksonomi sumber memasukkan semua negara ko-produksi,
   jadi halaman Yunani berisi film yang negara utamanya Jerman/AS/
   Perancis dll. (audit 46 negara: Yunani cuma 8/24, Belgia 5/24,
   Spanyol 14/24 + 6 USA di 24 teratas), plus series ikut masuk dari
   pola /country. Sekarang series dibuang dan tiap film diverifikasi
   negara utamanya dari halaman detail (label "Negara" pertama, sama
   seperti yang ditampilkan UI detail); hanya yang persis negara
   terpilih yang tampil. Negara per slug di-cache 24 jam dan hasil
   listing 30 menit supaya verifikasi detail tidak dibayar berulang. */

const NAMA_NEGARA = {
    "usa": ["united states", "usa", "united states of america"],
    "uk": ["united kingdom", "uk", "great britain"],
    "south-korea": ["south korea", "korea"],
    "hong-kong": ["hong kong"],
    "czech-republic": ["czech republic", "czechia"],
    "south-africa": ["south africa"],
    "new-zealand": ["new zealand"],
    "netherlands": ["netherlands", "holland"],
    "russia": ["russia", "russian federation"],
    "turkey": ["turkey", "turkiye", "türkiye"],
    "vietnam": ["vietnam", "viet nam"],
    "iran": ["iran"],
};

function namaDiterima(countryid) {
    const id = String(countryid || "").toLowerCase();
    return NAMA_NEGARA[id] || [id.replace(/-/g, " ")];
}

const countryCache = new Map(); // slug -> { country, ts }
const countryInflight = new Map(); // slug -> Promise<string|null>
const COUNTRY_TTL = 24 * 3600 * 1000;
const COUNTRY_NEG_TTL = 30 * 60 * 1000;
const COUNTRY_CACHE_MAX = 5000;

async function primaryCountry(slug) {
    const hit = countryCache.get(slug);
    if (hit && Date.now() - hit.ts < (hit.country ? COUNTRY_TTL : COUNTRY_NEG_TTL)) {
        return hit.country;
    }
    if (countryInflight.has(slug)) return countryInflight.get(slug);
    const p = (async () => {
        let country = null;
        try {
            const { data } = await fetchDetail(slug);
            const $ = cheerio.load(data);
            country = ($("p").filter((i, el) =>
                $(el).find("span").first().text().trim().startsWith("Negara"))
                .find("a").first().text().trim()) || null;
            if (country === "N/A") country = null;
        } catch (e) { country = null; }
        if (countryCache.size >= COUNTRY_CACHE_MAX) {
            countryCache.delete(countryCache.keys().next().value);
        }
        countryCache.set(slug, { country, ts: Date.now() });
        countryInflight.delete(slug);
        return country;
    })();
    countryInflight.set(slug, p);
    // Batas tunggu per film: detail macet tidak boleh menggantung
    // halaman negara; film itu dilewati (tidak terbukti negaranya).
    return Promise.race([
        p,
        new Promise((resolve) => setTimeout(() => resolve(null), 20000)),
    ]);
}

async function filterNegaraUtama(movies, countryid) {
    const diterima = new Set(namaDiterima(countryid));
    const kandidat = (movies || []).filter((m) => m && m.slug && !m.is_series);
    const hasil = new Array(kandidat.length).fill(null);
    let idx = 0;
    async function worker() {
        while (idx < kandidat.length) {
            const i = idx++;
            const m = kandidat[i];
            const country = await primaryCountry(m.slug);
            if (country && diterima.has(country.toLowerCase())) {
                hasil[i] = { ...m, country };
            }
        }
    }
    await Promise.all(Array.from({ length: Math.min(8, kandidat.length) }, worker));
    return hasil.filter(Boolean);
}

const listingCache = new Map(); // country:page -> { ts, val }
const listingInflight = new Map();
const LISTING_TTL = 30 * 60 * 1000;

/* Batas halaman konkret per negara: total_pages sumber bisa
   mengiklankan halaman ujung yang kosong sesudah filter (Swedia
   tertulis 14, isi hanya s.d. 11). Begitu halaman kosong/gagal
   ditemukan, batasnya diingat dan total di semua halaman
   dipotong ke batas itu. Halaman 1 memicu probe latar halaman
   terakhir mundur sampai ketemu yang berisi, jadi kunjungan
   berikut totalnya konkret tanpa memperlambat halaman 1. */
const knownCap = new Map(); // country -> halaman terakhir berisi
const capProbing = new Set();

async function fetchCountryPage(countryid, p) {
    const { total_pages, movies } = await fetchListingsMulti([
        (base) => p > 1 ? `${base}country/${countryid}/page/${p}/` : `${base}country/${countryid}`,
        (base) => p > 1 ? `${base}populer/type/movie/country/${countryid}/page/${p}` : `${base}populer/type/movie/country/${countryid}`,
    ]);
    const bersih = await filterNegaraUtama(movies, countryid);
    return { total_pages, movies: bersih };
}

function probeCap(countryid, total) {
    const id = String(countryid).toLowerCase();
    if (!total || total <= 1 || capProbing.has(id)) return;
    if (knownCap.has(id) && knownCap.get(id) <= total) return;
    capProbing.add(id);
    (async () => {
        try {
            for (let p = total; p > 1; p--) {
                let isi = 0;
                try { isi = (await fetchCountryPage(countryid, p)).movies.length; } catch (e) { isi = 0; }
                if (isi) { knownCap.set(id, p); return; }
                knownCap.set(id, p - 1);
            }
        } finally { capProbing.delete(id); }
    })();
}

function applyCap(countryid, val) {
    const cap = knownCap.get(String(countryid).toLowerCase());
    if (cap && val.total_pages > cap) return { ...val, total_pages: cap };
    return val;
}

async function getMovieByCountry(countryid, page = 1) {
    const p = Math.max(1, page);
    const key = String(countryid).toLowerCase() + ":" + p;
    const hit = listingCache.get(key);
    if (hit && Date.now() - hit.ts < LISTING_TTL) return applyCap(countryid, hit.val);
    if (listingInflight.has(key)) return listingInflight.get(key);
    const job = (async () => {
        try {
            let { total_pages, movies: bersih } = await fetchCountryPage(countryid, p).catch(async (e) => {
                // Kegagalan base sesaat (Swedia hal.8 500 di HP Bos,
                // sesudahnya 200 isi 13): coba sekali lagi sebelum
                // menyerah, jangan langsung 500 ke pengguna.
                await new Promise((r) => setTimeout(r, 1500));
                return fetchCountryPage(countryid, p);
            });
            if (!bersih.length && p > 1) {
                await new Promise((r) => setTimeout(r, 1500));
                const ulang = await fetchCountryPage(countryid, p).catch(() => null);
                if (ulang && ulang.movies.length) { total_pages = ulang.total_pages; bersih = ulang.movies; }
            }
            /* Pagination konkret (30 Des 2026, Bos: Swedia tertulis 8
               halaman, pencet 8 gagal 500): total_pages sumber adalah
               nilai terbesar semua base/pola dan halaman ujung bisa
               kosong sesudah filter negara utama (Swedia terukur isi
               s.d. hal.11, hal.12-14 kosong, hal.15 500). Halaman >1
               yang kosong berarti total sebenarnya di bawahnya:
               laporkan total = halaman-1, jangan iklankan halaman
               yang tidak ada isinya. */
            const total = (!bersih.length && p > 1)
                ? Math.min(total_pages || p - 1, p - 1)
                : total_pages;
            const val = { total_pages: total, movies: bersih };
            // Hasil kosong bisa karena detail gagal sesaat; jangan
            // dikunci di cache, biar request berikut mencoba lagi.
            if (bersih.length) {
                listingCache.set(key, { ts: Date.now(), val });
                if (p === 1) probeCap(countryid, total);
            } else if (p > 1) {
                knownCap.set(String(countryid).toLowerCase(), Math.min(knownCap.get(String(countryid).toLowerCase()) || p - 1, p - 1));
            }
            return applyCap(countryid, val);
        } catch (err) {
            /* Halaman ujung yang semua base-nya gagal/0 hasil bukan
               error 500 untuk pengguna: itu halaman lewat batas.
               Kembalikan kosong + total halaman-1 (Swedia hal.15). */
            if (p > 1) {
                knownCap.set(String(countryid).toLowerCase(), Math.min(knownCap.get(String(countryid).toLowerCase()) || p - 1, p - 1));
                return { total_pages: p - 1, movies: [] };
            }
            console.log("error: ", err.message);
            throw err;
        } finally {
            listingInflight.delete(key);
        }
    })();
    listingInflight.set(key, job);
    return job;
}

module.exports = {
    getMovieByCountry
}
