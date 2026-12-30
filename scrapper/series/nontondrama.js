/* Sumber baru 13 Des 2026 (perintah Bos 19:15 WIB, peta Muse):
   1. tv13.lk21official.cc — listing maraton drakor (/maraton-drakor, tema
      "assetsy" A: article itemprop, h3.poster-title, span.year, span.episode
      EPS, poster poster.assetsy.de). Detail 302 -> /nontondrama?page=<slug>
      -> halaman redirect berisi link dramamu.lk21.de/<slug> yang 302 lagi ke
      tv1.nontondrama.vip/<slug>. Karena itu detail & play langsung diambil
      di base NONTONDRAMA (tv1.nontondrama.vip).
   2. tv1.nontondrama.vip — listing series (/series/asian, tema sama),
      detail /<slug> dgn daftar episode di JSON <script id="season-data">
      + meta <script id="watch-history-data">, episode /<slug>-season-N-
      episode-M-YYYY, player episode = iframe videonode.de/iframe3/<host>/<id>
      -> rantai videonode api.php -> playcdn verify (sudah ada di server-app).
   Akses jaringan: kedua host 403 dari gateway/VM (CF blokir datacenter IP)
   tapi 200 lewat proxy residensial (fetcher race) dan 200 dari Railway —
   jadi semua fetch lewat ambil() standar.
   Bentuk output diimitasi dari details.js (getEpisode) supaya frontend &
   /series/:slug/stream tidak berubah: episodes_by_season, season_count,
   episodes[] (label/href/season/episode/judul), dst. */
const cheerio = require("cheerio");
require("dotenv").config();
const { ambil } = require("../fetcher");
const { parseListing } = require("../listing");

const TV13_BASE = String(process.env.LK21_BASE_TV13 || "https://tv13.lk21official.cc").replace(/\/?$/, "/");
const NTD_BASE = String(process.env.LK21_BASE_NONTONDRAMA || "https://tv1.nontondrama.vip").replace(/\/?$/, "/");
/* tv12.lk21official.cc (perintah Bos 15 Des 2026): host yang sama dengan
   tv13 (root tv12 302 -> tv13/404.html, listing maraton tema identik).
   Direct/proxy dari VM kena CF 403 dan relay Railway belum mengizinkan
   prefix tv12, jadi sumber ini OPT-IN: hanya aktif bila LK21_BASE_TV12
   diset (mis. http://127.0.0.1:18091/tv12/ setelah allowlist relay
   ditambah). Tanpa env, listing tidak menanggung timeout tv12. */
const TV12_BASE = process.env.LK21_BASE_TV12
    ? String(process.env.LK21_BASE_TV12).replace(/\/?$/, "/")
    : null;
const MARATON_PATH = process.env.TV13_MARATON_PATH || "maraton-drakor";
const ASIAN_PATH = process.env.NTD_ASIAN_PATH || "series/asian";
const EPS_RE = /-season-(\d+)-episode-(\d+)(?:-(\d{4}))?$/i;

/* parseListing tema A tidak mengenali span.episode (EPS) tv13 —
   is_series tetap false karena .gmr-posttype-item/.gmr-numbeps tak ada.
   Tandai series bila kartu punya span.episode/EPS atau span.duration S.N. */
function tandaiSeries(movies, $) {
    $("article").each((i, el) => {
        const elx = $(el);
        const m = movies[i];
        if (!m || m.slug === "N/A") return;
        const eps = elx.find("span.episode").text().toUpperCase();
        const dur = elx.find("span.duration").text().toUpperCase();
        if (/EPS/.test(eps) || /^S\.\d+$/.test(dur)) {
            m.is_series = true;
            const nm = /EPS\s*(\d+)/i.exec(eps);
            if (nm) m.episodes = parseInt(nm[1], 10);
        }
    });
    return movies;
}

/* Listing gabungan tv13 (maraton drakor) + nontondrama (asian), dedup slug.
   Satu sumber gagal tidak menggagalkan sumber lain (Promise.allSettled). */
