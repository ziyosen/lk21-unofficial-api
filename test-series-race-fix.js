// Simulasi logika race/fallback /series/:slug/ sesuai patch server-app.js
// Skenario wajib Muse: (1)-(4). hasEps & urutan cek identik dengan patch.
const hasEps = (d) => d && Object.values(d.episodes_by_season || {}).some((l) => l && l.length);

function pick(genericP, ntdP) {
    return Promise.race([
        genericP.then((d) => hasEps(d) ? d : new Promise(() => {})),
        ntdP.then((d) => hasEps(d) ? d : Promise.reject(new Error("ntd_empty"))),
    ]).catch(async () => {
        const [g, n] = await Promise.allSettled([genericP, ntdP]);
        if (n.status === "fulfilled" && hasEps(n.value)) return n.value;
        if (g.status === "fulfilled" && g.value) return g.value;
        throw (n.status === "rejected" && n.reason) || (g.status === "rejected" && g.reason) || new Error("Series not found");
    });
}

const sleep = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
const mk = (n) => ({ episodes_by_season: { "1": Array(n) } });

const cases = [
    ["1 generik reject cepat + ntd episode lambat", () => pick(Promise.reject(new Error("404")), sleep(30, mk(16))), (d) => hasEps(d) && d.episodes_by_season["1"].length === 16],
    ["2 generik kosong + ntd episode", () => pick(sleep(10, { episodes_by_season: {} }), sleep(30, mk(16))), (d) => hasEps(d)],
    ["3 ntd kosong + generik episode", () => pick(sleep(30, mk(10)), sleep(10, { episodes_by_season: {} })), (d) => hasEps(d) && d.episodes_by_season["1"].length === 10],
    ["4 dua-duanya gagal -> harus throw", () => pick(Promise.reject(new Error("e1")), Promise.reject(new Error("e2")).catch(e => { throw e; })).then(() => { throw new Error("harusnya throw"); }).catch((e) => e.message), (r) => r === "e2" || r === "e1"],
    ["4b dua-duanya kosong -> cadangan generik (spec Muse)", () => pick(sleep(10, { episodes_by_season: {} }), sleep(20, { episodes_by_season: {} })), (d) => d && !hasEps(d)],
];

(async () => {
    let fail = 0;
    for (const [name, run, check] of cases) {
        try {
            const out = await run();
            const ok = check(out);
            if (!ok) fail++;
            console.log((ok ? "PASS" : "FAIL") + " - " + name);
        } catch (e) {
            fail++;
            console.log("FAIL(unexpected throw) - " + name + " : " + e.message);
        }
    }
    console.log(fail === 0 ? "ALL_PASS" : "FAILURES=" + fail);
    process.exit(fail === 0 ? 0 : 1);
})();
