import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    // No data-URI inlining of small assets, mirrored in vite.ssr.config.ts.
    // Prerendering (scripts/prerender.mjs) bakes the SSR build's asset URLs
    // into static HTML that this client build's bundle then hydrates; the two
    // builds must agree on every asset URL, and React does not repair
    // attribute differences on hydration, so a disagreement is not a warning
    // but a broken image. With inlining, agreement depends on both builds
    // making the same inline-or-emit choice per asset (they demonstrably do
    // not: the SSR build never inlines); with it off, every asset is a
    // content-hashed file in both builds and the URLs agree by construction.
    // Cost: the few sub-4KB SVGs (the brand mark) become ordinary requests
    // instead of data URIs, each cached immutably by hash.
    assetsInlineLimit: 0,
  },
  server: {
    port: 4175,
  },
});
