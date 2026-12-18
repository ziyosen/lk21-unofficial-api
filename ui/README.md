# Zona Cinema UI (Astro)

Migrasi 18 Des 2026 dari single HTML inline ke Astro static (keluhan Bos:
scroll berat). Build output ke `../public/` yang disajikan `express.static`
di VM — API tetap Railway, player/logic tidak berubah.

- `src/pages/index.astro` — shell + meta OG (siap posting FB)
- `src/styles/zona.css` — CSS lama, backdrop/filter blur berat dibuang
- `src/scripts/app.js` — JS vanilla lama; hls.js lazy-load saat Putar

Build: `cd ui && npm install && npm run build`
