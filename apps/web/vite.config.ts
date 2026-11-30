import { defineConfig } from "vite";

export default defineConfig({
  build: {
    // Vite inlines assets under 4 KiB as data: URLs, and the CSP `font-src 'self'`
    // blocks data: fonts. With 0, every font is a file in dist/assets.
    assetsInlineLimit: 0,
  },
});
