// byse.js — resolver untuk embed bysesayeveum.com (platform "byse").
// Reverse-engineering 28 Nov 2026, TERBUKTI ujung-ke-ujung 2 film
// (desperada-2026 + dont-do-it-with-my-wife-2026; master+variant+segmen .ts 200).
// Alur: POST /api/videos/<code>/embed/captcha -> PoW (hash CUSTOM gr,
//   BUKAN SHA-256 standar) -> POST .../captcha/verify -> token (1800 dtk,
//   di-cache + dipakai ulang) -> POST .../embed/playback
//   (body {"fingerprint":{}} + header X-Captcha-Token)
//   -> dekripsi AES-256-GCM (key parts by version) -> sources[0] = HLS master.
// Dipakai sebagai SATU JALUR LAGI di /play + /stream, setelah
// sharer/vidara/gdframe gagal, atau untuk film yang embed-nya bysesayeveum.
// JANGAN ganti resolver yang sudah ada.
//
// UPDATE 02 Des 2026 — difficulty PoW naik 16 -> 24 (server byse).
// Solver sekuensial ~123k hash/dtk butuh ~136 dtk (ekspektasi) untuk diff 24,
// jauh di atas deadline /play 30 dtk -> resolver "hilang" (selalu timeout).
// Perbaikan: (1) solver PARALEL via worker_threads (4 vCPU, ~4x);
// (2) cache token PERSISTEN di file (.byse-tokens.json) supaya token
// selamat dari restart + bisa di-pre-warm; (3) byseResolve memakai cache
// file dulu, baru solve paralel sebagai fallback.
"use strict";

const fs = require("fs");
const path = require("path");
let Worker = null;
try { ({ Worker } = require("worker_threads")); } catch (e) { Worker = null; }

// ---------------------------------------------------------------------------
// PoW: hash custom "gr" + solver "Er" (port dari pow-DEJGtdh2.js bundle).
// Hash-nya BUKAN SHA-256 standar meski algorithm menyebut
// "sha256-leading-zero-bits": state awal = 4 konstanta awal SHA-256, lalu
// mixing ARX + array state 512 word + 2 ronde shuffle, output 8 word.
// Solver memakai kode ASLI ini (bukan crypto.createHash('sha256')).
// Terbukti: nonce fa640448b16fe7c95b70677fe998d7d7 diff 16 -> "86091" (707 ms).
// ---------------------------------------------------------------------------
const POW_BE = 512;            // ukuran array state gr
const POW_LT = POW_BE - 1;     // mask indeks (511)
const POW_DR = 2;              // ronde shuffle gr
const POW_LR = 2654435761;     // 0x9E3779B1
const POW_HR = 2246822519;     // 0x85EBCA6B
const _rotl = (t, e) => (t << e | t >>> (32 - e)) >>> 0;
const _imul = (t, e) => Math.imul(t, e) >>> 0;

function _ye(t) {
    t[0] = t[0] + t[1] >>> 0, t[3] = _rotl(t[3] ^ t[0], 16), t[2] = t[2] + t[3] >>> 0, t[1] = _rotl(t[1] ^ t[2], 12),
    t[0] = t[0] + t[1] >>> 0, t[3] = _rotl(t[3] ^ t[0], 8), t[2] = t[2] + t[3] >>> 0, t[1] = _rotl(t[1] ^ t[2], 7);
}

function _gr(t) {
    const e = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762]);
    for (let i = 0; i < t.length; i++) e[0] = e[0] + t[i] >>> 0, e[0] = _rotl(e[0], 7), _ye(e);
    for (let i = 0; i < 8; i++) _ye(e);
    const r = new Uint32Array(POW_BE);
    for (let i = 0; i < POW_BE; i++) _ye(e), r[i] = (e[0] ^ e[2]) >>> 0;
    for (let i = 0; i < POW_DR; i++) for (let s = 0; s < POW_BE; s++) {
        const a = r[s] & POW_LT;
        let c = r[s] + r[a] >>> 0;
        c = _rotl(c, 13), c = (c ^ _imul(r[s + 1 & POW_LT], POW_LR)) >>> 0, r[s] = c, e[0] = (e[0] ^ c) >>> 0, _ye(e);
    }
    const n = new Uint32Array(8), o = POW_BE / 8;
    for (let i = 0; i < 8; i++) {
        _ye(e);
        let s = e[0];
        const a = i * o;
        for (let c = 0; c < o; c++) {
            const d = r[a + c];
            s = s + d >>> 0, s = _rotl(s, 5), s = (s ^ _imul(d, POW_HR)) >>> 0;
        }
        n[i] = (s ^ e[2]) >>> 0;
    }
    return n;
}

function _wr(t) {
    let e = 0;
    for (let r = 0; r < t.length; r++) {
        const n = t[r];
        if (n === 0) { e += 32; continue; }
        return e + Math.clz32(n);
    }
    return e;
}

function _yr(t) {
    const e = new Uint8Array(t.length);
    for (let r = 0; r < t.length; r++) e[r] = t.charCodeAt(r) & 255;
    return e;
}

const _yield = () => new Promise((t) => { setTimeout(t, 0); });

