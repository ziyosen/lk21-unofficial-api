// wpsource.js — sumber film WordPress via wp-json (lk21official.cloud +
// idlix.bar + zonafilm.shop + film21.biz), sebagai sumber ke-3/ke-4/ke-5/ke-6
// Zona Cinema (28 Nov 2026; film21 ditambah 02 Des 2026).
// Dipakai listing/search/genre/year. Poster diambil dari featured media
// (batch /wp/v2/media), genre dari nama kategori (batch /wp/v2/categories).
//
// PLAYBACK TIDAK di sini:
// - lk21official: SUDAH jalan lewat rantai /play existing (sharer.link
//   540.php + gdframe — player situs ini memang sharer.link). Terbukti
//   10/10 slug terbaru OK tanpa kode baru.
// - idlix: TIDAK ada resolver. Satu-satunya embed (chillx.top) adalah
//   halaman parkir ParkLogic (router mengembalikan landing page parkir,
//   bukan video); tidak ada voe/server lain di halaman detail. /play
//   untuk judul idlix-only akan 404 seperti judul tanpa player lainnya.
// - zonafilm: LISTING + resolver stream (02 Des 2026, zonafilmStream:
//   WP search by title -> admin-ajax muvipro -> iframe vidhide ->
//   unpack packed JS -> links.hls2 .m3u8; lalu byse (03 Des: banyak post
//   zonafilm HANYA punya byse sebagai sumber hidup - mis. the-legend-of-
//   the-cat-demon-2024 - sementara gdriveplayer 100% mati di audit
//   02 Des); lalu gdriveplayer). Playlist .m3u8 TIDAK bisa di-fetch dari
//   IP server (TLS ditutup) - /play 200 = URL berhasil diekstrak, bukan
//   bukti mutlak bisa diputar dari HP. Host gdriveplayer (5/5 film, JS
//   obfuscate 26KB) BELUM ter-decode - follow-up.
// - film21: KATALOG SAJA (02 Des 2026). Stream-nya morencius (VidHide
//   white-label, JS packed + token CDN, tidak terjangkau dari VM; satu
//   embed terbukti links.hls2=null/mati). /play judul film21-only akan
//   404 seperti judul tanpa player lainnya. Morencius off-limits
//   (keputusan lama) — resolver morencius TIDAK dibuat tanpa kata Bos.
"use strict";
const { ambil } = require("../fetcher");
const { cleanTitle, canonicalSlug } = require("../title");
const { byseResolve } = require("./byse"); // byse.js hanya butuh fs/path/worker_threads/crypto - tidak ada circular dep
const { streamtapeResolve, streamtapeEmbedInfo } = require("./streamtape"); // (4d) streamtape -> MP4 (draft Muse, 3 Des)

function wpBases() {
    const defs = [
        { name: "lk21official", env: "LK21_BASE_MOVIE_3" },
        { name: "idlix", env: "LK21_BASE_MOVIE_4" },
        { name: "zonafilm", env: "LK21_BASE_MOVIE_5" },
        { name: "film21", env: "LK21_BASE_MOVIE_6" },
    ];
    const out = [];
    for (const d of defs) {
        let b = (process.env[d.env] || "").trim();
        if (!b) continue;
        if (!b.endsWith("/")) b += "/";
        out.push({ name: d.name, base: b });
    }
    return out;
}

// Slug kategori yang dikenali sebagai genre (untuk memilih nama genre yang
// ditampilkan; kategori junk seperti 'bioskop168' dilewati).
const GENRE_SLUGS = new Set([
    "action", "action-adventure", "adventure", "animation", "biography",
    "comedy", "crime", "documentary", "drama", "family", "fantasy",
    "film-noir", "foreign", "game-show", "history", "horror", "music",
    "musical", "mystery", "news", "reality-tv", "romance", "school",
    "sci-fi", "science-fiction", "semi", "short", "thriller", "tv-movie",
    "war", "adult", "erotic",
]);
// Kategori yang menandai post sebagai series (bukan film).
const SERIES_CAT_SLUGS = new Set([
    "tv-series", "tv", "series", "tv-shows", "drama-korea", "drakor", "k-drama",
]);

async function wpGetJson(url) {
    const resp = await ambil(url);
    return JSON.parse(resp.data);
}

function stripHtml(s) {
    return String(s || "")
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&#0*39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&nbsp;/g, " ")
        .trim();
}

// Cache nama kategori per base+id (kategori jarang berubah; service restart
// berkala membersihkan cache ini).
const _catCache = new Map(); // base -> Map(id -> {slug,name} | null)
async function wpCategoryMap(base, ids) {
    const uniq = [...new Set((ids || []).filter((x) => Number.isInteger(x) && x > 0))];
    if (!uniq.length) return new Map();
    let perBase = _catCache.get(base);
    if (!perBase) { perBase = new Map(); _catCache.set(base, perBase); }
    const missing = uniq.filter((id) => !perBase.has(id));
    if (missing.length) {
        try {
            const rows = await wpGetJson(`${base}wp-json/wp/v2/categories?include=${missing.join(",")}&per_page=100&_fields=id,slug,name`);
            for (const c of rows || []) perBase.set(c.id, { slug: c.slug, name: c.name });
        } catch (e) { /* kategori opsional */ }
        for (const id of missing) if (!perBase.has(id)) perBase.set(id, null);
    }
    const out = new Map();
    for (const id of uniq) if (perBase.get(id)) out.set(id, perBase.get(id));
    return out;
}

