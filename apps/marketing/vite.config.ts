import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 4173,
  },
  build: {
    // Never inline an asset as a data URI, even a tiny one.
    //
    // This page is prerendered at build time (scripts/prerender.mjs) and
    // hydrated in the browser, and hydration compares the client's first render
    // against the prerendered markup. Vite's default 4096-byte inline threshold
    // is applied per build config, so an asset near that boundary can be inlined
    // by one of this app's two builds (client, SSR) and emitted as a file by the
    // other, which puts a different `src` on the same `<img>` in each and is a
    // hydration mismatch React does not repair.
    //
    // Pinning both configs to 0 makes the two builds agree by construction
    // rather than by both happening to land on the same side of a threshold.
    // The cost is a handful of extra requests for the small brand marks, which
    // are cached immutably by hash and served over HTTP/2.
    assetsInlineLimit: 0,
  },
});