// ---------------------------------------------------------------------------
// Solver WASM (04 Des 2026) — AssemblyScript port of _gr (byse-pow.wasm).
// Dipakai sebagai fast path di _solvePow + solvePowParallel; SEMUA pemakaian
// fail-safe: loader dimuat malas, .wasm hilang/korup/nonaktif -> jalur JS
// lama jalan tanpa perubahan perilaku. Mesin yang menyelesaikan solve
// terakhir dicatat di _powLastEngine ("wasm"|"js") + di-log per solve.
// ---------------------------------------------------------------------------
let _powWasmMod = null; // cached require("./byse-pow-wasm") atau false
let _powLastEngine = null;
function _loadPowWasmModule() {
    if (_powWasmMod !== null) return _powWasmMod;
    try { _powWasmMod = require("./byse-pow-wasm"); }
    catch (e) { _powWasmMod = false; }
    return _powWasmMod;
}
function getPowEngine() { return _powLastEngine; }

// Cari counter s sehingga hash(nonce + ":" + s) punya leading zero bits
// >= difficulty. Mengembalikan String(s), atau null kalau budget habis.
// Batch 1024 + yield antar batch supaya event loop tidak terblokir lama.
// Fast path WASM: satu panggilan solve_range per batch (urutan s naik,
// sama dengan loop JS — solusi yang ditemukan IDENTIK dengan loop JS).
// Kalau WASM gagal di tengah jalan, batch itu diulang loop JS dari s yang
// sama (solve_range atomik: gagal -> tidak ada kandidat yang terlewat).
async function _solvePow(nonce, difficulty, budgetMs) {
    if (difficulty <= 0) return "0";
    const budget = budgetMs || 20000;
    const prefix = nonce + ":";
    const start = Date.now();
    let s = 0;
    const batch = 1024;
    const wasmMod = _loadPowWasmModule();
    let wasmOn = !!wasmMod;
    for (;;) {
        if (wasmOn) {
            let r = -1;
            try { r = wasmMod.solveRangeWasm(prefix, s, 1, difficulty, batch); }
            catch (e) { wasmOn = false; }
            if (wasmOn) {
                if (r !== -1) { _powLastEngine = "wasm"; return String(r >>> 0); }
                s += batch;
            }
        }
        if (!wasmOn) {
            for (let c = 0; c < batch; c++) {
                const d = _gr(_yr(prefix + s));
                if (_wr(d) >= difficulty) { _powLastEngine = "js"; return String(s); }
                s++;
            }
        }
        if (Date.now() - start > budget) return null;
        await _yield();
    }
}

// ---------------------------------------------------------------------------
// Solver PARALEL via worker_threads (02 Des 2026, difficulty 24).
// Bagi ruang counter ke N worker (worker w mencari s = w, w+N, w+2N, ...).
// Worker pertama yang menemukan solusi menang; sisanya dimatikan.
// Mengembalikan String(solusi) atau null kalau semua worker kehabisan budget.
// Fallback ke _solvePow sekuensial kalau worker_threads tidak tersedia.
// ---------------------------------------------------------------------------
async function solvePowParallel(nonce, difficulty, budgetMs, numWorkers) {
    if (difficulty <= 0) return "0";
    if (!Worker) return _solvePow(nonce, difficulty, budgetMs);
    const budget = budgetMs || 20000;
    const n = Math.max(1, Math.min(8, numWorkers || 4));
    // Worker WASM dulu (protokol workerData/postMessage identik dengan
    // worker JS); kalau file worker WASM tidak ada -> worker JS lama.
    // Worker WASM sendiri jatuh ke loop JS bila .wasm tidak bisa dimuat,
    // jadi .wasm hilang/korup tidak pernah menggagalkan solve.
    const jsWorkerFile = path.join(__dirname, "byse-pow-worker.js");
    const wasmWorkerFile = path.join(__dirname, "byse-pow-worker-wasm.js");
    const useWasmWorker = fs.existsSync(wasmWorkerFile);
    const workerFile = useWasmWorker ? wasmWorkerFile : jsWorkerFile;
    if (!fs.existsSync(workerFile)) return _solvePow(nonce, difficulty, budgetMs);
    return new Promise((resolve) => {
        let done = false;
        let engine = null; // mesin worker yang menemukan solusi ("wasm"|"js")
        const t0 = Date.now();
        const workers = [];
        const finish = (sol) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            for (const w of workers) { try { w.terminate(); } catch (e) {} }
            const eng = engine || (useWasmWorker ? "wasm" : "js");
            _powLastEngine = eng;
            if (sol) console.log("[byse-pow] engine=" + eng + " solved " + (Date.now() - t0) + "ms");
            else console.log("[byse-pow] engine=" + eng + " timeout " + (Date.now() - t0) + "ms");
            resolve(sol || null);
        };
        const timer = setTimeout(() => finish(null), budget + 500);
        // Jangan tahan proses hanya karena timer ini (server boleh mati).
        if (timer && typeof timer.unref === "function") timer.unref();
        for (let i = 0; i < n; i++) {
            let w;
            try {
                w = new Worker(workerFile, { workerData: { nonce, difficulty, start: i, step: n, budgetMs: budget } });
            } catch (e) { continue; }
            workers.push(w);
            w.on("message", (m) => { if (m && m.solution) { engine = m.engine || null; finish(m.solution); } });
            w.on("error", () => { /* worker mati -> tunggu yang lain */ });
            w.on("exit", () => {
                if (!done && workers.every((x) => {
                    // worker_threads tidak ekspos status keluar yang rapi;
                    // cukup andalkan timer + pesan. (Tidak ada aksi.)
                    return false;
                })) { /* noop */ }
            });
        }
        if (!workers.length) { clearTimeout(timer); _solvePow(nonce, difficulty, budgetMs).then(resolve); return; }
        // Kalau semua worker keluar tanpa solusi, timer di atas yang menutup.
    });
}

