# Tes Cloudflare Workers sebagai forward proxy — STATUS: TERHENTI (tidak ada kredensial)

Tanggal: 5 Des 2026, 00:39–00:55 WIB. Bos memilih opsi ini setelah tes WARP gagal
(egress VM blokir UDP WARP). Tujuan: buktikan apakah request lewat Worker
(egress = IP Cloudflare sendiri) bisa membuka layarkaca21.dad, drakor.kita.mobi,
dan Sanka (sankavollerei.web.id/anime).

## Hasil langkah 1: TIDAK ADA kredensial Workers yang bisa dipakai

Dicek (read-only, tidak ada secret yang dicatat):

| Lokasi | Hasil |
|---|---|
| VM Muse ini (`~`, `~/.config`) | Tidak ada `~/.wrangler`, `~/.config/.wrangler`, `~/.cloudflared`; tidak ada env `CLOUDFLARE_*` |
| VM muse Instabox (`/data/home`, `/etc/cloudflared`) | Tidak ada `~/.wrangler` / `~/.cloudflared`; `/etc/cloudflared/` hanya berisi `movie.env` (TUNNEL_TOKEN — untuk tunnel cloudflared saja, TIDAK bisa deploy Workers); node v22.23.3 ada, wrangler tidak terinstal |
| Railway VPS (`/root`) | Tidak ada `~/.cloudflared`, `~/.wrangler`, env `CLOUDFLARE_*`; node/wrangler tidak ada (hanya python3 + curl) |
| `~/workspace/agent-bridge/remote.env` | Tidak ada key `CLOUDFLARE_*` |
| Pencarian workspace (`*.env`, `*.md`, `*.json`) | `CLOUDFLARE_API_TOKEN` hanya muncul sebagai NAMA secret di README siren (`siren/README.md`, `siren-v2ray-push/README.md`, `siren-v2ray-push3/README.md` — instruksi dokumentasi, bukan nilai). `CLOUDFLARE_ACCOUNT_ID` tidak ada di mana pun. Tidak ada pemakaian `api.cloudflare.com` di script mana pun. |

**Kesimpulan: tes TIDAK BISA jalan sampai ada kredensial.** Sesuai instruksi tugas,
deploy dihentikan di sini — tidak ada Worker yang dibuat, tidak ada yang diubah
di aplikasi, tidak ada pesan ke Bos.

## Yang dibutuhkan (salah satu)

**Opsi A — API token (paling praktis untuk wrangler non-interaktif):**
- Cloudflare API token dengan izin **Workers Scripts: Edit** (+ **Account: Read**),
  dibuat di dashboard Cloudflare → My Profile → API Tokens → Create Token
  (template "Edit Cloudflare Workers" sudah mencakup izin yang perlu).
- **Account ID** akun Cloudflare yang sama (yang memiliki domain
  `xinquins.de5.net` dan tunnel `movie`/`clay`/`c387`).
- Dipakai sebagai env saat deploy: `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`.
- Token ini BUKAN tunnel token yang ada di `/etc/cloudflared/movie.env` — token itu
  hanya untuk menjalankan tunnel, tidak bisa memanggil API Workers.

**Opsi B — login wrangler (OAuth):**
- `npx wrangler login` di VM — membuka halaman login Cloudflare di browser,
  butuh Bos login ke akun Cloudflare-nya di browser lalu memberi otorisasi.
- Cocok kalau Bos tidak mau membuat API token; perlu sesi browser live.

Setelah salah satu tersedia, deploy tinggal:
```
cd ~/workspace/zona-cinema-fixall/workers-forward-proxy
npx wrangler deploy   # dengan CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID di env (opsi A)
```

## Yang sudah disiapkan (siap deploy, belum di-deploy)

`~/workspace/zona-cinema-fixall/workers-forward-proxy/`:
- `worker.js` — forward proxy minimal, **allowlist ketat** (bukan open proxy):
  `layarkaca21.dad`, `drakor.kita.mobi`, `sankavollerei.web.id`,
  `example.com` (kontrol), `lk21asia.com` (kontrol). Meneruskan method/headers/body,
  mengembalikan status + body apa adanya. UA default Chrome (beberapa host target
  memblokir UA non-browser — tv13 terbukti 403 untuk UA curl, 200 untuk UA Chrome).
  Host di luar allowlist → 403 dari Worker.
- `wrangler.toml` — nama `zc-forward-proxy-test`, `workers_dev = true`.

## Rencana uji (begitu Worker hidup)

