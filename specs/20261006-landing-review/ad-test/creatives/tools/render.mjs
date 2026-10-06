// render.mjs: each ../*.html page to a same-named PNG, in Chromium at deviceScaleFactor 1.
//
//   node render.mjs              # every page next to this folder
//   node render.mjs a-img1-1200x1200
//
// The page decides its own size (body.sq is 1200x1200, body.li is 1200x627). The render fails, and writes
// nothing, when a page asks the network for anything, when a font did not load, when any text a person can
// read holds an em or en dash, when content spills past the canvas, or when a line of the product strip wraps.
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// The repo's own @playwright/test (a root devDependency), or PLAYWRIGHT_PATH pointing at a playwright package.
const repoRoot = resolve(here, '..', '..', '..', '..', '..');
const { chromium } = process.env.PLAYWRIGHT_PATH
  ? createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH)
  : createRequire(join(repoRoot, 'package.json'))('@playwright/test');
const outDir = resolve(here, '..');
const names = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(outDir).filter((f) => f.endsWith('.html')).map((f) => f.slice(0, -5));

const SIZES = { sq: [1200, 1200], li: [1200, 627] };
const FAMILIES = ['IBM Plex Sans', 'IBM Plex Mono', 'Silkscreen', 'Press Start 2P'];

const browser = await chromium.launch();
let failed = 0;
for (const name of names) {
  const file = join(outDir, `${name}.html`);
  const kind = name.endsWith('1200x627') ? 'li' : 'sq';
  const [width, height] = SIZES[kind];
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const external = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('file:') && !u.startsWith('data:')) external.push(u);
  });
  await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
  // Load every embedded face (not only the ones the layout asked for), so a broken face fails the render.
  await page.evaluate(() => Promise.allSettled([...document.fonts].map((f) => f.load())).then(() => document.fonts.ready));
  const report = await page.evaluate((families) => {
    const text = document.body.innerText;
    const dashes = [...text].filter((ch) => ch === '\u2013' || ch === '\u2014').length;
    const faces = [...document.fonts];
    const missing = families.filter((f) => !faces.some((ff) => ff.family.replace(/"/g, '') === f && ff.status === 'loaded'))
      .concat(faces.filter((f) => f.status !== 'loaded').map((f) => `${f.family} ${f.weight} (${f.status})`));
    const loaded = faces.filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.weight);
    const over = [...document.querySelectorAll('body *')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5 || r.left < -0.5 || r.top < -0.5);
      })
      .map((el) => el.className || el.tagName);
    // The product band must clear the strip, and the top copy must clear the band.
    const box = (sel) => document.querySelector(sel)?.getBoundingClientRect();
    const band = box('.band'), strip = box('.strip'), copy = box('.copy') || box('.top');
    const crowd = [];
    if (band && strip && band.bottom + 8 > strip.top) crowd.push(`band ends ${Math.round(band.bottom)}, strip starts ${Math.round(strip.top)}`);
    if (band && copy && copy.bottom + 8 > band.top) crowd.push(`copy ends ${Math.round(copy.bottom)}, band starts ${Math.round(band.top)}`);
    // The strip is identical on every image only while each of its two lines stays on one line.
    const wraps = ['.strip .l1', '.strip .l2'].filter((sel) => {
      const el = document.querySelector(sel);
      if (!el) return true;
      return el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight) * 1.5;
    });
    return { dashes, missing, loaded, over, crowd, wraps, bodyClass: document.body.className, text };
  }, FAMILIES);
  const problems = [];
  if (external.length) problems.push(`network requests: ${external.join(', ')}`);
  if (report.dashes) problems.push(`${report.dashes} em/en dash(es) in visible text`);
  if (report.missing.length) problems.push(`fonts not ready: ${report.missing.join(', ')}`);
  if (!report.bodyClass.includes(kind)) problems.push(`body class "${report.bodyClass}" does not match ${kind}`);
  if (report.over.length) problems.push(`spills past the canvas: ${[...new Set(report.over)].join(', ')}`);
  if (report.crowd.length) problems.push(`crowded: ${report.crowd.join('; ')}`);
  if (report.wraps.length) problems.push(`strip line missing or wraps: ${report.wraps.join(', ')}`);
  if (problems.length) {
    failed++;
    console.error(`FAIL ${name}: ${problems.join('; ')}`);
  } else {
    await page.screenshot({ path: join(outDir, `${name}.png`), clip: { x: 0, y: 0, width, height } });
    console.log(`ok   ${name}.png ${width}x${height}, fonts: ${report.loaded.length} faces loaded, 0 dashes, 0 requests`);
  }
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