// Batch featured media -> map id -> URL poster. Pilih thumbnail terkecil
// yang lebarnya >= 150 (hemat bandwidth, cukup untuk kartu 158px);
// kalau tidak ada, pakai source_url.
async function wpMediaMap(base, ids) {
    const uniq = [...new Set((ids || []).filter((x) => Number.isInteger(x) && x > 0))];
    if (!uniq.length) return new Map();
    const out = new Map();
    try {
        const rows = await wpGetJson(`${base}wp-json/wp/v2/media?include=${uniq.join(",")}&per_page=100&_fields=id,source_url,media_details`);
        for (const m of rows || []) {
            const sizes = ((m.media_details || {}).sizes) || {};
            let best = null, bestW = Infinity;
            for (const s of Object.values(sizes)) {
                const w = s.width || 0;
                if (w >= 150 && w < bestW && s.source_url) { best = s.source_url; bestW = w; }
            }
            out.set(m.id, best || m.source_url || null);
        }
    } catch (e) { /* poster opsional */ }
    return out;
}

function wpPostToMovie(post, mediaMap, catMap) {
    const title = cleanTitle((post.title && post.title.rendered) || "", post.slug || "");
    const slug = post.slug || "";
    const ym = title.match(/\((\d{4})\)/) || slug.match(/-(\d{4})$/);
    const year = ym && ym[1] ? ym[1] : "";
    let genre = "N/A";
    let is_series = false;
    const cats = (post.categories || []).map((id) => catMap.get(id)).filter(Boolean);
    for (const c of cats) {
        if (SERIES_CAT_SLUGS.has((c.slug || "").toLowerCase())) is_series = true;
    }
    if (/season/i.test(title)) is_series = true;
    const g = cats.find((c) => GENRE_SLUGS.has((c.slug || "").toLowerCase()));
    if (g) genre = g.name || g.slug;
    else if (cats.length) genre = cats[0].name || cats[0].slug || "N/A";
    const images = (post.featured_media && mediaMap.get(post.featured_media)) || null;
    return {
        slug, title, year,
        rating: "N/A", quality: "N/A", duration: "N/A",
        genre, images, is_series,
    };
}

// Cari judul ASLI film dari sumber WP (lk21official/idlix/zonafilm)
// berdasarkan slug. Dipakai halaman detail saat /stream tidak menemukan
// player: supaya judul yang tampil judul asli ("My True Friend (2012)"),
// bukan slug mentah. Best-effort; kembalikan null kalau tidak ketemu.
async function wpTitleBySlug(slug) {
    if (!slug) return null;
    const bases = wpBases();
    for (const b of bases) {
        try {
            const rows = await wpGetJson(`${b.base}wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}&_fields=slug,title,featured_media`);
            if (rows && rows.length) {
                const p = rows[0];
                const title = cleanTitle((p.title && p.title.rendered) || "", p.slug || slug);
                if (title) {
                    let image = null;
                    if (p.featured_media) {
                        try {
                            const mm = await wpMediaMap(b.base, [p.featured_media]);
                            image = mm.get(p.featured_media) || null;
                        } catch (_) {}
                    }
                    return { title, image, source: b.name };
                }
            }
        } catch (_) { /* lanjut ke base berikutnya */ }
    }
    return null;
}

// Ambil daftar post WP + lengkapi poster + genre. params = query string
// (tanpa '?') untuk /wp-json/wp/v2/posts. Mengembalikan { movies }.
async function wpList(base, params) {
    const posts = await wpGetJson(`${base}wp-json/wp/v2/posts?${params}`);
    if (!Array.isArray(posts) || !posts.length) return { movies: [] };
    const mediaIds = posts.map((p) => p.featured_media).filter((x) => x);
    const catIds = posts.flatMap((p) => p.categories || []);
    const [mediaMap, catMap] = await Promise.all([
        wpMediaMap(base, mediaIds),
        wpCategoryMap(base, catIds),
    ]);
    const movies = [];
    for (const p of posts) {
        if (!p.slug) continue;
        movies.push(wpPostToMovie(p, mediaMap, catMap));
    }
    return { movies };
}

const LIGHT_FIELDS = "_fields=slug,title,featured_media,categories,date";

async function wpLatest(base, page = 1) {
    return wpList(base, `per_page=100&page=${page}&orderby=date&order=desc&${LIGHT_FIELDS}`);
}

async function wpSearch(base, q, page = 1) {
    return wpList(base, `search=${encodeURIComponent(q)}&per_page=100&page=${page}&orderby=relevance&${LIGHT_FIELDS}`);
}

// Cache id kategori per base+slug.
const _catSlugCache = new Map(); // "base|slug" -> id|null
async function wpCategoryIdBySlug(base, slug) {
    const key = base + "|" + slug;
    if (_catSlugCache.has(key)) return _catSlugCache.get(key);
    let id = null;
    try {
        const rows = await wpGetJson(`${base}wp-json/wp/v2/categories?slug=${encodeURIComponent(slug)}&_fields=id,slug`);
        if (rows && rows.length) id = rows[0].id;
    } catch (e) { /* kategori tidak ada */ }
    _catSlugCache.set(key, id);
    return id;
}

