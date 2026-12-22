const { fetchMovieLinkList } = require("./fallback");
require("dotenv").config()

// Negara di luar menu homepage yang taksonominya ada di sumber dan
// terverifikasi berisi lewat /movies/country/<slug> (23 Des 2026,
// perintah Bos: bagian negara yg belum ada tambahin lengkapin).
// Menu homepage cuma 19 negara; slug di bawah semua mengembalikan
// daftar film (19-48 judul halaman 1 saat diaudit). Slug yang 500/
// kosong (hungary, iceland, pakistan, dll.) sengaja tidak dimasukkan.
const EXTRA_COUNTRIES = [
    { name: "Afrika Selatan", href: "south-africa" },
    { name: "Argentina", href: "argentina" },
    { name: "Austria", href: "austria" },
    { name: "Bangladesh", href: "bangladesh" },
    { name: "Belanda", href: "netherlands" },
    { name: "Belgia", href: "belgium" },
    { name: "Brasil", href: "brazil" },
    { name: "Ceko", href: "czech-republic" },
    { name: "Denmark", href: "denmark" },
    { name: "Finlandia", href: "finland" },
    { name: "Iran", href: "iran" },
    { name: "Irlandia", href: "ireland" },
    { name: "Israel", href: "israel" },
    { name: "Kolombia", href: "colombia" },
    { name: "Mesir", href: "egypt" },
    { name: "Nigeria", href: "nigeria" },
    { name: "Norwegia", href: "norway" },
    { name: "Polandia", href: "poland" },
    { name: "Portugal", href: "portugal" },
    { name: "Selandia Baru", href: "new-zealand" },
    { name: "Singapura", href: "singapore" },
    { name: "Spanyol", href: "spain" },
    { name: "Swedia", href: "sweden" },
    { name: "Swiss", href: "switzerland" },
    { name: "Turki", href: "turkey" },
    { name: "Vietnam", href: "vietnam" },
    { name: "Yunani", href: "greece" },
];

async function getCountriesMovies() {
    try{
        // Daftar negara dibaca dari homepage base pertama yang memberi
        // hasil (lk21asia -> LK21_BASE_MOVIES_2 -> _3, lihat fallback.js).
        // Sebelum patch: hanya LK21_BASE_MOVIE — 500 saat lk21asia mati.
        const menu = await fetchMovieLinkList(
            (base) => base,
            ($, base) => {
                const countries = [];
                const seen = new Set();
                $('a[href*="/country/"]').each((i, el) => {
                    const name = $(el).text().trim();
                    const link = $(el).attr("href");
                    const href = new URL(link, base).pathname.split('/').filter(Boolean).pop();
                    if (!href || seen.has(href)) return;
                    seen.add(href);
                    countries.push({name, href});
                });
                return countries;
            }
        );
        // Indonesia SENGAJA tidak ada (audit 23 Des 2026, perintah Bos:
        // kalau ga ada gausah dipaksain). Slug country/indonesia di sumber
        // isinya film asing berlatar/terkait Indonesia — dari 22 judul
        // halaman 1 cuma 1 yang detail negaranya Indonesia (Dead Mine),
        // sisanya AS/Jepang/Singapura/dll. Slug alternatif (indo,
        // indonesian, film-indonesia) semua 500/kosong, jadi taksonomi
        // film Indonesia asli memang tidak ada di sumber. Saring juga
        // bila suatu saat slug itu muncul di menu homepage sumber.
        const cleanMenu = menu.filter((c) => c.href !== "indonesia");
        const seen = new Set(cleanMenu.map((c) => c.href));
        const extras = EXTRA_COUNTRIES.filter((c) => !seen.has(c.href));
        return [...cleanMenu, ...extras];
    } catch (err){
        console.log('error: ', err);
        throw err;
    }
}

module.exports = {
    getCountriesMovies
}
