"use strict";
// title.js — pembersih judul film/series Zona Cinema (dipakai server + scrapper).
// Masalah: sebagian judul tampil sebagai slug mentah di web, mis.
// "download-film-my-true-friend-sub-indo-full-movie" atau berawalan
// "Permalink to: ...". Fungsi ini mengembalikan judul asli yang bersih
// kalau tersedia, atau membersihkan slug jadi judul yang wajar.
//
// Aturan:
//  1. Hapus tag HTML + entity umum, rapikan spasi.
//  2. Hapus prefix "Permalink to:" / "Permalink ke:".
//  3. Kalau judul kosong / sama dengan slug / berbentuk slug (huruf kecil
//     + dash, tanpa spasi), turunkan judul dari slug: buang prefix SEO
//     (download-film-, nonton-, streaming-), buang suffix SEO
//     (-sub-indo-full-movie, -sub-indo, -full-movie, -nonton-streaming,
//     -bluray, -web-dl), tahun di akhir slug (-2012) jadi " (2012)",
//     ganti "-" jadi spasi, lalu title-case.
function cleanTitle(raw, slug) {
    let t = String(raw || "")
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&#0*39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    t = t.replace(/^Permalink\s+(to|ke):\s*/i, "").trim();
    const sluggy =
        !t ||
        t === "N/A" ||
        (slug && t === slug) ||
        (!/\s/.test(t) && /^[a-z0-9]+(-[a-z0-9]+)+$/.test(t));
    if (sluggy && slug) {
        let s = String(slug);
        s = s.replace(/^download-film-/i, "");
        s = s.replace(/^nonton-/i, "");
        s = s.replace(/^streaming-/i, "");
        s = s.replace(/-nonton-streaming$/i, "");
        s = s.replace(/-sub-indo-full-movie$/i, "");
        s = s.replace(/-sub-indo$/i, "");
        s = s.replace(/-full-movie$/i, "");
        s = s.replace(/-bluray$/i, "");
        s = s.replace(/-web-dl$/i, "");
        s = s.replace(/-(\d{4})$/, " ($1)");
        s = s.replace(/-/g, " ").replace(/\s+/g, " ").trim();
        t = s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
    }
    return t;
}

// canonicalSlug(slug) — buang prefix/suffix SEO dari slug mirror supaya
// /play bisa resolve ke slug bersih yang (kemungkinan) punya player
// (mis. "download-film-hacker-2019-sub-indo" -> "hacker-2019").
// Ulangi sampai stabil: slug mirror nyata menumpuk junk di kedua ujung,
// mis. "searching-sub-indo-download-film-nonton-streaming" -> "searching"
// atau "download-film-china-reborn-2018-full-movie-sub-indo" ->
// "china-reborn-2018". Idempotent: canonical(canonical(s)) === canonical(s).
// Dipakai /play: coba canonical dulu, gagal -> fallback ke slug asli.
// SLUG_ALIASES — remap eksplisit slug katalog yang RUSAK ke slug bersih
// yang punya player (04 Des 2026, sapuan P0). Dipakai canonicalSlug di
// bawah, jadi /play otomatis mencoba slug bersih dulu (resolveMoviePlay
// sudah mencoba canonical sebelum fallback ke slug asli).
// Kunci ditulis dalam bentuk TER-DECODE (· U+00B7): Express men-decode
// %c2%b7 di req.params, sementara katalog menyimpan bentuk %-encoded —
// pencocokan mencoba bentuk mentah DAN bentuk decodeURIComponent,
// jadi kedua bentuk tertangani. Tambah entri baru 1 baris per slug;
// JANGAN taruh logika umum di sini (satu slug rusak != pola).
const SLUG_ALIASES = {
    // sorcerer-heavenly-master-%c2%b7-dark-hades-2025: slug katalog
    // mengandung titik tengah (·); lk21asia hanya punya halaman untuk
    // slug bersih (pid 8783, p1 vidara HEAD 200 — terverifikasi live
    // dari VM 04 Des 2026). Slug tanpa tahun juga mengandung ·, jadi
    // bukan target yang benar.
    "sorcerer-heavenly-master-·-dark-hades-2025": "sorcerer-heavenly-master-dark-hades-2025",
};
function canonicalSlug(slug) {
    let s = String(slug || "");
    // Remap eksplisit dulu (mentah + ter-decode); kalau kena, langsung
    // kembalikan — tidak perlu stripping SEO di atasnya.
    if (SLUG_ALIASES[s]) return SLUG_ALIASES[s];
    try {
        const d = decodeURIComponent(s);
        if (d !== s && SLUG_ALIASES[d]) return SLUG_ALIASES[d];
    } catch (e) { /* slug bukan %-encoded yang valid — lanjut biasa */ }
    const prefixes = [/^download-film-/i, /^download-/i, /^nonton-/i, /^streaming-/i];
    const suffixes = [
        /-sub-indo-full-movie$/i, /-sub-indonesia-full-movie$/i,
        /-subtitle-indonesia-full-movie$/i, /-subtitle-indonesia$/i,
        /-sub-indonesia$/i, /-sub-indo$/i, /-full-movie$/i,
        /-nonton-streaming$/i, /-download-film$/i, /-download$/i,
        /-streaming$/i, /-nonton$/i, /-bluray$/i, /-web-dl$/i,
    ];
    for (let i = 0; i < 8; i++) {
        const before = s;
        for (const re of prefixes) s = s.replace(re, "");
        for (const re of suffixes) s = s.replace(re, "");
        if (s === before) break;
    }
    return s;
}

module.exports = { cleanTitle, canonicalSlug };
