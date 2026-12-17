const cheerio = require("cheerio");
const { ambil } = require("../fetcher");
const { fetchDetail } = require("../bases");
require("dotenv").config();

/* streamMovies: ambil detail + link player dari halaman film.
   Struktur HTML lk21 sekarang: h1 judul, meta itemprop (poster/rating/
   duration/genre), iframe#main-player untuk streaming, list "Bintang Film"
   dan "Sutradara" di area info. */
async function streamMovies(idmovies) {
    try {
        // Multi-source: coba base 1 (lk21asia), kalau 404 coba base 2 (layarkaca21.city)
        const { data } = await fetchDetail(idmovies);
        const $ = cheerio.load(data);

        // Guard: halaman sumber = halaman redirect iklan (nontondrama), bukan halaman film
        const _t = $("h1").first().text() + " " + ($("title").text() || "");
        if (/dialihkan\s+ke|nontondrama/i.test(_t)) {
            return { slug: idmovies, title: null, redirect_page: true, synopsis: null,
                     image: null, quality: "N/A", rating: "N/A", duration: "N/A",
                     genres: [], country: "N/A", release: "N/A", stars: [], directors: [], stream: [] };
        }
        const title = ($("h1").first().text().trim() || "N/A").replace(/\s+Sub Indo di Lk21\s*$/i, "").trim();
        const image =
            $('meta[property="og:image"]').attr("content") ||
            $('meta[itemprop="image"]').attr("content") ||
            $("img[itemprop='image']").attr("src") ||
            $("picture img").first().attr("src") ||
            null;
        const year =
            $("span.year").first().text().trim() ||
            (title.match(/\((\d{4})\)/) ? title.match(/\((\d{4})\)/)[1] : "N/A");
        const rating =
            $("span[itemprop='ratingValue']").first().text().trim() ||
            $(".rating-score").first().text().trim() ||
            "N/A";
        const duration =
            $("span.duration").first().text().trim() || "N/A";
        const genres =
            $('meta[itemprop="genre"]').attr("content") ||
            $("div.genre").first().text().trim() ||
            "N/A";
        const quality =
            $("span.label").first().text().trim() || "N/A";

        /* Bintang & sutradara: <p><span>Label: </span><a>a</a>, <a>b</a></p> */
        function daftarSetelahLabel(label) {
            const hasil = [];
            $("p").each((i, el) => {
                const span = $(el).find("span").first().text().trim();
                if (span.startsWith(label)) {
                    $(el).find("a").each((j, a) => {
                        const nama = $(a).text().trim();
                        if (nama) hasil.push(nama);
                    });
                }
            });
            return [...new Set(hasil)];
        }
        const stars = daftarSetelahLabel("Bintang Film");
        const directors = daftarSetelahLabel("Sutradara");
        const country = ($("p").filter((i, el) =>
            $(el).find("span").first().text().trim().startsWith("Negara")).find("a").first().text().trim()) || "N/A";
        const release = ($("p").filter((i, el) =>
            $(el).find("span").first().text().trim().startsWith("Release")).clone().children().remove().end().text().trim()) || "N/A";

        /* Tahun: dari judul "Nama (2019)" */
        const ym = title.match(/\((\d{4})\)/);
        const year2 = ym ? ym[1] : year;

        /* Sinopsis (fix 17 Des 2026): heuristik lama "p pertama >100 char"
           menangkap template SEO ("Nonton X (2026), film aksi... Dibintangi
           oleh ... hanya di Lk21") atau baris "Bintang Film: ..." — UI
           membersihkannya jadi <40 char lalu jatuh ke fallback kosong,
           padahal sinopsis asli lengkap di halaman sumber. Urutan:
           1) elemen sinopsis eksplisit tema assetsy/GMR (div.synopsis sama
              seperti detail nontondrama yang terbukti benar),
           2) paragraf bersih terpanjang (tolak template/label/boilerplate),
           3) og:description bila bukan template. */
        const SINOPSIS_SAMPAH = /komentar|diskusi|Selamat berdiskusi|Jangan sampai ketinggalan|Follow update|Telegram|tidak menemukan trailer|memeriksa langsung di YouTube|trailer yang pas|hanya di Lk21|Streaming kualitas|subtitle Indonesia|Dibintangi oleh|^(Bintang Film|Sutradara|Negara|Release|Genre|Durasi|Kualitas)\s*:/i;
        const bersihSinopsis = (t) => String(t || "").replace(/\s+/g, " ").trim();
        let synopsis = "N/A";
        for (const sel of ["div.synopsis", ".synopsis p", ".entry-content-single p", "[itemprop='description']", ".description p", ".overview p"]) {
            const t = bersihSinopsis($(sel).first().text());
            if (t.length > 40 && !SINOPSIS_SAMPAH.test(t)) { synopsis = t; break; }
        }
        if (synopsis === "N/A") {
            $("p").each((i, el) => {
                const t = bersihSinopsis($(el).text());
                if (t.length > 80 && !SINOPSIS_SAMPAH.test(t) && (synopsis === "N/A" || t.length > synopsis.length)) synopsis = t;
            });
        }
        if (synopsis === "N/A") {
            const og = bersihSinopsis($("meta[property='og:description']").attr("content"));
            if (og.length > 40 && !SINOPSIS_SAMPAH.test(og)) synopsis = og;
        }

        /* Streaming: iframe player utama + link providers kalau ada */
        const stream = [];
        const iframe = $("iframe#main-player").attr("src") || $("iframe#main-player").attr("data-src");
        if (iframe) stream.push({ text: "Player Utama", href: iframe });
        /* Embed lain (mis. layarkaca21.city -> bysesayeveum.com): iframe tanpa id.
           Ditangkap agar /stream mengembalikan link player-nya (resolver embed
           terpisah masih diperlukan untuk mengubahnya jadi .m3u8). */
        $("iframe").each((i, el) => {
            const src = $(el).attr("src") || $(el).attr("data-src");
            if (!src) return;
            if (stream.some((s) => s.href === src)) return;
            stream.push({ text: "Player", href: src });
        });
        $("#loadProviders > li > a, .provider a").each((i, el) => {
            const href = $(el).attr("href") || null;
            const text = $(el).text().trim();
            if (href) stream.push({ text, href });
        });
        /* Provider streaming tema baru: sharer.link data.php (POST movie=slug, butuh Referer) */
        try {
            const dp = await fetch("https://sharer.link/data.php", {
                signal: AbortSignal.timeout(8000),
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded", "Referer": (process.env.LK21_BASE_MOVIE || "") + idmovies },
                body: new URLSearchParams({ movie: idmovies })
            });
            const dhtml = await dp.text();
            if (dhtml && dhtml !== "none") {
                const $d = cheerio.load(dhtml);
                $d("a[href*=\"play-ads.php\"]").each(function (i, el) {
                    const href2 = $d(el).attr("href");
                    const text2 = $d(el).text().trim();
                    if (href2) stream.push({ text: text2 || "Provider", href: href2 });
                });
            }
        } catch (e) { /* provider opsional, abaikan */ }


        return {
            slug: idmovies,
            title,
            year: year2,
            image,
            quality,
            rating,
            duration,
            genres,
            country,
            release,
            stars,
            directors,
            synopsis,
            stream
        };

    } catch (err) {
        console.error("Terjadi kesalahan saat mengambil data streamMovies:", err.message);
        throw err;
    }
}

module.exports = {
    streamMovies
};