// ---------------------------------------------------------------------------
// Cache token captcha PERSISTEN di file (02 Des 2026).
// Token berlaku 1800 dtk; cache memori hilang saat service restart, tapi
// file ini selamat — /play bisa pakai token hasil pre-warm tanpa PoW ulang.
// Format: { "<code>": { "token": "...", "expiresAt": <ms epoch> } }.
// Tulis atomik (tmp + rename) supaya tidak rusak kalau proses mati di tengah.
// ---------------------------------------------------------------------------
const TOKEN_FILE = path.join(__dirname, "..", "..", ".byse-tokens.json");

function _readTokenFile() {
    try {
        const raw = fs.readFileSync(TOKEN_FILE, "utf8");
        const j = JSON.parse(raw);
        return (j && typeof j === "object") ? j : {};
    } catch (e) { return {}; }
}

function _writeTokenFile(obj) {
    try {
        const tmp = TOKEN_FILE + ".tmp-" + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(obj), "utf8");
        fs.renameSync(tmp, TOKEN_FILE);
    } catch (e) { /* cache file gagal ditulis -> lanjut tanpa cache file */ }
}

function getCachedToken(code) {
    const mem = _tokenCache.get(code);
    if (mem && mem.expiresAt > Date.now() + 60000) return mem.token;
    const file = _readTokenFile()[code];
    if (file && file.token && file.expiresAt > Date.now() + 60000) {
        _tokenCache.set(code, { token: file.token, expiresAt: file.expiresAt });
        return file.token;
    }
    return null;
}

function setCachedToken(code, token, expiresInSec) {
    const expiresAt = Date.now() + (expiresInSec || 1800) * 1000;
    _tokenCache.set(code, { token, expiresAt });
    const all = _readTokenFile();
    all[code] = { token, expiresAt };
    // Batasi ukuran file (buang entri kedaluwarsa + paling lama 200 entri).
    const now = Date.now();
    for (const k of Object.keys(all)) if (!all[k] || all[k].expiresAt <= now) delete all[k];
    const keys = Object.keys(all);
    if (keys.length > 200) {
        keys.sort((a, b) => (all[a].expiresAt || 0) - (all[b].expiresAt || 0));
        for (const k of keys.slice(0, keys.length - 200)) delete all[k];
    }
    _writeTokenFile(all);
    return expiresAt;
}

// ---------------------------------------------------------------------------
// API client embed byse (same-origin JSON API di host embed itu sendiri).
// Host embed DIBACA dari URL iframe detail (jangan hardcode) — keluarga
// "byse" sering ganti domain (bysesayeveum.com, n1mwq.org, socket.byse.sx).
// ---------------------------------------------------------------------------
const BYSE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Cache token captcha per embed code: token berlaku 1800 dtk, bisa dipakai
// ulang untuk beberapa playback sampai kedaluwarsa (hemat 1 ronde PoW/film).
const _tokenCache = new Map(); // code -> { token, expiresAt }

function byseEmbedInfo(embedUrl) {
    const m = /^(https?:\/\/[^\/]+)\/e\/([A-Za-z0-9_-]+)/.exec(embedUrl || "");
    if (!m) return null;
    return { origin: m[1], code: m[2] };
}

function _byseHeaders(parentUrl, embedOrigin) {
    let origin = embedOrigin;
    try { if (parentUrl) origin = new URL(parentUrl).origin; } catch (e) {}
    return {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "User-Agent": BYSE_UA,
        "Referer": parentUrl || embedOrigin,
        "X-Embed-Origin": origin,
        "X-Embed-Referer": parentUrl || embedOrigin,
        "X-Embed-Parent": origin,
    };
}

async function _byseCaptcha(code, embedOrigin, parentUrl) {
    const r = await fetch(`${embedOrigin}/api/videos/${code}/embed/captcha`, {
        signal: AbortSignal.timeout(8000),
        method: "POST",
        headers: _byseHeaders(parentUrl, embedOrigin),
        body: "{}",
    });
    if (!r.ok) throw new Error("byse captcha HTTP " + r.status);
    const j = await r.json();
    if (!j.pow_nonce || !j.pow_token) throw new Error("byse captcha: no challenge");
    return j;
}

async function _byseVerifyCaptcha(code, powToken, solution, embedOrigin, parentUrl) {
    const r = await fetch(`${embedOrigin}/api/videos/${code}/embed/captcha/verify`, {
        signal: AbortSignal.timeout(8000),
        method: "POST",
        headers: _byseHeaders(parentUrl, embedOrigin),
        body: JSON.stringify({ pow_token: powToken, solution: String(solution) }),
    });
    if (!r.ok) throw new Error("byse verify HTTP " + r.status);
    const j = await r.json();
    if (j.status !== "ok" || !j.token) throw new Error("byse verify: " + (j.reason || "invalid"));
    return j;
}

