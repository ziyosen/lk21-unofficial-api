// byse-pow.ts — AssemblyScript port of the byse PoW hash "gr" + solver.
// Source of truth for byse-pow.wasm. Ported line-by-line from byse.js
// (itself a port of pow-DEJGtdh2.js). The hash is NOT SHA-256: initial
// state = 4 SHA-256 constants, ARX quarter-round _ye, 512-word state,
// 2 shuffle rounds, 8-word output. Solver: find s with
// leadingZeroBits(gr(prefix + decimal(s))) >= difficulty.
//
// Bit-exactness notes (JS -> AS mapping, all u32):
//  - JS `x + y >>> 0` == AS u32 `x + y` (wrapping add).
//  - JS `Math.imul(x, y) >>> 0` == AS u32 `x * y` (wrapping mul).
//  - JS `(x << e | x >>> (32 - e)) >>> 0` == AS builtin `rotl<u32>(x, e)`.
//  - JS `Math.clz32(w)` == AS builtin `clz<u32>(w)`.
//  - JS `charCodeAt & 255` bytes: the loader writes prefix bytes latin1
//    into the input scratch buffer, so byte values match exactly.
//  - `s` counter is u32 and wraps, like the JS number counter stays
//    < 2^32 for every realistic budget (worker budgets are ~1e7 hashes).
//  - Return value -1 means "not found in this range". A solution
//    s == 0xFFFFFFFF would also read back as -1; that counter is only
//    reachable after ~4e9 hashes, far beyond any budget used here.
//
// Memory: no allocation in the hot path. Module-level static buffers:
//  INPUT (4096 B) input scratch, OUT (8 words) hash output, R (512 words)
//  gr state, DIGITS (10 B) decimal digits of the current counter.
//  The JS loader writes the prefix at scratch_ptr() and calls
//  solve_range / gr_hash with raw pointers. No imports required:
//  instantiate with an empty import object.
//
// Build (reproducible, AssemblyScript pinned — see package.json):
//   npx asc scrapper/movies/byse-pow.ts --target release \
//     --outFile scrapper/movies/byse-pow.wasm --runtime stub --optimize

// ---------------------------------------------------------------------------
// Constants (identical to byse.js)
// ---------------------------------------------------------------------------
const POW_BE: u32 = 512;
const POW_LT: u32 = 511;
const POW_DR: u32 = 2;
const POW_LR: u32 = 2654435761; // 0x9E3779B1
const POW_HR: u32 = 2246822519; // 0x85EBCA6B

const INPUT_MAX: i32 = 4086; // INPUT_LEN(4096) - 10 digit bytes

// ---------------------------------------------------------------------------
// Static buffers (compile-time static memory, zero-initialised)
// ---------------------------------------------------------------------------
const INPUT = new StaticArray<u8>(4096);
const OUT = new StaticArray<u32>(8);
const R = new StaticArray<u32>(512);
const DIGITS = new StaticArray<u8>(10);

// Quarter-round state as 4 module globals (WASM globals: register-fast,
// no bounds checks, no array traffic). _ye() mutates them in place.
let e0: u32 = 0;
let e1: u32 = 0;
let e2: u32 = 0;
let e3: u32 = 0;

// ---------------------------------------------------------------------------
// _ye: 4-word ARX quarter-round, verbatim order from byse.js
// ---------------------------------------------------------------------------
function ye(): void {
  e0 += e1; e3 = rotl<u32>(e3 ^ e0, 16); e2 += e3; e1 = rotl<u32>(e1 ^ e2, 12);
  e0 += e1; e3 = rotl<u32>(e3 ^ e0, 8);  e2 += e3; e1 = rotl<u32>(e1 ^ e2, 7);
}

function initState(): void {
  e0 = 1779033703;
  e1 = 3144134277;
  e2 = 1013904242;
  e3 = 2773480762;
}

// Absorb one byte (JS: e[0] = e[0] + t[i] >>> 0; e[0] = rotl(e[0], 7); _ye(e))
function absorbByte(b: u32): void {
  e0 += b;
  e0 = rotl<u32>(e0, 7);
  ye();
}

// Absorb `len` bytes starting at raw pointer `ptr`.
function absorb(ptr: i32, len: i32): void {
  for (let i: i32 = 0; i < len; i++) {
    absorbByte(load<u8>(ptr + i));
  }
}

// Rest of gr after absorb: 8x _ye, fill 512-word state, 2 shuffle rounds.
// Assumes globals e0..e3 hold the absorb state.
function grCore(): void {
  for (let i: i32 = 0; i < 8; i++) ye();
  for (let i: u32 = 0; i < POW_BE; i++) {
    ye();
    unchecked(R[i] = e0 ^ e2);
  }
  for (let round: u32 = 0; round < POW_DR; round++) {
    for (let s: u32 = 0; s < POW_BE; s++) {
      const a: u32 = unchecked(R[s]) & POW_LT;
      let c: u32 = unchecked(R[s]) + unchecked(R[a]);
      c = rotl<u32>(c, 13);
      c = c ^ (unchecked(R[(s + 1) & POW_LT]) * POW_LR);
      unchecked(R[s] = c);
      e0 = e0 ^ c;
      ye();
    }
  }
}

