// DRAFT — BUKAN file live, JANGAN deploy langsung.
// Perbaikan banjir curl Zona Cinema (insiden 3 Des 2026 ~10:56 WIB:
// 1.170 proses curl, event loop macet, restart 11:14 WIB).
// Basis: scrapper/fetcher.js md5 80822e34a72763f040a1c82cb54a4c77
// (identik di zona-cinema-repo / zona-cinema-live / zona-cinema-push).
// Perubahan HANYA: curl yang kalah race kini di-KILL (SIGKILL) begitu ada
// pemenang / fast-404, bukan dibiarkan hidup sampai timeout 12 dtk.
// Perilaku lain tidak berubah: race, timeout, fast-404, maskProxy, prioritas
// proxy pemenang. Perlu cross-review Hermes sebelum commit/deploy (aturan
// kerja bersama), lalu deploy ke kedua VM + push GitHub (gabung batch
// approval yang sudah menunggu, atau approval baru — tanya Bos).
const { execFile } = require("child_process");
require("dotenv").config();

/* ==== FETCHER Cloudflare-aware (curl + RACE paralel) ====
   IP server/Vercel diblokir Cloudflare lk21 → wajib lewat proxy residensial.
   Pendekatan lama: mencoba proxy SATU-SATU (25s per proxy) → request bisa
   >100s dan mati di batas waktu Vercel.
   Solusi: RACE — semua jalur (direct + beberapa proxy) ditembak BERSAMAAN
   dengan timeout pendek; yang pertama sukses (HTTP 200, bukan halaman
   challenge) langsung dipakai, sisanya dibiarkan. Hasilnya <15s.
   PERBAIKAN 2026-12-03: "sisanya dibiarkan" adalah sumber banjir curl —
   tiap ambil() meninggalkan s.d. 12 curl yatim yang hidup penuh 12 dtk,
   dan satu /play dingin memicu 3-6 ambil() paralel (3 base + rantai stub +
   gdframe) = puluhan curl; ~15 /play dingin bersamaan ≈ 1.170 curl.
   Sekarang curl yang kalah langsung di-KILL saat race selesai. */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const TIMEOUT_MS = parseInt(process.env.FETCH_TIMEOUT_MS || "12000", 10);
const MAKS_BERSAMAAN = parseInt(process.env.FETCH_MAKS_BERSAMAAN || "12", 10);

let daftarProxy = [];
try {
    if (process.env.PROXY_LIST) {
        daftarProxy = process.env.PROXY_LIST.split(",").map(s => s.trim()).filter(Boolean);
    } else if (process.env.PROXY_FILE) {
        daftarProxy = require("fs").readFileSync(process.env.PROXY_FILE, "utf8")
            .split("\n").map(s => s.trim()).filter(Boolean);
    }
} catch (e) { daftarProxy = []; }

/* Samarkan URL proxy di pesan error — URL proxy berisi kredensial
   (http://user:pass@host:port) dan TIDAK BOLEH bocor ke respons API.
   Tampilkan hanya host:port (tanpa userinfo). */
function maskProxy(proxy) {
    if (!proxy) return "direct";
    try {
        const u = new URL(proxy);
        return u.host;
    } catch (e) { return "proxy"; }
}

