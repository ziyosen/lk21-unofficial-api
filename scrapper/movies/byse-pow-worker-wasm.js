// byse-pow-worker-wasm.js — worker thread untuk PoW byse (pencarian paralel).
// Protokol workerData/postMessage IDENTIK dengan byse-pow-worker.js:
//   workerData: { nonce, difficulty, start, step, budgetMs }
//   postMessage: { solution: String(s) | null, engine: "wasm" | "js" }
// Dipakai oleh solvePowParallel() di byse.js sebagai worker pilihan pertama;
// worker ini sendiri jatuh kembali ke loop JS (kode _gr yang sama dengan
// byse-pow-worker.js) bila .wasm tidak bisa dimuat — jadi .wasm yang hilang
// atau korup tidak pernah menggagalkan solve, hanya membuatnya lebih lambat.
//
// Mesin WASM: tiap batch 4096 kandidat diselesaikan di dalam WASM lewat
// solve_range(prefix, s, step, difficulty, 4096) — satu panggilan JS per
// batch, tanpa alokasi string/Uint8Array per hash. Cek deadline antar batch.
// Urutan pencarian sama dengan worker JS (s naik, loncat step), jadi solusi
// yang ditemukan sama dengan yang ditemukan worker JS untuk range yang sama.
"use strict";
const { workerData, parentPort } = require("worker_threads");

const POW_BE = 512;
const POW_LT = POW_BE - 1;
const POW_DR = 2;
const POW_LR = 2654435761;
const POW_HR = 2246822519;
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

// Loader WASM dimuat malas + tahan-gagal: file loader boleh tidak ada
// (deploy parsial) — worker tetap jalan dengan loop JS di bawah.
let _wasmMod = null;
function _loadWasmModule() {
    if (_wasmMod !== null) return _wasmMod;
    try { _wasmMod = require("./byse-pow-wasm"); }
    catch (e) { _wasmMod = false; }
    return _wasmMod;
}

(function main() {
    const { nonce, difficulty, start, step, budgetMs } = workerData || {};
    if (!nonce || !(difficulty > 0)) { parentPort.postMessage({ solution: null, engine: "js" }); return; }
    const prefix = nonce + ":";
    const deadline = Date.now() + (budgetMs || 20000);
    let s = start >>> 0;
    const st = step >>> 0 || 1;

    // Jalur WASM: batch 4096 kandidat per panggilan solve_range.
    const mod = _loadWasmModule();
    const w = mod ? mod.loadPowWasm() : { ok: false };
    if (w.ok) {
        const BATCH = 4096;
        for (;;) {
            let r = -1;
            try {
                r = mod.solveRangeWasm(prefix, s, st, difficulty, BATCH);
            } catch (e) {
                break; // WASM gagal di tengah jalan -> lanjut loop JS dari s
            }
            if (r !== -1) { parentPort.postMessage({ solution: String(r >>> 0), engine: "wasm" }); return; }
            s += BATCH * st;
            if (Date.now() > deadline) { parentPort.postMessage({ solution: null, engine: "wasm" }); return; }
        }
    }

    // Jalur JS (fallback): loop per-hash, sama dengan byse-pow-worker.js.
    for (;;) {
        const d = _gr(_yr(prefix + s));
        if (_wr(d) >= difficulty) { parentPort.postMessage({ solution: String(s), engine: "js" }); return; }
        s += st;
        // Cek deadline tiap 4096 percobaan (murah, tanpa yield — worker
        // punya thread sendiri, tidak blokir event loop utama).
        if ((s & 4095) === 0 && Date.now() > deadline) { parentPort.postMessage({ solution: null, engine: "js" }); return; }
    }
})();