async function _bysePlayback(code, captchaToken, embedOrigin, parentUrl) {
    const r = await fetch(`${embedOrigin}/api/videos/${code}/embed/playback`, {
        signal: AbortSignal.timeout(8000),
        method: "POST",
        headers: Object.assign({}, _byseHeaders(parentUrl, embedOrigin), { "X-Captcha-Token": captchaToken }),
        body: JSON.stringify({ fingerprint: {} }),
    });
    if (!r.ok) throw new Error("byse playback HTTP " + r.status);
    const j = await r.json();
    if (!j.playback) throw new Error("byse playback: no playback field");
    return j.playback;
}

// ---------------------------------------------------------------------------
// Dekripsi payload playback (AES-256-GCM).
// version "n" -> pakai key part ke-n dan ke-(31-n) (1-indexed); kalau version
// tidak dikenal / indeks di luar jangkauan -> pakai semua part.
// Kunci = concat base64url-decode part terpilih (2 x 16 byte = 32 byte).
// ---------------------------------------------------------------------------
function _b64urlDecode(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return Buffer.from(s, "base64");
}

async function byseDecrypt(playback) {
    const parts = Array.isArray(playback.key_parts) ? playback.key_parts : [];
    let sel = parts;
    const n = parseInt(String(playback.version || "").trim(), 10);
    if (Number.isInteger(n) && n >= 1 && n <= 20) {
        const pair = [n, 31 - n];
        if (pair[0] >= 1 && pair[1] >= 1 && pair[0] <= parts.length && pair[1] <= parts.length) {
            sel = [parts[pair[0] - 1], parts[pair[1] - 1]].filter((x) => typeof x === "string" && x.length > 0);
            if (!sel.length) sel = parts;
        }
    }
    const key = Buffer.concat(sel.filter((x) => typeof x === "string" && x.length > 0).map(_b64urlDecode));
    const iv = _b64urlDecode(playback.iv);
    const ct = _b64urlDecode(playback.payload);
    const ck = await require("crypto").webcrypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]);
    const pt = await require("crypto").webcrypto.subtle.decrypt({ name: "AES-GCM", iv }, ck, ct);
    return JSON.parse(Buffer.from(pt).toString("utf8"));
}

// ---------------------------------------------------------------------------
// P1 (04 Des 2026) — budget PoW per kode + dedup solve antar resolve.
// Bukti sapuan P0 (874 judul): 114 SLOW, median 22,0 dtk / mean 23,3 dtk /
// maks 44,4 dtk; 109/114 via byse (62) + zonafilm-byse (47). Akar: PoW
// diff 24 butuh ~34 dtk ekspektasi (4 worker) vs budget inline 20 dtk
// (peluang menang ~44% per panggilan) — dan tiap panggilan byseResolve
// selama ini solve SENDIRI-SENDIRI: dua /play bersamaan untuk kode yang
// sama = 2x solve paralel (8 worker di VM 1,5 CPU); tiap klik ulang judul
// yang sama = 20 dtk lagi. Tiga mekanisme baru, semuanya fail-safe
// (kalau ragu -> perilaku lama):
//  (1) dedup solve in-flight per kode: satu solve berjalan per kode,
//      pemanggil lain menunggu hasil yang sama (bukan solve ulang);
//  (2) budget PoW per kode (inline saja, warmer TIDAK ikut): akumulasi
//      waktu solve per kode dibatasi per jendela geser — satu kode tidak
//      boleh menghabiskan seluruh budget resolve berulang kali;
//  (3) budget sadar-deadline: byseResolve menerima opts.deadlineAt
//      (epoch ms, dari race /play 30 dtk); solve hanya memakai sisa waktu
//      dikurangi cadangan playback — panggilan yang datang terlambat di
//      rantai resolve gagal cepat, bukan membakar 20 dtk yang hasilnya
//      pasti dibuang race.
// Warmer (refreshByseToken) TIDAK memakai ketiganya: budget warmer tetap
// 120 dtk + retry 1x seperti sebelumnya. Semua batas bisa diubah via env
// tanpa redeploy; 0 pada BYSE_POW_CODE_BUDGET_MS mematikan ledger (2).
// ---------------------------------------------------------------------------
function _powEnvInt(name, def, min) {
    const v = parseInt(process.env[name] || "", 10);
    if (!Number.isFinite(v) || v < min) return def;
    return v;
}
const BYSE_POW_BUDGET_INLINE_MS = _powEnvInt("BYSE_POW_BUDGET_INLINE_MS", 20000, 1000);
const BYSE_POW_RESERVE_MS = _powEnvInt("BYSE_POW_RESERVE_MS", 5000, 0);
const BYSE_POW_CODE_BUDGET_MS = _powEnvInt("BYSE_POW_CODE_BUDGET_MS", 40000, 0);
const BYSE_POW_CODE_WINDOW_MS = _powEnvInt("BYSE_POW_CODE_WINDOW_MS", 120000, 1000);
const BYSE_POW_MIN_SOLVE_MS = 3000; // Solve <3 dtk peluang menang ~8% — gagal cepat saja.

