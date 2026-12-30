require("dotenv").config()

/* Daftar tahun rilis lengkap, terbaru dulu.
   Menu homepage sumber kini hanya memuat 6 tahun terakhir
   (2021-2026), jadi membaca link /year/ dari homepage membuat
   tahun lama hilang dari panel Tahun. Isi tiap tahun 1960-2026
   terverifikasi ada lewat /movies/year/<tahun>, jadi daftarnya
   dibuat tetap sampai 1960 dan tidak tergantung menu sumber. */
async function getYearsMovies() {
    const now = new Date().getFullYear();
    const years = [];
    for (let y = now; y >= 1960; y--) {
        years.push({ name: String(y), href: String(y) });
    }
    return years;
}

module.exports = {
    getYearsMovies
}
