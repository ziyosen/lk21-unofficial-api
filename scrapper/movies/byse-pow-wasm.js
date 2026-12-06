// byse-pow-wasm.js — loader for the AssemblyScript PoW solver (byse-pow.wasm).
// Thin, dependency-free wrapper around raw WebAssembly instantiation:
//  fs.readFileSync + new WebAssembly.Module + new WebAssembly.Instance.
// The .wasm module needs no imports except `env.abort` (never expected to
// fire: hot paths use unchecked access and lengths are validated here);
// it is instantiated once per process and reused for every solve.
//
// The loader NEVER throws on load failure: loadPowWasm() returns
// { ok: false, error } and every solver entry throws a plain Error that
// callers (byse.js / the WASM worker) catch and turn into the JS fallback.
// A missing, corrupt, or disabled .wasm therefore degrades to the JS
// solver instead of breaking /play.
//
// Test hooks (env only, no effect on production defaults):
//  BYSE_POW_WASM_DISABLE=1  -> pretend the .wasm is unavailable (JS path).
//  BYSE_POW_WASM_PATH=<file> -> load the .wasm from elsewhere (tests use
//    this to point at a missing/corrupt file).
"use strict";

const fs = require("fs");
const path = require("path");

const WASM_FILE = path.join(__dirname, "byse-pow.wasm");
// Input scratch is 4096 bytes; solve_range needs room for the prefix plus
// up to 10 decimal digits of the counter (see byse-pow.ts INPUT_MAX).
const INPUT_MAX_LEN = 4086;

let _cached = null; // { ok, instance, exports, memory, scratchPtr, outPtr, loadMs } | { ok:false, error }

function _wasmPath() {
    if (process.env.BYSE_POW_WASM_PATH) return process.env.BYSE_POW_WASM_PATH;
    return WASM_FILE;
}

// Load + instantiate the .wasm once per process. Never throws.
function loadPowWasm() {
    if (_cached) return _cached;
    const t0 = Date.now();
    if (process.env.BYSE_POW_WASM_DISABLE === "1") {
        _cached = { ok: false, error: new Error("byse-pow wasm disabled via BYSE_POW_WASM_DISABLE=1") };
        return _cached;
    }
    try {
        const bytes = fs.readFileSync(_wasmPath());
        const mod = new WebAssembly.Module(bytes);
        const instance = new WebAssembly.Instance(mod, {
            env: { abort() { throw new Error("byse-pow wasm abort"); } },
        });
        const ex = instance.exports;
        if (!ex.memory || typeof ex.solve_range !== "function"
            || typeof ex.gr_hash !== "function"
            || typeof ex.scratch_ptr !== "function"
            || typeof ex.out_ptr !== "function") {
            throw new Error("byse-pow wasm: missing exports");
        }
        _cached = {
            ok: true,
            instance,
            exports: ex,
            memory: ex.memory,
            scratchPtr: ex.scratch_ptr(),
            outPtr: ex.out_ptr(),
            loadMs: Date.now() - t0,
        };
    } catch (e) {
        _cached = { ok: false, error: e };
    }
    return _cached;
}

// Test-only: forget the cached instance so a later load re-reads env/path.
function resetPowWasmCache() { _cached = null; }

// Write a JS string as latin1 bytes (charCodeAt & 255 — exactly the bytes
// _yr() in byse.js produces) at `ptr` in wasm memory. Returns byte length.
function _writeLatin1(mem, ptr, str) {
    for (let i = 0; i < str.length; i++) mem[ptr + i] = str.charCodeAt(i) & 255;
    return str.length;
}

// Solve one counter range in WASM: try s = start + k*step, k in [0, count).
// Returns the winning s (unsigned), or -1 when no candidate in the range
// satisfies `difficulty`. Throws when the .wasm is unavailable (caller
// falls back to the JS solver). NOTE: a solution s == 0xFFFFFFFF reads
// back as -1 and is treated as "not found" — only reachable after ~4e9
// hashes, far beyond any budget used here (see byse-pow.ts).
function solveRangeWasm(prefix, start, step, difficulty, count) {
    const w = loadPowWasm();
    if (!w.ok) throw new Error("byse-pow wasm unavailable: " + (w.error && w.error.message));
    if (typeof prefix !== "string" || prefix.length > INPUT_MAX_LEN) {
        throw new Error("byse-pow wasm: prefix too long");
    }
    const mem = new Uint8Array(w.memory.buffer);
    _writeLatin1(mem, w.scratchPtr, prefix);
    const r = w.exports.solve_range(
        w.scratchPtr, prefix.length, start >>> 0, step >>> 0 || 1,
        difficulty >>> 0, count >>> 0,
    );
    if (r === -1) return -1;
    return r >>> 0;
}

// One hash through WASM: gr(bytes) -> Uint32Array(8). For the equivalence
// harness (bit-exactness vs the JS _gr). Throws when .wasm is unavailable.
function grHashWasm(input) {
    const w = loadPowWasm();
    if (!w.ok) throw new Error("byse-pow wasm unavailable: " + (w.error && w.error.message));
    const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input);
    if (bytes.length > INPUT_MAX_LEN) throw new Error("byse-pow wasm: input too long");
    const mem = new Uint8Array(w.memory.buffer);
    mem.set(bytes, w.scratchPtr);
    const rc = w.exports.gr_hash(w.scratchPtr, bytes.length, w.outPtr);
    if (rc !== 0) throw new Error("byse-pow wasm: gr_hash failed");
    return new Uint32Array(w.memory.buffer.slice(w.outPtr, w.outPtr + 32));
}

module.exports = { loadPowWasm, resetPowWasmCache, solveRangeWasm, grHashWasm, INPUT_MAX_LEN };
