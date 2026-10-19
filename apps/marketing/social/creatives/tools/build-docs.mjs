// build-docs.mjs: each ../*.html document to a PDF of 1080x1350 pages (a LinkedIn document post) and a PNG of
// its first page, in Chromium at deviceScaleFactor 1.
//
//   node build-docs.mjs                    # every document next to this folder
//   node build-docs.mjs limits-doc         # one
//   node build-docs.mjs --pngs /some/dir   # also write every page as a PNG there, to look at
//
// The source HTML links tools/doc.css; the build inlines that stylesheet, the app's own fonts (Ploni Esh and
// Ploni ML from libs/warroom-ui/src/ds/assets/fonts, base64) and the brand mark (the pixel peak from
// apps/marketing/src/assets/sprites, one SVG per ground) so a page makes no network request. The build fails,
// and writes nothing for that document, when a page asks the network for anything, when a font did not load,
// when any text a person can read holds an em or en dash, when the number of pages differs from
// body[data-pages], when a brand mark is missing, or when a page's copy runs into its strip or past the page.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..', '..');
const { chromium } = createRequire(join(repoRoot, 'package.json'))('@playwright/test');
const outDir = resolve(here, '..');
const fontsDir = join(repoRoot, 'libs', 'warroom-ui', 'src', 'ds', 'assets', 'fonts');
const marksDir = join(repoRoot, 'apps', 'marketing', 'src', 'assets', 'sprites');

const PAGE = { width: 1080, height: 1350 };
const FAMILIES = ['Ploni Esh', 'Ploni ML'];
// The faces libs/warroom-ui/src/ds/fonts.css ships, same weights.
const FONTS = [
  ['Ploni Esh', 'ploni-esh-regular.otf', 400],
  ['Ploni Esh', 'ploni-esh-medium.otf', 500],
  ['Ploni Esh', 'ploni-esh-demibold.otf', 600],
  ['Ploni Esh', 'ploni-esh-bold.otf', 700],
  ['Ploni Esh', 'ploni-esh-ultrabold.otf', 800],
  ['Ploni ML', 'ploni-regular.otf', 400],
  ['Ploni ML', 'ploni-medium.otf', 500],
  ['Ploni ML', 'ploni-demibold.otf', 600],
  ['Ploni ML', 'ploni-bold.otf', 700],
];
const MARKS = { light: 'mark-onlight.svg', dark: 'mark-ondeepsea.svg' };

const argv = process.argv.slice(2);
const pngsAt = argv.indexOf('--pngs');
const pngDir = pngsAt >= 0 ? resolve(argv[pngsAt + 1]) : null;
const names = argv.filter((a, i) => a !== '--pngs' && i !== pngsAt + 1);
const targets = names.length
  ? names
  : readdirSync(outDir).filter((f) => f.endsWith('.html')).map((f) => f.slice(0, -5));
if (pngDir) mkdirSync(pngDir, { recursive: true });