async function getNontondramaListing(page = 1) {
    const urlFor = (base, path) => page > 1
        ? `${base}${path}/page/${page}/`
        : `${base}${path}`;
    // Maraton drakor HANYA tv1.nontondrama.vip (31 Des 2026, desain Bos);
    // tv13/tv12 tidak lagi ikut listing maraton (tetap dipakai film/series).
    const sumber = [
        { nama: "nontondrama", url: urlFor(NTD_BASE, ASIAN_PATH) },
    ];
    const settled = await Promise.allSettled(sumber.map(async (s) => {
        const resp = await ambil(s.url);
        const $ = cheerio.load(resp.data);
        const { movies } = parseListing($);
        /* Page lewat batas: upstream balas dump ratusan judul (bukan 404),
           itu bukan halaman valid — anggap sumber habis. */
        if (movies.length > 60) return { total_pages: 0, movies: [] };
        /* total_pages dari link pagination (parseListing salah baca 137,
           aslinya tv13=41 nontondrama=50). */
        let total_pages = 0;
        $('a[href*="/page/"]').each((i, el) => {
            const mm = /\/page\/(\d+)/.exec($(el).attr("href") || "");
            if (mm) total_pages = Math.max(total_pages, parseInt(mm[1], 10));
        });
        return { total_pages, movies: tandaiSeries(movies, $) };
    }));
    const seen = new Set();
    const series = [];
    let total_pages = 0;
    for (const s of settled) {
        if (s.status !== "fulfilled" || !s.value) continue;
        const tp = s.value.total_pages || 0;
        if (tp > total_pages) total_pages = tp;
        for (const m of (s.value.movies || [])) {
            const key = (m && m.slug) || "";
            if (!key || key === "N/A" || seen.has(key)) continue;
            seen.add(key);
            m.is_series = true;
            series.push(m);
        }
    }
    if (!series.length) {
        const err = new Error("Semua sumber nontondrama/tv13 gagal / 0 hasil");
        err.code = "ALL_SOURCES_FAILED";
        throw err;
    }
    return { total_pages, series };
}

/* Detail series di tv1.nontondrama.vip/<slug> — daftar episode dari JSON
   <script id="season-data">, meta dari <script id="watch-history-data">. */
async function getNontondramaDetail(slug) {
    const resp = await ambil(`${NTD_BASE}${slug}`);
    const $ = cheerio.load(resp.data);
    const titleTag = $("title").text() || "";
    if (/tidak ditemukan|not found/i.test(titleTag)) {
        throw new Error("Series tidak ditemukan (nontondrama): " + slug);
    }
    let seasonData = null, hist = null;
    $("script#season-data[type='application/json']").each((i, el) => {
        try { seasonData = JSON.parse($(el).text()); } catch (e) {}
    });
    $("script#watch-history-data[type='application/json']").each((i, el) => {
        try { hist = JSON.parse($(el).text()); } catch (e) {}
    });
    const title = ($("h1").first().text().trim() || (hist && hist.title) || titleTag.split("|")[0].trim() || "N/A");
    const ogImg = $("meta[property='og:image']").attr("content") || (hist && hist.poster) || null;
    const image = (ogImg && !String(ogImg).startsWith("data:")) ? ogImg : null;
    const rating = ($("span.rating-number").first().attr("data-base-rating")
        || $("span.rating-number").first().text().trim() || "N/A");
    const votes = ($("div.rating-users").first().attr("data-base-votes") || null);
    const genres = $("div.tag-list a[href*='/genre/']").map((i, el) => $(el).text().trim()).get().filter(Boolean);
    const country = $("div.tag-list a[href*='/country/']").first().text().trim() || "N/A";
    const status = $("div.info-tag span").filter((i, el) => /complete|ongoing/i.test($(el).text())).first().text().trim() || "N/A";
    let synopsis = "N/A";
    const syn = $("div.synopsis").first().text().trim();
    if (syn.length > 40) synopsis = syn;
    if (synopsis === "N/A") {
        const od = $("meta[property='og:description']").attr("content");
        if (od && od.length > 40) synopsis = od.trim();
    }
    // Episode list dari JSON season-data (bentuk {"1":[{s,episode_no,slug}...],"2":[...]})
    const episodes = [];
    const seasons = [];
    if (seasonData && typeof seasonData === "object") {
        for (const key of Object.keys(seasonData).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))) {
            const sNum = parseInt(key, 10);
            seasons.push(sNum);
            for (const e of (Array.isArray(seasonData[key]) ? seasonData[key] : [])) {
                const epSlug = e.slug || "";
                const mm = EPS_RE.exec(epSlug);
                const season = e.s || sNum || (mm ? parseInt(mm[1], 10) : sNum);
                const episode = e.episode_no || (mm ? parseInt(mm[2], 10) : episodes.length + 1);
                episodes.push({
                    label: epSlug,
                    href: "/" + epSlug,
                    season,
                    episode,
                    judul: `S${season} E${episode}`,
                });
            }
        }
    }
    // Fallback: kupas semua link episode dari HTML
    if (!episodes.length) {
        const seen = new Set();
        $("a[href]").each((i, el) => {
            const href = ($(el).attr("href") || "").split("?")[0].replace(/\/$/, "");
            const mm = EPS_RE.exec(href);
            if (!mm) return;
            const epSlug = href.split("/").pop();
            if (!epSlug || seen.has(epSlug)) return;
            seen.add(epSlug);
            episodes.push({ label: epSlug, href: "/" + epSlug, season: parseInt(mm[1], 10), episode: parseInt(mm[2], 10), judul: `S${mm[1]} E${mm[2]}` });
        });
        episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
        for (const s of [...new Set(episodes.map((e) => e.season))]) seasons.push(s);
    }
    episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
    const season_count = seasons.length || (hist && hist.total_season) || 0;
    const total_eps = episodes.length || (hist && hist.total_eps) || null;
    const terbaruEl = $("div.meta-info p span").filter((i, el) => /terbaru/i.test($(el).text())).first().parent().find("a").first().text().trim();
    return {
        slug,
        title,
        image,
        rating,
        genres: genres.length ? genres.join(", ") : "N/A",
        stars: [],
        country,
        terbaru: terbaruEl || "N/A",
        seasons: seasons.map((s) => `S.${s}`),
        season_count,
        total_eps,
        episodes,
        episodes_by_season: seasons.reduce((acc, s) => {
            acc[String(s)] = episodes.filter((e) => e.season === s);
            return acc;
        }, {}),
        votes,
        directors: [],
        status,
        release: (hist && hist.year) ? String(hist.year) : "N/A",
        synopsis,
        source: "nontondrama",
    };
}