async function wpByCategory(base, catSlug, page = 1) {
    const id = await wpCategoryIdBySlug(base, catSlug);
    if (!id) return { movies: [] };
    return wpList(base, `categories=${id}&per_page=100&page=${page}&orderby=date&order=desc&${LIGHT_FIELDS}`);
}

// Tahun TERBIT post (bukan tahun rilis film): sebagian besar film baru
// terbit di tahun rilisnya, tapi film lama yang baru diunggah bisa masuk
// tahun yang salah. Ini perkiraan, bukan filter tahun rilis yang presisi.
async function wpByYear(base, year, page = 1) {
    const y = parseInt(year, 10);
    if (!y) return { movies: [] };
    return wpList(base, `after=${y}-01-01T00:00:00&before=${y + 1}-01-01T00:00:00&per_page=100&page=${page}&orderby=date&order=desc&${LIGHT_FIELDS}`);
}

// Gabung hasil WP ke daftar yang sudah ada. Dedup PER JUDUL
// (normalisasi): satu judul = satu entri, kecuali kedua item punya tahun
// dan tahunnya beda (remake / judul sama tahun beda = film berbeda).
// Pemenang ditentukan _mergeBetter (slug bersih > slug mirror, lalu
// kecocokan tahun, lalu peringkat sumber). Item WP yang judulnya cocok
// dengan item HTML yang sudah ada DIBUANG kecuali slug WP-nya lebih baik
// (mis. HTML-nya slug mirror 404, WP-nya slug bersih 200).
// total_pages TIDAK disentuh di sini (berasal dari baseRes pemanggil).

