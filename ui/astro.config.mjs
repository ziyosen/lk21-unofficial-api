import { defineConfig } from 'astro/config';

// UI Zona Cinema: Astro static, output langsung ke ../public yang
// disajikan express.static di VM (server-app.js). Tanpa framework JS
// di client — hanya satu script vanilla kecil (island manual).
export default defineConfig({
  outDir: '../public',
  build: { assets: '_astro', inlineStylesheets: 'never' },
  compressHTML: true,
});