// Akumulasi waktu solve INLINE per kode dalam satu jendela geser.
// code -> { windowStart, spentMs }. Warmer tidak mencatat di sini.
const _powSpend = new Map();
function _powCodeRemaining(code) {
    if (!BYSE_POW_CODE_BUDGET_MS) return Infinity;
    const now = Date.now();
    const e = _powSpend.get(code);
    if (!e || now - e.windowStart >= BYSE_POW_CODE_WINDOW_MS) return BYSE_POW_CODE_BUDGET_MS;
    return Math.max(0, BYSE_POW_CODE_BUDGET_MS - e.spentMs);
}
function _powCodeRecord(code, spentMs) {
    if (!BYSE_POW_CODE_BUDGET_MS) return;
    const now = Date.now();
    let e = _powSpend.get(code);
    if (!e || now - e.windowStart >= BYSE_POW_CODE_WINDOW_MS) e = { windowStart: now, spentMs: 0 };
    e.spentMs += spentMs;
    _powSpend.set(code, e);
    // Bersihkan entri jendela lama supaya Map tidak tumbuh tanpa batas.
    if (_powSpend.size > 500) {
        for (const [k, v] of _powSpend) if (now - v.windowStart >= BYSE_POW_CODE_WINDOW_MS) _powSpend.delete(k);
    }
}

// Solve token yang sedang berjalan per kode: code -> Promise<token>.
// Pemanggil ke-2+ menunggu janji yang sama (dengan batas tunggu sendiri);
// solve leader dicatat SATU kali di ledger, bukan per pemanggil.
const _powInflight = new Map();

// Satu rantai captcha -> PoW -> verify per kode, dengan dedup in-flight.
// Dipakai HANYA oleh byseResolve (inline). refreshByseToken (warmer)
// tetap memakai rantai sendiri + retry 1x seperti sebelumnya.
async function _byseSolveToken(code, origin, parentUrl, budgetMs) {
    const existing = _powInflight.get(code);
    if (existing) {
        // Batas tunggu waiter: budget sendiri + cadangan captcha/verify
        // (8 dtk). Habis -> gagal cepat; hasil solve leader (kalau sukses)
        // masuk play-cache via request leader, jadi retry klien berikut
        // tinggal cache-hit.
        let timer = null;
        try {
            return await Promise.race([
                existing,
                new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("byse: PoW kode sedang di-solve request lain")), budgetMs + 8000); }),
            ]);
        } finally { if (timer) clearTimeout(timer); }
    }
    const p = (async () => {
        const cap = await _byseCaptcha(code, origin, parentUrl);
        const difficulty = parseInt(cap.pow_difficulty, 10) || 16;
        const t0 = Date.now();
        let solution;
        try {
            solution = await solvePowParallel(cap.pow_nonce, difficulty, budgetMs);
        } finally {
            _powCodeRecord(code, Date.now() - t0);
        }
        if (solution === null) throw new Error("byse: PoW gagal / timeout");
        const ver = await _byseVerifyCaptcha(code, cap.pow_token, solution, origin, parentUrl);
        const expIn = parseInt(ver.expires_in, 10) || 1800;
        setCachedToken(code, ver.token, expIn);
        return ver.token;
    })();
    _powInflight.set(code, p);
    // Jangan biarkan rejection leader menjadi unhandledRejection kalau
    // semua waiter sudah lepas lewat timeout-nya masing-masing.
    p.catch(() => {});
    try { return await p; }
    finally { if (_powInflight.get(code) === p) _powInflight.delete(code); }
}

// ---------------------------------------------------------------------------
// Entry utama: embed URL -> HLS master.m3u8.
// embedUrl: https://<host>/e/<code>/ (dari iframe detail layarkaca21.city).
// parentUrl: URL detail film (https://layarkaca21.city/<slug>/), untuk header.
// Mengembalikan { hls, label, sources } atau throw (pemanggil jatuhkan ke 404).
// Penanganan gagal (sesuai riset): PoW gagal 2-3x / image captcha / reCAPTCHA
// tidak bisa diselesaikan server-side -> throw, pemanggil balas
// "resolver belum tersedia" (jangan menggantung; patuhi deadline /play 15 dtk).
// ---------------------------------------------------------------------------
// Verifikasi playlist HLS byse sebelum dikembalikan ke /play (HLS-DEAD ext
// 04 Des 2026): GET master.m3u8 hasil decrypt (5 dtk, body dibatasi 64KB,
// dibatalkan setelah cukup — playlist master ~1KB, jangan telan file besar).
// - 200 + berisi #EXTM3U + (#EXTINF atau #EXT-X-STREAM-INF) -> hidup.
// - 404/410 -> MATI (file dihapus di CDN) -> false.
// - 200 tapi bukan playlist / playlist media kosong -> MATI -> false.
// - Status lain (5xx) atau error jaringan/timeout -> true (JANGAN bunuh):
//   bisa jadi blip CDN sementara; yang dibunuh hanya yang terbukti mati.
// Referer mengikuti /hls: SprintCDN (owphbf24/r66nv9ed) pakai
// layarkaca21.city, host lain pakai parentUrl.
// ---------------------------------------------------------------------------
async function _verifyHlsAlive(fileUrl, parentUrl) {
    try {
        const u = new URL(fileUrl);
        const referer = /owphbf24\.com$|r66nv9ed\.com$/i.test(u.hostname)
            ? "https://layarkaca21.city/"
            : (parentUrl || "https://layarkaca21.city/");
        const r = await fetch(fileUrl, {
            signal: AbortSignal.timeout(5000),
            headers: { "Referer": referer, "User-Agent": BYSE_UA },
        });
        if (r.status === 404 || r.status === 410) return false;
        if (!r.ok) return true; // 5xx/blip -> fail-safe hidup
        let txt = "";
        try {
            const reader = r.body.getReader();
            while (txt.length < 65536) {
                const { done, value } = await reader.read();
                if (done) break;
                txt += Buffer.from(value).toString("utf8");
            }
            await reader.cancel().catch(() => {});
        } catch (e) { /* pakai yang sudah terbaca */ }
        if (!txt.includes("#EXTM3U")) return false;
        if (txt.includes("#EXT-X-STREAM-INF")) return true; // master playlist
        if (txt.includes("#EXTINF")) return true; // media playlist berisi segmen
        return false; // playlist media kosong
    } catch (e) { return true; }
}