/* Urutkan acak supaya tiap request mencoba kombinasi proxy berbeda */
function acak(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

function isChallenge(body) {
    const cek = (body || "").slice(0, 3000);
    return /just a moment|tunggu sebentar|cf-chl|challenge-platform|one moment, please|window\.location\.reload\(\);/i.test(cek);
}

/* Clearance "One moment, please..." openresty (9 Des 2026): layarkaca21.city
   kini menyajikan challenge JS obfuscated (bukan CF klasik) untuk direct +
   sebagian besar proxy — 16x 404 judul sama & resolve /play lambat (alert
   Muse 8 Des). Cookie wssplashchk dari solver chromium (patchright/playwright)
   membuat request langsung lolos. Cookie dikirim via env LK21_CITY_CLEARANCE
   (JSON format solver: {userAgent, cookies:[{name,value,domain,path}]}),
   TIDAK di-commit — diset sebagai env di host/Netlify. */
let cityClearance = null;
try {
    if (process.env.LK21_CITY_CLEARANCE) {
        cityClearance = JSON.parse(process.env.LK21_CITY_CLEARANCE);
    }
} catch (e) { cityClearance = null; }

function isCityHost(url) {
    try { return /(^|\.)layarkaca21\.city$/i.test(new URL(url).hostname); }
    catch (e) { return false; }
}

function cityCookieHeader() {
    if (!cityClearance || !Array.isArray(cityClearance.cookies)) return null;
    const pairs = cityClearance.cookies
        .filter((c) => c && c.name && c.value !== undefined && /layarkaca21\.city/i.test(c.domain || ""))
        .map((c) => c.name + "=" + c.value);
    return pairs.length ? pairs.join("; ") : null;
}

/* curl 1x → { done, kill }. done = Promise<{ status, body }>.
   kill() = SIGKILL ke proses curl-nya (dipakai pemenang race untuk
   mematikan curl yang kalah; aman dipanggil berkali-kali / setelah selesai). */
// Tahap 3 (17 Des 2026): jalur direct pakai fetch pooled keep-alive
// (undici bawaan Node) dulu; 403/503/challenge -> fallback curl lama.
// Jalur proxy tetap curl (butuh -x + fingerprint).
async function fetchDirect(url) {
    const headers = { "User-Agent": UA, "Accept-Language": "id-ID,id;q=0.9,en;q=0.8", "X-Requested-With": "XMLHttpRequest", "Referer": "https://tv12.lk21official.cc/" };
    if (isCityHost(url)) { const ck = cityCookieHeader(); if (ck) headers.Cookie = ck; }
    const r = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { status: r.status, body: await r.text() };
}
function curlOnce(url, proxy) {
    if (!proxy) {
        let settled = false;
        const done = (async () => {
            try {
                const out = await fetchDirect(url);
                if (out.status === 403 || out.status === 503 || isChallenge(out.body)) throw new Error("fallback curl");
                settled = true; return out;
            } catch (e) {
                const c = curlSpawn(url, proxy);
                try { return await c.done; } finally { settled = true; }
            }
        })();
        return { done, kill() {} };
    }
    return curlSpawn(url, proxy);
}
function curlSpawn(url, proxy) {
    let child = null;
    let settled = false;
    const done = new Promise((resolve, reject) => {
        const args = [
            "-s", "-L", "--max-redirs", "4",
            "-m", String(Math.ceil(TIMEOUT_MS / 1000)),
            "-w", "\n__CURL_CODE__%{http_code}",
            "-H", "User-Agent: " + UA,
            "-H", "Accept-Language: id-ID,id;q=0.9,en;q=0.8",
            "-H", "X-Requested-With: XMLHttpRequest",
            "-H", "Referer: https://tv12.lk21official.cc/",
        ];
        if (proxy) args.unshift("-x", proxy);
        // Cookie clearance layarkaca21.city (challenge openresty) — dikirim
        // juga walau lewat proxy, supaya jalur proxy tidak lagi balik challenge.
        if (isCityHost(url)) {
            const ck = cityCookieHeader();
            if (ck) { args.push("-H", "Cookie: " + ck); }
        }
        args.push(url);
        child = execFile("curl", args, { maxBuffer: 20 * 1024 * 1024, timeout: TIMEOUT_MS + 3000 }, (err, stdout) => {
            settled = true;
            if (err && !stdout) return reject(err);
            const idx = stdout.lastIndexOf("__CURL_CODE__");
            if (idx < 0) return reject(new Error("curl: output tidak terbaca"));
            const m = /(\d{3})\s*$/.exec(stdout.slice(idx));
            const status = m ? parseInt(m[1], 10) : 0;
            const body = stdout.slice(0, idx).replace(/\n$/, "");
            resolve({ status, body });
        });
    });
    return {
        done,
        kill() {
            try { if (child && !settled) child.kill("SIGKILL"); } catch (e) { /* sudah mati */ }
        },
    };
}

/* Race semua jalur; resolve pada pemenang pertama, reject kalau semua gagal.
   Curl yang kalah langsung di-kill saat race selesai (pemenang / fast-404 /
   semua gagal) supaya tidak menumpuk jadi ribuan proses. */
async function ambil(url) {
    /* Normalisasi: buang trailing slash (kecuali root) — /latest/ -> /latest
       menghindari 301 http<->https yang memicu challenge */
    try {
        const u = new URL(url);
        if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
            u.pathname = u.pathname.slice(0, -1);
            url = u.toString();
        }
    } catch (e) {}
    const jalur = [null, ...acak(daftarProxy).slice(0, MAKS_BERSAMAAN)];

    return new Promise((resolve, reject) => {
        let selesai = false;
        let gagal = 0;
        const total = jalur.length;
        const catat = [];
        const racers = [];
        // Hedged (17 Des 2026): direct duluan, proxy menyusul setelah
        // 700ms kalau direct belum menang — happy-path tanpa spawn curl.
        const startRacer = (proxy) => {
            const racer = { proxy, ...curlOnce(url, proxy) };
            racers.push(racer);
            attach(racer);
        };

        const bunuhYangKalah = () => { for (const r of racers) r.kill(); };

        const attach = (racer) => {
            const proxy = racer.proxy;
            racer.done.then((r) => {
                if (selesai) return;
                if (r.status === 200 && !isChallenge(r.body)) {
                    selesai = true;
                    bunuhYangKalah();
                    /* proxy pemenang didahulukan untuk request berikutnya */
                    if (proxy) {
                        daftarProxy = [proxy, ...daftarProxy.filter(p => p !== proxy)];
                    }
                    resolve({ status: r.status, data: r.body, proxy: proxy || "direct" });
                } else if (r.status === 404 && !isChallenge(r.body) && (r.body || "").trim().length > 0) {
                    /* 404 definitif dari origin (bukan challenge, body ada):
                       halaman memang tidak ada. Jangan tunggu proxy lambat
                       (curl -m 12 dtk) — gagal cepat. Aman: 404 adalah
                       keputusan konten origin, bukan blokir per-IP (blokir
                       CF = 403/challenge, bukan 404). */
                    selesai = true;
                    bunuhYangKalah();
                    const e = new Error("404 untuk " + url);
                    e.status = 404;
                    reject(e);
                } else {
                    gagal++;
                    catat.push(maskProxy(proxy) + "=" + r.status);
                    if (gagal === total) {
                        const e = new Error("Semua jalur gagal (" + catat.join(",") + ") untuk " + url);
                        e.status = 502;
                        reject(e);
                    }
                }
            }).catch(() => {
                if (selesai) return;
                gagal++;
                if (gagal === total) {
                    const e = new Error("Semua jalur gagal (timeout/error) untuk " + url);
                    e.status = 502;
                    reject(e);
                }
            });
        };
        startRacer(null);
        setTimeout(() => { if (!selesai) jalur.slice(1).forEach(startRacer); }, 700);
    });
}

module.exports = { ambil, UA };