// Output phase, full 8 words into OUT[] (for gr_hash / harness).
function grOutputFull(): void {
  for (let i: u32 = 0; i < 8; i++) {
    ye();
    let s: u32 = e0;
    const a: u32 = i * (POW_BE / 8);
    for (let c: u32 = 0; c < POW_BE / 8; c++) {
      const d: u32 = unchecked(R[a + c]);
      s += d;
      s = rotl<u32>(s, 5);
      s = s ^ (d * POW_HR);
    }
    unchecked(OUT[i] = s ^ e2);
  }
}

// Output phase for the solver: leading zero bits of the 8-word output
// (JS _wr). Stops at the first nonzero word — word 0 is nonzero with
// probability 1 - 2^-32, so in practice only 1 of the 8 words is computed
// (saves 7 _ye + 7x64 inner iterations per hash vs the full output).
// Also fills OUT[] for the words actually computed.
function grOutputSolve(): u32 {
  let z: u32 = 0;
  for (let i: u32 = 0; i < 8; i++) {
    ye();
    let s: u32 = e0;
    const a: u32 = i * (POW_BE / 8);
    for (let c: u32 = 0; c < POW_BE / 8; c++) {
      const d: u32 = unchecked(R[a + c]);
      s += d;
      s = rotl<u32>(s, 5);
      s = s ^ (d * POW_HR);
    }
    const w: u32 = s ^ e2;
    unchecked(OUT[i] = w);
    if (w == 0) {
      z += 32;
      continue;
    }
    return z + clz<u32>(w);
  }
  return z; // 256, all words zero
}

// Full gr (absorb already done by caller): core + full output.
function grFinish(): void {
  grCore();
  grOutputFull();
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

// Pointer to the input scratch buffer (4096 bytes). The loader writes the
// prefix here before calling solve_range, and the full input before gr_hash.
export function scratch_ptr(): i32 {
  return changetype<i32>(INPUT);
}

// Pointer to the 32-byte output scratch (8 x u32 LE) written by gr_hash.
export function out_ptr(): i32 {
  return changetype<i32>(OUT);
}

// One hash: gr(bytes at input_ptr[0..input_len]) -> 8 u32 LE at out_ptr.
// Returns 0 on success, -1 if input_len is out of range.
export function gr_hash(input_ptr: i32, input_len: i32, out_ptr_: i32): i32 {
  if (input_len < 0 || input_len > INPUT_MAX) return -1;
  initState();
  absorb(input_ptr, input_len);
  grFinish();
  for (let i: i32 = 0; i < 8; i++) {
    store<u32>(out_ptr_ + (i << 2), unchecked(OUT[i]));
  }
  return 0;
}

// Solve a counter range: try s = start + k*step for k in [0, count).
// The prefix (nonce + ":") is copied once into the input scratch; its
// absorb state is snapshotted and restored per candidate, so the prefix
// bytes are absorbed once per call, not once per hash. The decimal digits
// of s are appended after the prefix per candidate.
// Returns the winning s as i32 (read back with >>> 0 in JS), or -1.
export function solve_range(
  prefix_ptr: i32,
  prefix_len: i32,
  start: u32,
  step: u32,
  difficulty: u32,
  count: u32,
): i32 {
  if (count == 0) return -1;
  if (difficulty == 0) return start as i32;
  if (difficulty > 256) return -1;
  if (prefix_len < 0 || prefix_len > INPUT_MAX) return -1;
  const st: u32 = step == 0 ? 1 : step;
  const inPtr: i32 = changetype<i32>(INPUT);

  // Copy prefix into the scratch buffer once.
  for (let i: i32 = 0; i < prefix_len; i++) {
    store<u8>(inPtr + i, load<u8>(prefix_ptr + i));
  }

  // Absorb prefix once; snapshot the state.
  initState();
  absorb(inPtr, prefix_len);
  const pe0: u32 = e0;
  const pe1: u32 = e1;
  const pe2: u32 = e2;
  const pe3: u32 = e3;

  for (let k: u32 = 0; k < count; k++) {
    const s: u32 = start + k * st;
    // Decimal digits of s, least-significant first, into DIGITS.
    let nd: i32 = 0;
    let tmp: u32 = s;
    if (tmp == 0) {
      unchecked(DIGITS[0] = 48);
      nd = 1;
    } else {
      while (tmp > 0) {
        unchecked(DIGITS[nd] = <u8>(48 + (tmp % 10)));
        nd++;
        tmp /= 10;
      }
    }
    // Restore prefix state, absorb digits most-significant first.
    e0 = pe0;
    e1 = pe1;
    e2 = pe2;
    e3 = pe3;
    for (let j: i32 = nd - 1; j >= 0; j--) {
      absorbByte(unchecked(DIGITS[j]));
    }
    grCore();
    if (grOutputSolve() >= difficulty) return s as i32;
  }
  return -1;
}