async function byseResolve(embedUrl, parentUrl, opts) {
    const info = byseEmbedInfo(embedUrl);
    if (!info) throw new Error("byse: embed URL tidak dikenali");
    const origin = info.origin, code = info.code;
    // Budget PoW inline 20 dtk (dulu 10 dtk): difficulty 24 butuh ~34 dtk
    // ekspektasi dengan 4 worker; 20 dtk memberi peluang ~44% inline,
    // sisanya ditolong cache token (pre-warm). Jangan naikkan melewati
    // deadline /play. P1: budget ini masih dipotong lagi oleh (a) sisa
    // deadline race dan (b) sisa budget per kode — lihat di bawah.
    const powBudgetMs = (opts && opts.powBudgetMs) || BYSE_POW_BUDGET_INLINE_MS;

    let token = getCachedToken(code);

    if (!token) {
        // P1 (3) Sisa deadline: jangan solve kalau waktu sudah habis —
        // hasilnya pasti dibuang race /play. Cadangan 5 dtk untuk
        // playback + dekripsi + respons. Tanpa deadlineAt (jalur /stream,
        // wpsource) perilaku lama: budget penuh powBudgetMs.
        let budget = powBudgetMs;
        const deadlineAt = opts && opts.deadlineAt;
        if (Number.isFinite(deadlineAt)) {
            const remain = deadlineAt - Date.now() - BYSE_POW_RESERVE_MS;
            if (remain < BYSE_POW_MIN_SOLVE_MS) throw new Error("byse: deadline habis");
            budget = Math.min(budget, remain);
        }
        // P1 (2) Budget per kode: satu kode max 40 dtk solve per 120 dtk
        // (inline saja). Habis -> gagal cepat tanpa captcha/PoW.
        const codeRemain = _powCodeRemaining(code);
        if (codeRemain < BYSE_POW_MIN_SOLVE_MS) throw new Error("byse: budget PoW kode habis");
        budget = Math.min(budget, codeRemain);
        // P1 (1) Dedup: solve yang sama kodenya dipakai bersama.
        token = await _byseSolveToken(code, origin, parentUrl, budget);
    }

    const playback = await _bysePlayback(code, token, origin, parentUrl);
    const data = await byseDecrypt(playback);
    const sources = Array.isArray(data.sources) ? data.sources : [];
    // Verifikasi HLS hidup (HLS-DEAD ext 04 Des 2026): file byse bisa
    // ter-decrypt tapi sudah mati di CDN (proxy /hls 502) — jangan
    // kembalikan URL mati sebagai /play 200. Coba sumber berikut kalau
    // ada; kalau semua mati -> throw (pemanggil jatuh ke sumber berikut
    // / 404 jujur, sama seperti PoW gagal). Fail-safe: verifikasi yang
    // ambigu (5xx/timeout) dianggap hidup, jadi sumber pertama yang
    // ambigu langsung dikembalikan tanpa mencoba sisanya.
    for (const s of sources) {
        if (!s || !s.url) continue;
        if (await _verifyHlsAlive(s.url, parentUrl)) {
            return { hls: s.url, label: s.label || "1080p", sources, title: data.title || null };
        }
    }
    throw new Error("byse: file HLS mati (verifikasi playlist)");
}

// ---------------------------------------------------------------------------
// Background refresher token byse (02 Des 2026).
// Token captcha berlaku 1800 dtk dan PoW diff 24 butuh ~34 dtk (4 worker)
// — terlalu lama untuk /play inline yang andal. Maka token di-pre-warm +
// di-refresh berkala di background (bukan cron sistem, melainkan interval
// di dalam proses server), disimpan di file cache. /play tinggal pakai
// token cache (cepat) dan hanya solve inline kalau cache dingin.
// Daftar target dibaca dari byse-targets.json (zona-cinema root):
//   [ { "slug": "...", "embed": "https://.../e/<code>/", "parent": "https://layarkaca21.city/<slug>/" } ]
// Entri boleh tanpa "embed" (hanya "slug") — embed ditemukan dinamis dari
// post zonafilm (discoverByseEmbed di bawah). Kapasitas: interval 15 mnt,
// token TTL 30 mnt, refresh SEQUENSIAL, batas dinding run 12 mnt, guard
// anti-tumpang-tindih (lihat konstanta BYSE_WARMER_* di bawah).
// startByseWarmer() aman dipanggil berkali-kali (hanya jalan sekali).
// ---------------------------------------------------------------------------
const TARGETS_FILE = path.join(__dirname, "..", "..", "byse-targets.json");
let _warmerStarted = false;
let _warmerRunning = false;