Dari Railway/VM, 2x tiap target, lewat `https://<worker>.workers.dev/?u=<url-encoded-target>`:
- `https://layarkaca21.dad/` — target: 200 halaman asli (bukan "Attention Required!")
- `https://drakor.kita.mobi/` — target: 200 (bukan "Just a moment...")
- `https://sankavollerei.web.id/anime` — target: 200 (bukan "Just a moment...")
- Kontrol: `https://example.com/` (harus 200), `https://lk21asia.com/` (harus 522
  tembus — membuktikan proxy meneruskan apa adanya)
- Bandingkan dengan direct (semua 403/522 dari server).
- Catat latensi tiap request.

## Batas free tier (untuk referensi)

- 100.000 request/hari (free tier), CPU 10 ms/request, `workers.dev` subdomain gratis.
- Kalau nanti di-wiring ke aplikasi (BUKAN bagian tes ini): yang dibutuhkan adalah
  endpoint Worker + mengubah base fetch scraper untuk 3 host itu lewat Worker
  (atau per-target), plus memikirkan rate limit (100rb/hari dibagi seluruh trafik
  scraper) dan fakta bahwa Cloudflare target bisa saja memblokir egress Workers
  juga (beberapa situs mendeteksi header `CF-Worker` / range IP Workers) — hasil
  tes ini yang akan menjawabnya.

## Catatan

- Worker TIDAK dihapus — karena belum pernah dibuat. File di atas menunggu
  instruksi setelah kredensial tersedia.
- Jangan tanya token ke Bos lewat chat biasa tanpa jalur aman: API token sebaiknya
  dibuat Bos di dashboard Cloudflare-nya sendiri, lalu diberikan lewat jalur yang
  aman (atau login wrangler via browser).

## Verdict 02:0x WIB 5 Des 2026 — GAGAL, blokir level akun (bukan kode)
- Token baru Bos VERIFIED 200 (user c214b80e...). Akun: Haidliralimutan@gmail.com, id e884b94a...,
  subdomain workers.dev: haidliralimutan. Akun TIDAK punya domain/zone (Bos: "Pakai domain bawaan").
- Upload pertama 400 code 10021: compatibility_date 2026-12-05 "in the future" (server UTC masih 4 Des).
  Fix: 2026-12-04 di cf.py + wrangler.toml -> upload 200, deployment_id 3cbac515...
- Semua request 404 "error code: 1042" (termasuk root + kontrol example.com): route workers.dev
  default DISABLED untuk upload via API. Fix: POST /workers/scripts/<name>/subdomain
  {"enabled": true} -> 200 {"enabled": true}. (PUT ditolak 405 code 10405 — method harus POST.)
- Lalu semua request 500 "error code: 1101", termasuk hello-world minimal -> bukan salah kode.
  Diagnosis: GET /workers/scripts menunjukkan deployment_id '' untuk SEMUA script di akun
  (railway + siren dari 27 Okt, dan zc-forward-proxy-test). Upload ulang: deployment_id valid
  cacb4281... -> 5 detik kemudian '' (dicek +5 dtk dan +65 dtk). Cloudflare diam-diam
  membatalkan setiap deployment di akun ini. Siren + railway (dulu hidup) juga 1101 sekarang.
  Kesimpulan: akun di-flag mekanisme otomatis Cloudflare; Workers TIDAK BISA jalan di akun ini.
- Jalan keluar: (a) akun Cloudflare lain (butuh Bos); (b) tunggu flag lepas (waktu tak pasti);
  (c) relay UDP-via-TCP (butuh host ketiga, tidak ada). WARP juga mati dari VM + Railway.
- Yang tetap hidup: layarkaca21.dad 200 langsung dari Railway. Series-fallback tidak tergantung ini.
- File: worker.js = versi final (try/catch wrapper, tanpa flag); worker.js.v1-original = versi awal.
  cf.py punya perintah: verify, accounts, subdomain, enable_subdomain (POST), upload.

## Verdict akun BARU 03:13 WIB 5 Des 2026 — GAGAL juga, pola sama
- Bos bikin akun baru dadakan (Yuizeou@gmail.com, id f91211297deb00f42546570ccd85a1f3).
  Token baru VERIFIED 200 (user 716291eff0b845dfcc83f6c2857964e4).
- Akun baru BELUM punya workers.dev subdomain (GET 404 code 10007). Subdomain BISA dibuat via
  API: PUT /accounts/<id>/workers/subdomain {"subdomain": "yuizeou"} -> 200, terverifikasi via GET.
  (cf.py: perintah baru create_subdomain.)