// Prioritas pemenang EKSPLISIT (02 Des 2026, revisi dari survei data):
//   1. slug BERSIH (canonicalSlug(slug) === slug) menang atas slug mirror.
//      Data 02 Des: slug mirror JUGA ada di item HTML (layarkaca21.city
//      memirror slug SEO zonafilm), sementara slug bersih idlix/lk21official
//      yang sama judulnya justru 200 (mis. hacker-2019, open-windows-2014).
//      Aturan lama (HTML selalu menang) akan mempertahankan slug mirror
//      404 dan membuang slug bersih 200 — itu regresi listing.
//   2. bila sama-sama bersih/kotor: slug yang diakhiri tahun film menang
//      (mis. twenty-hacker-2021 atas twenty-hacker).
//   3. bila masih seri: sumber HTML (tanpa `source`) dan WP `lk21official`
//      menang atas WP `zonafilm`, dan `zonafilm` menang atas `idlix`.
//      Jadi slug zonafilm/idlix TIDAK PERNAH menang atas slug lk21asia
//      yang sama-sama bersih — film yang tadinya bisa diputar tetap bisa.
function _mergeScore(m) {
    const clean = canonicalSlug(m.slug || "") === (m.slug || "") ? 0 : 1;
    let src = 1;
    if (!m.source) src = 0;
    else if (m.source === "lk21official") src = 0;
    else if (m.source === "zonafilm") src = 1;
    else if (m.source === "idlix") src = 2;
    return [clean, src];
}
function _mergeBetter(nw, cur) {
    const scN = _mergeScore(nw), scC = _mergeScore(cur);
    if (scN[0] !== scC[0]) return scN[0] < scC[0];
    const y = _mergeYear(nw) || _mergeYear(cur);
    if (y) {
        const nHas = (nw.slug || "").endsWith("-" + y);
        const cHas = (cur.slug || "").endsWith("-" + y);
        if (nHas !== cHas) return nHas;
    }
    if (scN[1] !== scC[1]) return scN[1] < scC[1];
    return false; // seri -> pertahankan yang sudah ada
}
function _mergeTitleKey(m) {
    // Judul ternormalisasi tanpa tahun akhir ("Hacker (2019)" == "Hacker").
    // Hati-hati judul yang memang berupa tahun ("2012"): jangan kosongkan.
    let k = String(m.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const noYear = k.replace(/\s+\d{4}$/, "").trim();
    if (noYear) k = noYear;
    return k;
}
function _mergeYear(m) {
    const y = String(m.year || "").trim();
    return /^\d{4}$/.test(y) ? y : "";
}
// Judul WP lebih bersih dari judul yang sudah ada? Judul HTML kadang
// turunan slug ("The Green Inferno Sub Indonesia") sementara judul WP
// bersih ("The Green Inferno (2013)") — dipakai untuk memperkaya judul
// saat slug-nya sama (02 Des: listing sadis menampilkan judul kotor).
function _mergeBetterTitle(nw, cur) {
    const junk = /\b(sub indo|sub indonesia|subtitle indonesia|download film|full movie|nonton|streaming|bluray|web-?dl)\b/i;
    const nwT = String(nw || ""), curT = String(cur || "");
    if (!nwT || nwT === curT) return false;
    const nwJunk = junk.test(nwT), curJunk = junk.test(curT);
    if (curJunk && !nwJunk) return true;
    const hasYear = (t) => /\(\d{4}\)/.test(t);
    if (hasYear(nwT) && !hasYear(curT) && !nwJunk) return true;
    return false;
}
function mergeWpMovies(existing, wpMovies, sourceName) {
    const out = (existing || []).slice();
    const byTitle = new Map(); // titleKey -> [index di out]
    const bySlug = new Set();
    const bySlugIdx = new Map(); // slug -> index di out
    for (let i = 0; i < out.length; i++) {
        const m = out[i];
        if (m.slug && m.slug !== "N/A") { bySlug.add(m.slug); bySlugIdx.set(m.slug, i); }
        const k = _mergeTitleKey(m);
        if (k) {
            if (!byTitle.has(k)) byTitle.set(k, []);
            byTitle.get(k).push(i);
        }
    }
    for (const m of wpMovies || []) {
        if (!m.slug || m.slug === "N/A") continue;
        if (bySlug.has(m.slug)) {
            // Slug sama = film sama, tapi judul yang ada bisa kotor
            // (judul HTML turunan slug) sementara judul WP bersih —
            // perkaya judul/tahun/poster yang ada, slug & sumber tetap.
            const idx = bySlugIdx.get(m.slug);
            if (idx !== undefined && _mergeBetterTitle(m.title, out[idx].title)) {
                const cur = out[idx];
                const oldKey = _mergeTitleKey(cur);
                const enriched = { ...cur, title: m.title };
                if (m.year && !cur.year) enriched.year = m.year;
                if ((!cur.images || cur.images === "N/A") && m.images && m.images !== "N/A") enriched.images = m.images;
                out[idx] = enriched;
                const newKey = _mergeTitleKey(enriched);
                if (newKey && newKey !== oldKey) {
                    const arr = byTitle.get(oldKey);
                    if (arr) { const p = arr.indexOf(idx); if (p >= 0) arr.splice(p, 1); }
                    if (!byTitle.has(newKey)) byTitle.set(newKey, []);
                    byTitle.get(newKey).push(idx);
                }
            }
            continue; // slug sama = film sama
        }
        // Pertahankan `source` yang sudah diset pemanggil (wpAllLatest dkk
        // memberi nama sumber per-base); hanya isi dari sourceName kalau
        // item belum punya. (Bug awal: sourceName undefined menimpa
        // `source` yang sudah ada -> hilang di JSON.)
        const item = { ...m };
        if (item.source || sourceName) item.source = item.source || sourceName;
        const k = _mergeTitleKey(item);
        const hits = k ? (byTitle.get(k) || []) : [];
        // Cari kembaran yang tahunnya cocok (atau salah satu tanpa tahun).
        let hit = -1;
        for (const i of hits) {
            const yCur = _mergeYear(out[i]), yNew = _mergeYear(item);
            if (!yCur || !yNew || yCur === yNew) { hit = i; break; }
        }
        if (hit < 0) {
            if (k) {
                if (!byTitle.has(k)) byTitle.set(k, []);
                byTitle.get(k).push(out.length);
            }
            bySlug.add(item.slug);
            bySlugIdx.set(item.slug, out.length);
            out.push(item);
            continue;
        }
        const cur = out[hit];
        if (_mergeBetter(item, cur)) {
            // Pemenang baru (slug/sumber lebih baik): ganti di tempat.
            bySlug.delete(cur.slug);
            bySlugIdx.delete(cur.slug);
            bySlug.add(item.slug);
            bySlugIdx.set(item.slug, hit);
            out[hit] = item;
        }
        // Sama / lebih buruk: buang item baru, pertahankan yang ada.
    }
    return out;
}

// Kunci judul ternormalisasi dari SEMUA item non-idlix di daftar-daftar
// masukan (HTML + WP lk21official/zonafilm) — dipakai dropIdlixOnly.
// "Kembaran" dinilai dari daftar GABUNGAN SEBELUM dedup: mergeWpMovies
// sudah membuang kembaran judul, jadi menilai dari hasil merge akan
// menyembunyikan SEMUA item idlix yang selamat — termasuk slug bersih
// (dark-web-2017, search-out-2020, ...) yang resolver zonafilm (D) bisa
// putar justru karena kembaran zonafilm-nya membuktikan film itu ada di
// zonafilm. Yang disembunyikan hanya film yang benar-benar tidak ada di
// sumber lain (tidak ada di lk21asia/layarkaca21/lk21official/zonafilm).
function nonIdlixTitleKeys(...lists) {
    const keys = new Set();
    for (const list of lists) {
        for (const m of list || []) {
            if (m.source === "idlix") continue;
            const k = _mergeTitleKey(m);
            if (k) keys.add(k);
        }
    }
    return keys;
}

// Sembunyikan item WP `idlix` yang TIDAK punya kembaran judul di daftar
// gabungan (idlix tidak punya resolver; film yang benar-benar hanya ada
// di idlix hampir pasti tidak bisa diputar — pencarian zonafilm by title
// tidak akan menemukannya). twinKeys = kunci dari nonIdlixTitleKeys
// (daftar gabungan SEBELUM dedup); kalau tidak diberikan, dihitung dari
// daftar itu sendiri. Item zonafilm / lk21official / HTML TIDAK disentuh.
// Kalau ragu (judul kosong / tidak bisa dinilai) -> KEEP.
function dropIdlixOnly(movies, twinKeys) {
    let twins = twinKeys;
    if (!twins) {
        twins = new Set();
        for (const m of movies || []) {
            if (m.source !== "idlix") {
                const k = _mergeTitleKey(m);
                if (k) twins.add(k);
            }
        }
    }
    return (movies || []).filter((m) => {
        if (m.source !== "idlix") return true;
        const k = _mergeTitleKey(m);
        if (!k) return true; // tidak bisa dinilai -> KEEP
        return twins.has(k);
    });
}

// Cari slug film dari judul via WP search (dipakai /play: slug mirror
// yang dikanonikalisasi kadang kehilangan tahun — mis. open-windows
// padahal slug aslinya open-windows-2014 — jadi cari slug benar via judul).
// Prioritas base: lk21official (slug playable) -> zonafilm -> idlix;
// base pertama yang mengembalikan hasil dipakai. Mengembalikan array
// slug kandidat (dedup, maks 3). Best-effort, timeout ~5 dtk.
async function wpSlugByTitle(title, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || 5000;
    const deadline = Date.now() + timeoutMs;
    const q = String(title || "").replace(/\s*\(\d{4}\)\s*$/, "").trim();
    if (!q) return [];
    const order = ["lk21official", "zonafilm", "idlix"];
    const bases = wpBases().sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
    const out = [];
    for (const b of bases) {
        const left = deadline - Date.now();
        if (left <= 500) break;
        try {
            const r = await fetch(`${b.base}wp-json/wp/v2/search?search=${encodeURIComponent(q)}&per_page=3`, {
                signal: AbortSignal.timeout(Math.min(4000, left)),
                headers: { "User-Agent": UA, "Referer": b.base },
            });
            if (!r.ok) continue;
            const j = await r.json();
            for (const x of j || []) {
                const url = x && x.url;
                if (!url) continue;
                const slug = String(url).split("/").filter(Boolean).pop();
                if (slug && !out.includes(slug)) out.push(slug);
            }
            if (out.length) break;
        } catch (e) { /* base berikut */ }
    }
    // Urutkan kandidat berdasarkan tahun (kalau diketahui): slug yang
    // tahunnya sama persis dulu, lalu tanpa tahun, lalu yang selisihnya
    // paling kecil. Mencegah kandidat film lain dengan judul sama tapi
    // tahun jauh (mis. The Green Inferno 1988 vs 2013) dicoba duluan.
    const y = parseInt((opts && opts.year) || "", 10);
    if (y) {
        const score = (s) => {
            const m = /-(\d{4})$/.exec(s);
            if (!m) return 1;
            const d = Math.abs(parseInt(m[1], 10) - y);
            return d === 0 ? 0 : 2 + d;
        };
        out.sort((a, b) => score(a) - score(b));
    }
    return out.slice(0, 3);
}


// Resolve poster untuk daftar slug via WP API (dipakai saat listing HTML
// tidak menyertakan gambar — mis. idlix.bar kategori "gang" yang text-only,
// tanpa <img> di item-nya, sehingga parseListing mengembalikan images "N/A").
// Mencoba tiap WP base (idlix dulu — sumber "N/A" paling umum); hanya slug
// yang belum ketemu yang dicoba di base berikutnya.
// Mengembalikan Map slug -> URL poster (hanya yang ketemu).
async function wpPostersBySlugs(slugs) {
    const uniq = [...new Set((slugs || []).filter((s) => s && s !== "N/A"))];
    const out = new Map();
    if (!uniq.length) return out;
    const bases = wpBases().sort((a, b) => (b.name === "idlix") - (a.name === "idlix"));
    for (const b of bases) {
        const missing = uniq.filter((s) => !out.has(s));
        if (!missing.length) break;
        const settled = await Promise.allSettled(missing.map(async (slug) => {
            try {
                const rows = await wpGetJson(`${b.base}wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}&_fields=slug,featured_media`);
                return rows && rows[0] ? rows[0] : null;
            } catch (e) { return null; }
        }));
        const found = [];
        for (const s of settled) if (s.status === "fulfilled" && s.value) found.push(s.value);
        if (!found.length) continue;
        const mediaMap = await wpMediaMap(b.base, found.map((p) => p.featured_media));
        for (const p of found) {
            if (out.has(p.slug)) continue;
            const url = p.featured_media && mediaMap.get(p.featured_media);
            if (url) out.set(p.slug, url);
        }
    }
    return out;
}

// ===== Resolver zonafilm (02 Des 2026, best-effort) =====
// Alur: cari post zonafilm (exact slug dulu, lalu WP search by title) ->
// halaman post (post_id + tab player) -> POST admin-ajax
// muvipro_player_content -> iframe embed -> ekstrak stream:
//   (a) vidhide (vidhidepre/vidhidevip): GET halaman embed, unpack packed
//       JS (Dean Edwards p.a.c.k.e.r, port dari probe9.py), ambil
//       links.hls2 (.m3u8). PRIORITAS: pola HLS standar.
//   (b) gdriveplayer (.to/.me): GET embed, dekripsi XOR blob atob dengan
//       key gdp37748c93390c6b (logika inline script embed — TERBUKTI
//       02 Des), dua mode: MP4BASE -> progressive MP4
//       redirect.gdrivecdn.work (res 720 bila MP4_720, else 360), atau
//       HLS relatif "hlsplaylist.php?...m3u8" (mode gdpNative, resolve
//       terhadap URL embed).
//       CATATAN: URL MP4 hasil dekripsi 404 dari IP server pada semua
//       varian (fresh embed, fresh timestamp, Referer/cookie) —
//       kemungkinan blokir IP datacenter seperti dramiyos-cdn; dari
//       HP/residential belum terverifikasi. Karena itu gdriveplayer
//       dicoba SETELAH vidhide (vidhide dulu supaya film yang punya
//       keduanya tidak kehilangan jalur HLS-nya).
// CATATAN UMUM: playlist .m3u8 vidhide JUGA tidak bisa di-fetch dari IP
// server (TLS handshake ditutup) — URL yang dikembalikan TIDAK di-cek
// hidupnya (isStreamAlive akan membuang URL yang mungkin jalan dari HP).
// /play 200 di sini = URL stream berhasil diekstrak, bukan bukti mutlak
// bisa diputar dari HP. Kembalikan null kalau tidak ketemu (caller lanjut
// ke jalur berikutnya / 404 normal). Timeout internal ~10 dtk.
// Mengembalikan { file, kind } ('hls' | 'mp4') atau null.

function _decryptGdp(html) {
    const m = /var k="([^"]+)",b=atob\("([\s\S]*?)"\)/.exec(html || "");
    if (!m) return null;
    const key = m[1];
    let buf;
    try { buf = Buffer.from(m[2].replace(/\\\//g, "/"), "base64"); } catch (e) { return null; }
    let out = "";
    for (let i = 0; i < buf.length; i++) out += String.fromCharCode(buf[i] ^ key.charCodeAt(i % key.length));
    return out;
}

// Validasi MP4 gdriveplayer sebelum dikembalikan ke /play (HLS-DEAD
// 03 Des 2026): Range GET bytes=0-1023 ke URL MP4 hasil dekripsi.
// - 404/410 -> MATI (file Google Drive dihapus / upstream 404) -> false,
//   pemanggil lanjut ke embed berikut, dan kalau semua habis /play 404
//   jujur — bukan 200-mati yang mengunci play-cache 2 jam.
// - 206/200 -> hidup -> true.
// - Status lain (403/5xx) atau error jaringan/timeout -> true (JANGAN
//   bunuh): bisa jadi blokir IP datacenter sementara / upstream blip,
//   sementara dari HP/residential URL yang sama mungkin masih jalan.
//   Yang kita bunuh hanya 404/410 yang terbukti dari sisi origin.
// Range GET ~0,3 dtk (1 KB, dibatalkan segera setelah status dibaca —
// jangan baca body: server yang mengabaikan Range bisa mengirim file
// utuh). Dipanggil HANYA untuk kind mp4 gdriveplayer; HLS gdpNative
// tidak divalidasi (tidak bisa di-fetch dari IP server) dan urutan
// _gdpStream TIDAK diubah (tanpa prefer-HLS).
async function _verifyMp4Alive(fileUrl, referer) {
    try {
        const r = await fetch(fileUrl, {
            signal: AbortSignal.timeout(3000),
            headers: {
                "Range": "bytes=0-1023",
                "Referer": referer || "https://gdriveplayer.to/",
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
            },
        });
        try { if (r.body) await r.body.cancel(); } catch (e) { /* abaikan */ }
        if (r.status === 404 || r.status === 410) return false;
        return true;
    } catch (e) { return true; }
}

function _gdpStream(decrypted, postUrl, embedUrl) {
    if (!decrypted) return null;
    const mp4 = /MP4BASE="([^"]*)"/.exec(decrypted);
    if (mp4 && mp4[1]) {
        const res720 = /MP4_720\s*=\s*true/.test(decrypted);
        const base = mp4[1].replace(/\\\//g, "/");
        const file = "https:" + base + "&t=" + Date.now() + "&ref=" + encodeURI(postUrl || "") + "&res=" + (res720 ? "720" : "360");
        return { file: file, kind: "mp4" };
    }
    // Mode HLS (gdpNative): HLS = path relatif "hlsplaylist.php?s=...&
    // idhls=....m3u8" — resolve terhadap URL halaman embed.
    const hls = /HLS="([^"]+)"/.exec(decrypted);
    if (hls && hls[1]) {
        try {
            const file = new URL(hls[1].replace(/\\\//g, "/"), embedUrl || "https://gdriveplayer.to/").toString();
            if (/\.m3u8/i.test(file) || /hlsplaylist/i.test(file)) return { file: file, kind: "hls" };
        } catch (e) { /* bukan URL valid */ }
    }
    return null;
}

// Apakah judul hit pencarian WP sama dengan judul yang dicari, sesudah
// normalisasi (abaikan tahun, tanda baca/apostrof, dan kata SEO)? Dipakai
// zonafilmStream agar pencarian by title tidak mengembalikan film lain
// yang kebetulan mengandung kata kunci (mis. "Dark Web: Cicada 3301"
// untuk "Dark Web", atau "Unfriended: Dark Web" untuk "Dark Web").
function _titleMatch(hitTitle, q) {
    const seo = new Set(["download", "film", "nonton", "streaming", "sub", "indo", "indonesia", "subtitle", "full", "movie", "bluray", "web", "dl", "batch"]);
    const norm = (s) => String(s || "").toLowerCase()
        .replace(/['\u2019`]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .split(" ").filter(Boolean)
        .filter((w) => !seo.has(w) && !/^\d{4}$/.test(w));
    const a = norm(q), b = norm(hitTitle);
    return a.length > 0 && a.length === b.length && a.every((w, i) => w === b[i]);
}
async function zonafilmStream(title, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || 10000;
    const deadline = Date.now() + timeoutMs;
    const left = () => deadline - Date.now();
    try {
        const bases = wpBases();
        const zf = bases.find((b) => b.name === "zonafilm");
        if (!zf) return null;
        const base = zf.base;
        const q = String(title || "").trim();
        const slug = String((opts && opts.slug) || "").trim();
        if (!q && !slug) return null;
        const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
        const get = async (url, referer, ms) => {
            const t = Math.max(500, Math.min(ms || 8000, left()));
            if (t <= 500) throw new Error("zonafilm timeout");
            const r = await fetch(url, { signal: AbortSignal.timeout(t), headers: { "User-Agent": UA, "Referer": referer || base } });
            if (!r.ok) throw new Error("http " + r.status);
            return r.text();
        };
        // (1) Kandidat post: exact slug dulu (slug mirror listing memang
        // slug post zonafilm), lalu varian slug mirror SEO, lalu WP search
        // by title.
        let hits = [];
        if (slug) {
            try {
                const j = JSON.parse(await get(`${base}wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}&_fields=id,slug,link`, base, 5000));
                if (Array.isArray(j)) for (const p of j) if (p && p.link) hits.push({ id: p.id, url: p.link });
            } catch (e) { /* lanjut ke varian mirror */ }
        }
        if (!hits.length && slug) {
            // Varian slug mirror SEO: slug bersih kadang tidak ada di
            // zonafilm sementara varian mirror-nya ada (mis. dont-click-2020
            // vs dont-click-2020-sub-indo-full-movie — pencarian by title
            // gagal karena apostrof "Don't Click"). Paralel, posts?slug cepat.
            const variants = [];
            for (const suf of ["-sub-indo-full-movie", "-sub-indo", "-subtitle-indonesia-full-movie", "-subtitle-indonesia"]) {
                variants.push(slug + suf, "download-film-" + slug + suf);
            }
            try {
                const res = await Promise.all(variants.map(async (v) => {
                    try {
                        const j = JSON.parse(await get(`${base}wp-json/wp/v2/posts?slug=${encodeURIComponent(v)}&_fields=id,slug,link`, base, 4000));
                        return Array.isArray(j) ? j : [];
                    } catch (e) { return []; }
                }));
                for (const arr of res) for (const p of arr) if (p && p.link) hits.push({ id: p.id, url: p.link });
            } catch (e) { /* lanjut ke search by title */ }
        }
        if (!hits.length && q) {
            try {
                const j = JSON.parse(await get(`${base}wp-json/wp/v2/search?search=${encodeURIComponent(q)}&per_page=5`, base, 5000));
                // Hanya terima hit yang JUDULNYA cocok dengan yang dicari
                // (02 Des): pencarian WP sering mengembalikan film lain yang
                // judulnya mengandung kata kunci (mis. "Dark Web: Cicada
                // 3301" untuk "Dark Web") — memutar embed-nya berarti
                // memutar FILM YANG SALAH. _titleMatch menolaknya.
                if (Array.isArray(j)) hits = j.filter((x) => x && x.url && _titleMatch(x.title, q));
            } catch (e) { return null; }
        }
        for (const hit of hits.slice(0, 2)) {
            if (left() <= 1000) return null;
            try {
                // (2) Halaman post -> post_id + tab player.
                const html = await get(hit.url, base, 8000);
                let pid = null;
                const pm = /muvipro_player_content_id[^>]*?data-id="(\d+)"/.exec(html)
                    || /data-id="(\d+)"/.exec(html);
                if (pm) pid = pm[1];
                if (!pid && hit.id) pid = String(hit.id);
                if (!pid) continue;
                const tabs = [];
                const tabRe = /href="#(p\d+)"/g;
                let tm;
                while ((tm = tabRe.exec(html))) if (!tabs.includes(tm[1])) tabs.push(tm[1]);
                if (!tabs.length) tabs.push("p1");
                // (3) admin-ajax per tab -> kumpulkan SEMUA iframe src dulu
                // (supaya vidhide bisa diprioritaskan atas gdriveplayer
                // tanpa tergantung urutan tab). Tab diambil PARALEL
                // (02 Des: sekuensial 6 tab ~2-4 dtk, paralel ~0,5 dtk).
                const frags = await Promise.all(tabs.map(async (tab) => {
                    try {
                        const t = Math.max(500, Math.min(8000, left()));
                        if (t <= 500) return "";
                        const r = await fetch(`${base}wp-admin/admin-ajax.php`, {
                            signal: AbortSignal.timeout(t),
                            method: "POST",
                            headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "Referer": hit.url, "User-Agent": UA },
                            body: "action=muvipro_player_content&tab=" + encodeURIComponent(tab) + "&post_id=" + encodeURIComponent(pid),
                        });
                        if (!r.ok) return "";
                        return await r.text();
                    } catch (e) { return ""; }
                }));
                const iframes = [];
                for (const frag of frags) {
                    const imRe = /<iframe[^>]+src="([^"]+)"/g;
                    let im;
                    while ((im = imRe.exec(frag))) iframes.push(im[1]);
                    if (!iframes.length) {
                        const u0 = /https?:\/\/[^"'\s<>]+/.exec(frag);
                        if (u0) iframes.push(u0[0]);
                    }
                }
                // (4a) Embed vidhide -> unpack -> .m3u8 (prioritas).
                for (const src of iframes) {
                    if (left() <= 1000) return null;
                    if (!/vidhide\w*\.com\/v\//i.test(src)) continue;
                    try {
                        const emb = await get(src, hit.url, 8000);
                        const unpacked = _unpackPacker(emb);
                        const m3u8 = _extractM3u8(unpacked) || _extractM3u8(emb);
                        if (m3u8) return { file: m3u8, kind: "hls" };
                    } catch (e) { /* embed mati — coba embed berikut */ }
                }
                // (4c) Embed byse (byselapuix/bysesayeveum) -> tokenized
                // .m3u8 via byseResolve (PoW/captcha). Dicoba SETELAH
                // vidhide (lebih cepat) tapi SEBELUM gdriveplayer -
                // gdriveplayer 100% mati di audit 02 Des (38/38 502),
                // dan banyak post zonafilm hanya punya byse sebagai
                // satu-satunya sumber hidup (mis. the-legend-of-the-
                // cat-demon-2024). Anggaran PoW dibatasi sisa waktu
                // zonafilm supaya tidak makan jatah race 30 dtk di route.
                for (const src of iframes) {
                    if (left() <= 1000) return null;
                    if (!/byse\w*\.com\/e\//i.test(src)) continue;
                    try {
                        const budget = Math.max(3000, Math.min(20000, left() - 2000));
                        const r = await byseResolve(src, hit.url, { powBudgetMs: budget });
                        if (r && r.hls) return { file: r.hls, kind: "hls", provider: "byse" };
                    } catch (e) { /* embed mati/PoW gagal - coba embed berikut */ }
                }
                // (4d) Embed streamtape (3 Des 2026, draft Muse): MP4 progresif
                // via get_video (regex div botlink/ideoolink/robotlink). Setelah
                // byse, SEBELUM gdriveplayer (gdriveplayer sering mengembalikan
                // URL mati dan men-short-circuit). kind:"mp4" WAJIB eksplisit —
                // streamKind() salah kira 'hls' karena URL get_video tidak
                // mengandung .mp4. Jangan warmPlayCache: token kedaluwarsa.
                for (const src of iframes) {
                    if (left() <= 1000) return null;
                    if (!streamtapeEmbedInfo(src)) continue;
                    try {
                        const r = await streamtapeResolve(src.startsWith("//") ? "https:" + src : src, hit.url, { verify: "soft" });
                        if (r && r.file) return { file: r.file, kind: "mp4", provider: r.provider, label: r.label, title: r.title, expiresAt: r.expiresAt, verified: r.verified };
                    } catch (e) { /* embed mati/ekstraksi gagal - coba embed berikut */ }
                }
                // (4b) Embed gdriveplayer -> dekripsi XOR -> MP4.
                // MP4 Divalidasi dulu (Range GET): yang 404 dibuang supaya
                // tidak men-short-circuit rantai berikut dengan 200-mati.
                for (const src of iframes) {
                    if (left() <= 1000) return null;
                    if (!/gdriveplayer\.(to|me|io)\/embed2\.php/i.test(src)) continue;
                    try {
                        const full = src.startsWith("//") ? "https:" + src : src;
                        // gdriveplayer.me/.io bermasalah dari IP server —
                        // token link yang sama berlaku di .to (terbukti
                        // 02 Des: 200 + var k=), jadi pakai .to saja.
                        const fullTo = full.replace(/^https:\/\/gdriveplayer\.(me|io)\//i, "https://gdriveplayer.to/");
                        const emb = await get(fullTo, hit.url, 8000);
                        const s = _gdpStream(_decryptGdp(emb), hit.url, fullTo);
                        if (!s) continue;
                        if (s.kind === "mp4" && !(await _verifyMp4Alive(s.file, hit.url))) continue;
                        if (s) return s;
                    } catch (e) { /* embed mati — coba embed berikut */ }
                }
            } catch (e) { /* coba kandidat post berikut */ }
        }
        return null;
    } catch (e) { return null; }
}
function _unpackPacker(body) {
    const m = /eval\(function\(p,a,c,k,e,d\)\{.*?\}\('(.*?)',(\d+),(\d+),'(.*?)'\.split/s.exec(body || "");
    if (!m) return null;
    let p = m[1];
    const a = parseInt(m[2], 10), c = parseInt(m[3], 10);
    const k = m[4].split("|");
    const digits = "0123456789abcdefghijklmnopqrstuvwxyz";
    const b36 = (n) => {
        if (n === 0) return "0";
        let s = "";
        while (n > 0) { s = digits[n % a] + s; n = Math.floor(n / a); }
        return s;
    };
    for (let i = c - 1; i >= 0; i--) {
        if (i < k.length && k[i]) {
            // Replacer function: isi k[i] bisa mengandung `$` (URL) —
            // jangan sampai ditafsir sebagai pola $&/$' oleh replace.
            const re = new RegExp("\\b" + b36(i) + "\\b", "g");
            const val = k[i];
            p = p.replace(re, () => val);
        }
    }
    return p;
}


function _extractM3u8(text) {
    if (!text) return null;
    const urls = [...String(text).matchAll(/https?:\/\/[^"'\\\s<>]+/g)].map((m) => m[0]);
    return urls.find((u) => /\.m3u8(\?|$)/i.test(u) && /hls2/i.test(u))
        || urls.find((u) => /\.m3u8(\?|$)/i.test(u))
        || null;
}

module.exports = {
    wpBases, wpLatest, wpSearch, wpByCategory, wpByYear, mergeWpMovies, wpPostersBySlugs,
    wpTitleBySlug, cleanTitle, dropIdlixOnly, nonIdlixTitleKeys, wpSlugByTitle, zonafilmStream,
    _titleMatch, _verifyMp4Alive,
};