/* Player episode: halaman /<slug-episode> di tv1.nontondrama.vip berisi
   iframe videonode.de/iframe3/<host>/<id> — rantai sama dengan jalur
   videonode existing di /series/:slug/stream (api.php -> playcdn verify).
   Dipisah jadi helper supaya route & pemetaan error bisa dipakai bareng.
   Mengembalikan { file, poster, title } atau melempar error. */

/* videonode/playcdn dari VM flaky ("fetch failed" ~50%) — retry 3x. */
async function fetchRetry(url, opts) {
    let last;
    for (let i = 0; i < 3; i++) {
        try { return await fetch(url, opts); }
        catch (e) { last = e; await new Promise(r => setTimeout(r, 400)); }
    }
    throw last;
}

async function nontondramaEpisodeHls(slug) {
    const resp = await ambil(`${NTD_BASE}${slug}`);
    const $ = cheerio.load(resp.data);
    let iframe = $("iframe#main-player").attr("src") || $("iframe#main-player").attr("data-src") || null;
    if (!iframe) {
        for (const el of $("iframe").toArray()) {
            const src = $(el).attr("src") || $(el).attr("data-src") || "";
            if (/videonode\.de\/iframe3\//.test(src)) { iframe = src; break; }
        }
    }
    if (!iframe) throw new Error("Player videonode tidak ditemukan di halaman episode nontondrama: " + slug);
    const mm = /\/iframe3\/([a-z0-9]+)\/([A-Za-z0-9_-]+)/.exec(iframe);
    if (!mm) throw new Error("ID player videonode tidak terbaca: " + iframe);
    const [, host, id] = mm;
    const embedRes = await fetchRetry("https://videonode.de/api.php", {
        signal: AbortSignal.timeout(8000),
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "Referer": iframe, "User-Agent": "Mozilla/5.0" },
        body: `host=${host}&id=${id}`,
    });
    const embedJson = await embedRes.json();
    const embed = embedJson.embedUrl;
    if (!embed) throw new Error("embedUrl videonode kosong");
    const slug2 = new URL(embed).pathname.split("/").filter(Boolean).pop();
    const ver = await fetchRetry("https://playcdn.de/verify/" + encodeURIComponent(slug2), {
        signal: AbortSignal.timeout(8000),
        headers: { "Referer": embed, "User-Agent": "Mozilla/5.0" },
    });
    const verJson = await ver.json();
    if (!verJson.fileUrl) throw new Error("fileUrl playcdn kosong");
    return { file: verJson.fileUrl, poster: verJson.poster || null, title: verJson.title || slug };
}

module.exports = { getNontondramaListing, getNontondramaDetail, nontondramaEpisodeHls, TV13_BASE, NTD_BASE, TV12_BASE };