// Kapasitas warmer (HLS-DEAD 03 Des 2026): interval 15 mnt, token TTL
// 30 mnt -> tiap target dapat ~2x kesempatan refresh per TTL. Refresh
// SEQUENSIAL (satu PoW 4-worker dalam satu waktu; dua solve bersamaan
// hanya berebut CPU yang sama). Satu solve ~34 dtk ekspektasi (diff 24),
// budget 120 dtk + 1x retry -> run 11 target ~6 mnt ekspektasi. Batas
// dinding run 12 mnt: target yang belum sempat di-refresh menunggu run
// berikut (token masih sempat diperbarui sebelum TTL 30 mnt habis di
// kasus normal). Guard _warmerRunning mencegah dua run tumpang tindih
// kalau satu run melewati interval.
const BYSE_WARMER_INTERVAL_MS = 15 * 60 * 1000;
const BYSE_WARMER_RUN_BUDGET_MS = 12 * 60 * 1000;
const BYSE_WARMER_POW_BUDGET_MS = 120000;
const BYSE_WARMER_POW_RETRIES = 1; // 1x retry = 2 tiket PoW

function _readTargets() {
    try {
        const j = JSON.parse(fs.readFileSync(TARGETS_FILE, "utf8"));
        return Array.isArray(j) ? j.filter((t) => t && (t.embed || t.slug)) : [];
    } catch (e) { return []; }
}

async function refreshByseToken(embedUrl, parentUrl) {
    const info = byseEmbedInfo(embedUrl);
    if (!info) return null;
    // Skip kalau token masih berlaku >10 menit (hemat PoW).
    const cur = getCachedToken(info.code);
    if (cur) return cur;
    // Retry 1x (HLS-DEAD 03 Des 2026): satu tiket PoW 120 dtk di diff 24
    // menang ~97%, tapi captcha/verify bisa gagal transient — tiket ke-2
    // (captcha + nonce BARU) menutup sisa ~3% itu dengan biaya maks +120 dtk
    // per target. Retry HANYA di warmer: /play inline TIDAK retry (satu
    // tiket 20 dtk sudah ~44%; tiket ke-2 inline akan makan deadline /play
    // 15-20 dtk + semaphore — token hangat dari warmer-lah yang membuat
    // /play cepat, bukan retry inline).
    let lastErr = null;
    for (let attempt = 0; attempt <= BYSE_WARMER_POW_RETRIES; attempt++) {
        try {
            const cap = await _byseCaptcha(info.code, info.origin, parentUrl);
            const difficulty = parseInt(cap.pow_difficulty, 10) || 16;
            const solution = await solvePowParallel(cap.pow_nonce, difficulty, BYSE_WARMER_POW_BUDGET_MS, 4);
            if (solution === null) throw new Error("byse warm: PoW gagal / timeout (" + info.code + ")");
            const ver = await _byseVerifyCaptcha(info.code, cap.pow_token, solution, info.origin, parentUrl);
            const expIn = parseInt(ver.expires_in, 10) || 1800;
            setCachedToken(info.code, ver.token, expIn);
            return ver.token;
        } catch (e) { lastErr = e; /* coba lagi sekali, lalu lempar */ }
    }
    throw lastErr || new Error("byse warm: gagal (" + info.code + ")");
}

// ---------------------------------------------------------------------------
// Penemuan embed byse dinamis dari post zonafilm (HLS-DEAD 03 Des 2026).
// byse-targets.json BOLEH berisi entri tanpa "embed" (hanya "slug") —
// embed-nya dicari saat warmer jalan: WP API posts?slug= (lalu varian
// slug SEO mirror, pola yang sama dengan zonafilmStream di wpsource.js)
// -> halaman post -> scan link byse (byselapuix.com/d/<code> ditulis
// ulang ke /e/<code>, seperti jalur /play; bysesayeveum/n1mwq /e/ apa
// adanya). Hasil di-memo 6 jam per proses; kalau refresh token gagal,
// memo dihapus supaya run berikut menemukan ulang (embed bisa berganti).
// ---------------------------------------------------------------------------
const BYSE_DISCOVER_MEMO_TTL_MS = 6 * 60 * 60 * 1000;
const _discoveredEmbeds = new Map(); // slug -> { embed, parent, at }

function _zonafilmBase() {
    const b = (process.env.LK21_BASE_MOVIE_5 || "https://zonafilm.shop/").trim();
    return b.endsWith("/") ? b : b + "/";
}

async function _byseFetchText(url, ms) {
    const r = await fetch(url, {
        signal: AbortSignal.timeout(ms || 8000),
        headers: { "User-Agent": BYSE_UA, "Referer": _zonafilmBase() },
    });
    if (!r.ok) throw new Error("http " + r.status);
    return r.text();
}

