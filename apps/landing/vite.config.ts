import { defineConfig } from 'vite';

// Pure static HTML/CSS — no framework, no JS at all. Deliberate: zero
// render-blocking script, zero hydration cost, instant paint, fully
// crawlable without executing anything. The whole page is index.html.
export default defineConfig({
  server: {
    port: 4174,
  },
});