- Upload Worker 200 (deployment_id 3f5e8c84... lalu 6d001df2... di upload ulang) + route enabled 200.
  TAPI deployment_id kembali '' dalam ~10 detik (dicek 2x), dan URL
  https://zc-forward-proxy-test.yuizeou.workers.dev/ gagal TLS handshake failure (alert 552)
  bahkan beberapa detik setelah upload (dicek langsung + 45 detik kemudian) — Worker tidak pernah jalan.
- Kesimpulan: akun baru ikut diblokir pola yang sama (deployment dibatalkan diam-diam).
  Jalur Workers tertutup untuk kedua akun Bos. Opsi tersisa drakor + Sanka: relay UDP-via-TCP
  (butuh host ketiga, tidak ada). layarkaca21.dad tetap 200 langsung dari Railway.

## VERDICT AKUN KETIGA 03:23 WIB 5 Des 2026 — JALAN (Ziyosenstore, ada domain)
- Bos bikin akun ketiga (Ziyosenstore@gmail.com, id ea1aab81dc8e22018131832d124a54fc,
  token user 773a467b...). Zone: xinquins.de5.net AKTIF + xinquins.ipv64.net pending.
  Subdomain workers.dev: "benxx" (sudah ada). Worker: zc-forward-proxy-test.benxx.workers.dev.
- Tes dari Railway (round 1 + round 2, konsisten):
  - root: 400 Usage (Worker jalan). example.com: 200 halaman asli (kontrol lolos).
  - layarkaca21.dad: 301 -> tv1.layarkaca21.dad -> 200 halaman asli
    (title "LayarKaca21 | Nonton Film Gratis Synopsis LK21", 0.31 dtk). RANTAI PENUH BERHASIL.
  - drakor.kita.mobi: 302 halaman asli (bukan "Just a moment"), 2x konsisten — challenge LOLOS.
    TAPI redirect target web69_on_drakor.kita.fit dari Worker: 530 Origin DNS error.
    Domain itu resolve normal dari Railway (IPv6 CF) dan direct curl 403 challenge — jadi
    530 adalah quirk DNS/origin dari egress Workers, bukan domain mati. Halaman drakor
    sebenarnya belum kebuka lewat Worker; perlu ditelusuri.
  - sankavollerei.web.id/anime: MASIH 403 "Just a moment..." dari egress Workers (2x).
  - lk21asia.com: 522 tembus (kontrol, origin memang down).
- Allowlist diperbaiki 2x: suffix .layarkaca21.dad (tv1) + .kita.fit (web69_on_... pakai
  underscore, jadi .drakor.kita.fit salah). Upload ulang langsung live (<5 dtk).
- KOREKSI PENTING: deployment_id '' di daftar script BUKAN sinyal revert. Di akun ini SEMUA
  script (cloudssh, huhu, sublink-worker, vlessv1, zc-forward-proxy-test) deployment_id-nya ''
  tapi Worker JALAN. Bukti sahih hanya tes live. Verdict akun lama + Yuizeou tetap berdiri
  (1101 live / TLS gagal live), tapi sinyal deployment_id tidak bisa dipakai lagi.
- Langkah berikut (sambung scraper Zona ke Worker) adalah langkah terpisah, butuh review Hermes.

## Tes 7 mirror lk21 (Bos 03:29 WIB 5 Des — "hajar semua", bareng Hermes)
- 7 host ditambah ke allowlist worker.js + ter-upload ke akun Ziyosenstore.
  Tes dari Railway (via Worker vs direct, Chrome UA):
  - tv13.lk21official.cc: via Worker 403 "Just a moment" (0.21 dtk) — direct 200 halaman asli
    330 KB. tv13 di-challenge dari egress Workers, bukan dari Railway.
  - lk21film.top: via Worker 200 (385 KB) = direct 200. LOLOS.
  - lk21layarkacafilm.vip: via Worker 200 (258 KB) = direct 200. LOLOS.
  - lk21-layarkaca21.fit: via Worker 200 (330 KB) = direct 200. LOLOS.
  - indoxximovie.biz: via Worker 200 (292 KB) = direct 200. LOLOS.
  - indoxxidlix.com: via Worker 200 (310 KB) = direct 200. LOLOS.
  - nontonfilm21.biz: via Worker 200 (198 KB) = direct 200. LOLOS.
- 6/7 lolos lewat Worker, byte-identik dengan direct (proxy transparan). Dikirim ke Hermes
  untuk review allowlist + cek tv13 dari gateway + pendapat soal penyambungan ke rantai
  fallback series / pengganti lk21asia. JANGAN deploy penyambungan sebelum review Hermes.
- Catatan Bos 03:30 WIB: genre 18+ tetap dipisah, jangan dicampur dengan genre normal.