function _extractByseEmbed(html) {
    if (!html) return null;
    // byselapuix /d/<code> -> /e/<code> (resolver byse yang sama).
    let m = /https?:\/\/byselapuix\.com\/d\/([A-Za-z0-9_-]+)/i.exec(html)
        || /\/\/byselapuix\.com\/d\/([A-Za-z0-9_-]+)/i.exec(html);
    if (m) return "https://byselapuix.com/e/" + m[1];
    // bysesayeveum / n1mwq /e/<code> apa adanya.
    m = /https?:\/\/(bysesayeveum\.com|n1mwq\.org)\/e\/([A-Za-z0-9_-]+)/i.exec(html)
        || /\/\/(bysesayeveum\.com|n1mwq\.org)\/e\/([A-Za-z0-9_-]+)/i.exec(html);
    if (m) return "https://" + m[1].toLowerCase() + "/e/" + m[2];
    return null;
}

async function discoverByseEmbed(slug) {
    const s = String(slug || "").trim();
    if (!s) return null;
    const memo = _discoveredEmbeds.get(s);
    if (memo && Date.now() - memo.at < BYSE_DISCOVER_MEMO_TTL_MS) return memo;
    const base = _zonafilmBase();
    let hits = [];
    try {
        const j = JSON.parse(await _byseFetchText(`${base}wp-json/wp/v2/posts?slug=${encodeURIComponent(s)}&_fields=id,slug,link`, 8000));
        if (Array.isArray(j)) for (const p of j) if (p && p.link) hits.push({ id: p.id, url: p.link });
    } catch (e) { /* lanjut ke varian mirror */ }
    if (!hits.length) {
        // Varian slug mirror SEO (pola sama dengan zonafilmStream).
        const variants = [];
        for (const suf of ["-sub-indo-full-movie", "-sub-indo", "-subtitle-indonesia-full-movie", "-subtitle-indonesia"]) {
            variants.push(s + suf, "download-film-" + s + suf);
        }
        try {
            const res = await Promise.all(variants.map(async (v) => {
                try {
                    const j = JSON.parse(await _byseFetchText(`${base}wp-json/wp/v2/posts?slug=${encodeURIComponent(v)}&_fields=id,slug,link`, 5000));
                    return Array.isArray(j) ? j : [];
                } catch (e) { return []; }
            }));
            for (const arr of res) for (const p of arr) if (p && p.link) hits.push({ id: p.id, url: p.link });
        } catch (e) { /* tidak ketemu */ }
    }
    for (const hit of hits.slice(0, 2)) {
        try {
            const html = await _byseFetchText(hit.url, 8000);
            const embed = _extractByseEmbed(html);
            if (embed) {
                const found = { embed, parent: hit.url, at: Date.now() };
                _discoveredEmbeds.set(s, found);
                return found;
            }
        } catch (e) { /* coba kandidat post berikut */ }
    }
    return null;
}

function startByseWarmer() {
    if (_warmerStarted) return false;
    _warmerStarted = true;
    const runOnce = async () => {
        // Guard: jangan tumpuk dua run kalau satu run melewati interval
        // (mis. semua PoW timeout). Run yang tertumpuk dilewati diam-diam.
        if (_warmerRunning) return;
        _warmerRunning = true;
        const runDeadline = Date.now() + BYSE_WARMER_RUN_BUDGET_MS;
        let ok = 0, skipped = 0, failed = 0, discovered = 0, processed = 0;
        try {
            const targets = _readTargets();
            for (const t of targets) {
                // Batas dinding run 12 mnt: target yang belum sempat
                // di-refresh menunggu run berikut (token TTL 30 mnt masih
                // memberi 1x kesempatan lagi sebelum kedaluwarsa).
                if (Date.now() > runDeadline) { skipped = targets.length - processed; break; }
                processed++;
                try {
                    let embed = t.embed || null;
                    let parent = t.parent || null;
                    if (!embed && t.slug) {
                        const found = await discoverByseEmbed(t.slug);
                        if (found) { embed = found.embed; parent = found.parent; discovered++; }
                    }
                    if (!embed) { failed++; continue; }
                    const before = getCachedToken(byseEmbedInfo(embed).code);
                    await refreshByseToken(embed, parent);
                    if (!before) ok++;
                } catch (e) {
                    // Embed bisa berganti / post bisa hilang — hapus memo
                    // supaya run berikut menemukan ulang, jangan kunci
                    // embed basi. /play tetap coba inline kalau perlu.
                    if (t.slug) _discoveredEmbeds.delete(t.slug);
                    failed++;
                }
            }
        } finally { _warmerRunning = false; }
        if (ok || failed || discovered) console.log("[byse-warmer] run selesai: token baru=" + ok + " ditemukan=" + discovered + " gagal=" + failed + " terlewat=" + skipped);
    };
    // Pre-warm segera di background (jangan blokir startup server).
    setTimeout(() => { runOnce().catch(() => {}); }, 5000);
    const iv = setInterval(() => { runOnce().catch(() => {}); }, BYSE_WARMER_INTERVAL_MS);
    if (iv && typeof iv.unref === "function") iv.unref();
    return true;
}

module.exports = { byseResolve, byseEmbedInfo, byseDecrypt, _solvePow, solvePowParallel, getCachedToken, setCachedToken, refreshByseToken, startByseWarmer, discoverByseEmbed, _extractByseEmbed, _byseSolveToken, _powCodeRemaining, _powCodeRecord, _verifyHlsAlive, getPowEngine };
