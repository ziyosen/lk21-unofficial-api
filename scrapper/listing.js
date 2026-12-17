const cheerio = require("cheerio");
const { cleanTitle } = require("./title");

/* Slug dari href kartu. Kartu series di listing tv12/tv13 menaut ke
   /nontondrama?page=<slug> (redirect stub), BUKAN /<slug> — slug lama
   jadi "nontondrama?page=<slug>" (69/407 di /movies/latest 17 Des 2026),
   klik-nya -> /play 404 "belum ada sumber playernya". Ambil nilai ?page=
   sebagai slug; href biasa: segmen terakhir tanpa query/hash. */
function slugFromHref(link) {
    if (!link) return "N/A";
    const pm = /[?&]page=([A-Za-z0-9._-]+)/.exec(link);
    if (pm && /nontondrama/i.test(link)) return pm[1];
    const path = link.split(/[?#]/)[0];
    return path.split("/").filter(Boolean).pop() || "N/A";
}

//   data-srcset (13 Des 2026, poster series+maraton drakor hilang).
//   Ambil kandidat pertama yang bukan data-URI.
function imgUrl(img) {
    const srcset = (img.attr("data-srcset") || img.attr("srcset") || "").split(",")[0].trim().split(/\s+/)[0];
    for (const u of [img.attr("data-src"), img.attr("src"), srcset]) {
        if (u && !u.startsWith("data:")) return u;
    }
    return "N/A";
}

/* Parser listing film generik — dipakai latest/bygenre/byyears/bycountry.
   Mendukung tiga tema:
   A) tema lama: <article> dgn h3.poster-title, span[itemprop="ratingValue"],
      span.label, span.year, span.duration, div.genre.
   B) tema mega-item (lk21official.website): <article class="mega-item"> dgn
      h2.grid-title, .grid-meta .rating/.quality/.duration, .grid-categories.
   C) tema GMR (lk21asia.com): <article class="item-infinite"> dgn
      a[itemprop="url"], img, .gmr-rating-item, .gmr-quality-item,
      .gmr-posttype-item ("TV Show" = series), .gmr-numbeps (jml episode). */
function parseListing($) {
    /* total_pages (17 Des 2026, sumber tv12/tv13/nontondrama):
       - Teks "Halaman X dari Y total halaman" ada di h3 pagination, BUKAN
         h3 pertama (itu poster-title kartu pertama) — dulu terbaca 1.
       - Upstream tema assetsy hanya melayani s.d. page 50: link pagination
         mentok di /page/50 dan page 51+ membalas dump homepage (244 poster,
         tanpa teks Halaman), walau Y=1225. Jadi total yang bisa dipakai =
         min(Y, link page terbesar). Sumber lama yang link terakhirnya = Y
         tidak terpengaruh. */
    let halamanTotal = null;
    $("h1, h2, h3, h4").each((i, el) => {
        if (halamanTotal !== null) return;
        const m = /Halaman\s+\d+\s+dari\s+([\d.]+)/i.exec($(el).text());
        if (m) halamanTotal = parseInt(m[1].replace(/\./g, ""), 10);
    });
    let maxLink = 0;
    $("a[href*=\"/page/\"]").each((i, el) => {
        const m = /\/page\/(\d+)(?:[/?#]|$)/.exec($(el).attr("href") || "");
        if (m) maxLink = Math.max(maxLink, parseInt(m[1], 10));
    });
    let total_pages;
    if (halamanTotal !== null) {
        total_pages = maxLink && maxLink < halamanTotal ? maxLink : halamanTotal;
    } else {
        total_pages = maxLink || 1;
    }
    const movies = [];
    $("article").each((i, el) => {
        const elx = $(el);
        let images = imgUrl(elx.find("img").first());
        if (images === "N/A") {
            const ss = (elx.find("source[type=image/jpeg]").attr("srcset") || "").split(",")[0].trim().split(/\s+/)[0];
            if (ss && !ss.startsWith("data:")) images = ss;
        }
        const title = elx.find("h3.poster-title").text().trim()
            || elx.find("figcaption h3").text().trim()
            || elx.find("h2.grid-title span").text().trim()
            || elx.find("h2.grid-title a").text().trim()
            || "N/A";
        let rating = elx.find("span[itemprop=ratingValue]").text().trim()
            || elx.find(".grid-meta .rating").text().trim().replace(/[^\d.]/g, "")
            || "N/A";
        if (rating === "N/A") {
            const rtxt = elx.find(".gmr-rating-item").text().trim();
            const rm = rtxt.match(/[\d.]+/);
            if (rm) rating = rm[0];
        }
        let quality = elx.find("span.label").text().trim()
            || elx.find(".grid-meta .quality").text().trim()
            || "N/A";
        if (quality === "N/A") {
            const q = elx.find(".gmr-quality-item").text().trim();
            if (q) quality = q;
        }
        let year = elx.find("span.year").text().trim() || "";
        if (!year) {
            const ym = title.match(/\((\d{4})\)/);
            year = ym ? ym[1] : "";
        }
        const duration = elx.find("span.duration").text().trim()
            || elx.find(".grid-meta .duration").text().trim()
            || "N/A";
        let genre = elx.find("div.genre").text().trim()
            || elx.find(".grid-categories a").first().text().trim()
            || "N/A";
        if (genre === "N/A") {
            const g = elx.find(".gmr-movie-on a[rel='category tag']").first().text().trim();
            if (g) genre = g;
        }
        const link = elx.find("figure > a").attr("href") || elx.find("a[itemprop=url]").attr("href") || elx.find("a[href]").first().attr("href") || "";
        const slug = slugFromHref(link);
        const posttype = elx.find(".gmr-posttype-item").text().trim();
        const numbeps = elx.find(".gmr-numbeps span").text().trim();
        /* Tema assetsy tv12/tv13/nontondrama: series ditandai span.episode
           "EPS n" / span.duration "S.n" (dulu hanya ditandai di listing
           maraton, jadi /movies/latest is_series=false semua). */
        const epsTxt = elx.find("span.episode").text().toUpperCase();
        const is_series = /tv/i.test(posttype) || !!numbeps || /EPS/.test(epsTxt) || /^S\.\d+$/.test(duration.trim().toUpperCase()) || /[?&]page=/.test(link);
        const epsMatch = /EPS\s*(\d+)/.exec(epsTxt);
        const episodes = numbeps ? parseInt(numbeps, 10) : (epsMatch ? parseInt(epsMatch[1], 10) : null);
        movies.push({ slug, title: cleanTitle(title, slug), year, rating, quality, duration, genre, images, is_series, episodes });
    });
    /* Fallback GMR: bila hasil di atas tak terpakai (judul N/A semua),
       parse ulang dgn struktur GMR. */
    const usable = movies.some((m) => m.title && m.title !== "N/A");
    if (!usable) {
        movies.length = 0;
        let gmr = $("article.item-infinite");
        if (!gmr.length) gmr = $(".item-article");
        gmr.each((i, el) => {
            const elx = $(el);
            const a = elx.find("a[itemprop=\"url\"]").first().length ? elx.find("a[itemprop=\"url\"]").first() : elx.find("a").first();
            const href = a.attr("href") || "";
            const slug = slugFromHref(href);
            const title = (a.attr("title") || "").replace(/^Permalink ke:\s*/i, "").trim()
                || elx.find("h2 a, h2, .entry-title a").first().text().trim()
                || "N/A";
            const img = elx.find("img").first();
            const images = imgUrl(img);
            const rtxt = elx.find(".gmr-rating-item").text().trim();
            const rm = rtxt.match(/[\d.]+/);
            const rating = rm ? rm[0] : "N/A";
            const qel = elx.find(".gmr-quality-item");
            const quality = qel.text().trim()
                || (qel.attr("class") || "").replace(/.*gmr-quality-item\s*/i, "").trim()
                || "HD";
            const ym = title.match(/\((\d{4})\)/);
            const year = ym ? ym[1] : "";
            const posttype = elx.find(".gmr-posttype-item").text().trim();
            const numbeps = elx.find(".gmr-numbeps span").text().trim();
            const is_series = /tv/i.test(posttype) || !!numbeps;
            const episodes = numbeps ? parseInt(numbeps, 10) : null;
            movies.push({ slug, title: cleanTitle(title, slug), year, rating, quality, duration: "N/A", genre: "N/A", images, is_series, episodes });
        });
    }
    return { total_pages, movies };
}

module.exports = { parseListing };