const fontCss = FONTS.map(([family, file, weight]) => {
  const b64 = readFileSync(join(fontsDir, file)).toString('base64');
  return `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;font-display:block;src:url(data:font/otf;base64,${b64}) format('opentype');}`;
}).join('\n');
const css = readFileSync(join(here, 'doc.css'), 'utf8');
const marks = Object.fromEntries(
  Object.entries(MARKS).map(([k, f]) => [k, readFileSync(join(marksDir, f), 'utf8').replace(/\s*style="[^"]*"/, '').trim()]),
);
const linkTag = /<link rel="stylesheet" href="tools\/doc\.css">/;
const markTag = /<span class="mark" data-mark="(\w+)"><\/span>/g;

const browser = await chromium.launch();
let failed = 0;
for (const name of targets) {
  const file = join(outDir, `${name}.html`);
  const source = readFileSync(file, 'utf8');
  const problems = [];
  if (!linkTag.test(source)) problems.push('the source does not link tools/doc.css');
  const html = source
    .replace(linkTag, `<style>\n${fontCss}\n${css}\n</style>`)
    .replace(markTag, (whole, ground) => {
      if (!marks[ground]) {
        problems.push(`unknown mark ground "${ground}"`);
        return whole;
      }
      return `<span class="mark">${marks[ground]}</span>`;
    });
  if (problems.length) {
    failed++;
    console.error(`FAIL ${name}: ${problems.join('; ')}`);
    continue;
  }
  const page = await browser.newPage({ viewport: PAGE, deviceScaleFactor: 1 });
  const external = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('about:') && !u.startsWith('data:')) external.push(u);
  });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => Promise.allSettled([...document.fonts].map((f) => f.load())).then(() => document.fonts.ready));
  const report = await page.evaluate(
    ({ families, pageH }) => {
      const text = document.body.innerText;
      const dashes = [...text].filter((ch) => ch === '–' || ch === '—').length;
      const faces = [...document.fonts];
      const missing = families
        .filter((f) => !faces.some((ff) => ff.family.replace(/"/g, '') === f && ff.status === 'loaded'))
        .concat(faces.filter((f) => f.status !== 'loaded').map((f) => `${f.family} ${f.weight} (${f.status})`));
      const slides = [...document.querySelectorAll('section.slide')];
      const problems = [];
      slides.forEach((s, i) => {
        const r = s.getBoundingClientRect();
        if (Math.round(r.height) !== pageH) problems.push(`page ${i + 1} is ${Math.round(r.height)}px tall`);
        if (Math.round(r.top) !== i * pageH) problems.push(`page ${i + 1} starts at ${Math.round(r.top)}`);
        for (const el of s.querySelectorAll('*')) {
          const b = el.getBoundingClientRect();
          if (b.width === 0 && b.height === 0) continue;
          if (b.right > r.right + 0.5 || b.bottom > r.bottom + 0.5 || b.left < r.left - 0.5 || b.top < r.top - 0.5) {
            problems.push(`page ${i + 1}: ${el.className || el.tagName} spills past the page`);
            break;
          }
        }
        if (!s.querySelector('.brand .mark svg')) problems.push(`page ${i + 1}: no brand mark`);
        const copy = s.querySelector('.copy')?.getBoundingClientRect();
        const strip = s.querySelector('.strip')?.getBoundingClientRect();
        if (!strip) problems.push(`page ${i + 1}: no strip`);
        if (copy && strip && copy.bottom + 24 > strip.top) {
          problems.push(`page ${i + 1}: copy ends ${Math.round(copy.bottom - r.top)}, strip starts ${Math.round(strip.top - r.top)}`);
        }
        const pg = s.querySelector('.pg')?.textContent.trim();
        if (pg !== `${i + 1} / ${slides.length}`) problems.push(`page ${i + 1}: page number reads "${pg}"`);
      });
      const expected = Number(document.body.dataset.pages);
      if (slides.length !== expected) problems.push(`${slides.length} pages, body[data-pages] says ${expected}`);
      const loaded = faces.filter((f) => f.status === 'loaded').length;
      return { dashes, missing, loaded, problems, pages: slides.length, title: document.body.dataset.title };
    },
    { families: FAMILIES, pageH: PAGE.height },
  );
  problems.push(...report.problems);
  if (external.length) problems.push(`network requests: ${external.join(', ')}`);
  if (report.dashes) problems.push(`${report.dashes} em/en dash(es) in visible text`);
  if (report.missing.length) problems.push(`fonts not ready: ${report.missing.join(', ')}`);
  if (problems.length) {
    failed++;
    console.error(`FAIL ${name}: ${problems.join('; ')}`);
  } else {
    const pdf = join(outDir, `${name}.pdf`);
    await page.pdf({
      path: pdf,
      width: `${PAGE.width}px`,
      height: `${PAGE.height}px`,
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    await page.screenshot({ path: join(outDir, `${name}-p1.png`), clip: { x: 0, y: 0, ...PAGE } });
    if (pngDir) {
      for (let i = 0; i < report.pages; i++) {
        await page.screenshot({
          path: join(pngDir, `${name}-p${String(i + 1).padStart(2, '0')}.png`),
          fullPage: true,
          clip: { x: 0, y: i * PAGE.height, ...PAGE },
        });
      }
    }
    const kb = Math.round(statSync(pdf).size / 1024);
    console.log(`ok   ${name}.pdf: ${report.pages} pages, ${kb} KB, "${report.title}"; ${report.loaded} faces loaded, 0 dashes, 0 requests`);
  }
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
