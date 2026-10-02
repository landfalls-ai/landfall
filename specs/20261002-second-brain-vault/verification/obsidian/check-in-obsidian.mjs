// Inspects a vault from INSIDE Obsidian, over its debugging port: the app's own metadata cache says
// which links resolve, which block ids exist, how properties are typed, and what the Bases and
// Canvas views draw. Usage: node obsidian-check.mjs <out dir> <label>
import { chromium } from '@playwright/test';
const [out, label] = process.argv.slice(2);
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = browser.contexts()[0];
let page = null;
for (let i = 0; i < 40 && !page; i++) {
  for (const p of ctx.pages()) { if (await p.evaluate((want) => Boolean(window.app?.vault) && (!want || window.app.vault.getName() === want), process.argv[4] ?? '').catch(() => false)) { page = p; break; } }
  if (!page) await new Promise((r) => setTimeout(r, 500));
}
if (!page) { console.log('no Obsidian vault window found; pages:', ctx.pages().map((p) => p.url())); process.exit(1); }
await page.setViewportSize({ width: 1500, height: 1000 }).catch(() => {});
const shot = async (name) => { await page.waitForTimeout(1200); await page.screenshot({ path: `${out}/${label}-${name}.png` }).then(() => console.log('shot', name)).catch((e) => console.log('shot failed', name, e.message.slice(0, 120))); };
// close any first-run dialog
await page.evaluate(() => document.querySelectorAll('.modal-close-button').forEach((b) => b.click()));
const info = await page.evaluate(async () => {
  const app = window.app;
  // wait for the index
  for (let i = 0; i < 60; i++) { const md = app.vault.getMarkdownFiles(); if (md.length && md.every((f) => app.metadataCache.getFileCache(f))) break; await new Promise((r) => setTimeout(r, 250)); }
  await new Promise((r) => setTimeout(r, 1500));
  const files = app.vault.getFiles();
  const md = app.vault.getMarkdownFiles();
  const unresolved = [];
  for (const [src, m] of Object.entries(app.metadataCache.unresolvedLinks)) for (const [target, n] of Object.entries(m)) unresolved.push(`${src} -> ${target} (${n})`);
  let links = 0, blockLinks = 0, blockOk = 0, headingLinks = 0; const blockBad = []; const blockKinds = {};
  for (const f of md) {
    const c = app.metadataCache.getFileCache(f) ?? {};
    for (const l of [...(c.links ?? []), ...(c.frontmatterLinks ?? []), ...(c.embeds ?? [])]) {
      links++;
      const [linkpath, sub] = l.link.split('#');
      if (!sub) continue;
      const dest = app.metadataCache.getFirstLinkpathDest(linkpath || f.path, f.path);
      if (sub.startsWith('^')) {
        blockLinks++;
        const dc = dest ? app.metadataCache.getFileCache(dest) : null;
        const b = dc?.blocks?.[sub.slice(1).toLowerCase()];
        if (b) {
          blockOk++;
          // what kind of section does Obsidian attach the id to?
          const sec = (dc.sections ?? []).find((s) => s.id === sub.slice(1) || (s.position.start.line <= b.position.start.line && s.position.end.line >= b.position.end.line));
          const k = sec ? sec.type : 'unknown'; blockKinds[k] = (blockKinds[k] ?? 0) + 1;
        } else blockBad.push(`${f.path} -> ${l.link}`);
      } else headingLinks++;
    }
  }
  const types = {};
  for (const name of ['contested', 'incident_count', 'aliases', 'tags', 'created', 'incidents', 'assumed', 'lens']) {
    const tm = app.metadataTypeManager;
    types[name] = tm?.getAssignedType?.(name) ?? tm?.properties?.[name]?.type ?? tm?.types?.[name]?.type ?? 'n/a';
  }
  const lesson = md.find((f) => f.path.startsWith('lessons/'));
  const fm = lesson ? app.metadataCache.getFileCache(lesson)?.frontmatter : null;
  const withAliases = md.filter((f) => (app.metadataCache.getFileCache(f)?.frontmatter?.aliases ?? []).length).map((f) => `${f.path}: ${JSON.stringify(app.metadataCache.getFileCache(f).frontmatter.aliases)}`);
  const redirects = md.filter((f) => app.metadataCache.getFileCache(f)?.frontmatter?.type === 'redirect').map((f) => f.path);
  const tags = Object.keys(app.metadataCache.getTags?.() ?? {});
  const core = app.internalPlugins?.plugins ?? {};
  return {
    version: (navigator.userAgent.match(/obsidian\/([\d.]+)/) ?? [])[1], vault: app.vault.getName(), files: files.length, markdown: md.length,
    byExt: files.reduce((a, f) => ((a[f.extension] = (a[f.extension] ?? 0) + 1), a), {}),
    links, headingLinks, blockLinks, blockOk, blockBad, blockKinds, unresolvedCount: unresolved.length, unresolved: unresolved.slice(0, 12),
    types, sampleFrontmatterKeys: fm ? Object.keys(fm) : null, withAliases, redirects, tags: tags.slice(0, 30),
    bases: { exists: Boolean(core.bases), enabled: core.bases?.enabled ?? null }, canvas: { enabled: core.canvas?.enabled ?? null },
    lessonPath: lesson?.path ?? null,
  };
});
console.log(JSON.stringify(info, null, 1));
const open = async (path) => page.evaluate(async (p) => { await window.app.workspace.openLinkText(p, '', false); await new Promise((r) => setTimeout(r, 1500)); const v = window.app.workspace.activeLeaf?.view; return { type: v?.getViewType?.(), file: v?.file?.path ?? null, state: v?.getState?.()?.mode ?? null }; }, path);
const reading = () => page.evaluate(async () => { const v = window.app.workspace.activeLeaf?.view; if (v?.getViewType?.() === 'markdown') { const s = v.getState(); s.mode = 'preview'; await v.setState(s, { history: false }); } });
console.log('start:', JSON.stringify(await open('Start here.md'))); await reading(); await shot('1-start');
if (info.lessonPath) { console.log('lesson:', JSON.stringify(await open(info.lessonPath))); await reading(); await shot('2-lesson'); }
// follow one evidence link the way a click does, and see where Obsidian lands
const firstBlock = await page.evaluate(() => { const app = window.app; for (const f of app.vault.getMarkdownFiles()) { if (!f.path.startsWith('lessons/')) continue; for (const l of app.metadataCache.getFileCache(f)?.links ?? []) if (l.link.includes('#^')) return { from: f.path, link: l.link }; } return null; });
if (firstBlock) {
  const landed = await page.evaluate(async ({ from, link }) => { const app = window.app; await app.workspace.openLinkText(link, from, false); await new Promise((r) => setTimeout(r, 1800)); const v = app.workspace.activeLeaf?.view; const flashing = document.querySelector('.is-flashing'); return { file: v?.file?.path, eState: Boolean(flashing), flashText: flashing ? flashing.textContent.trim().slice(0, 160) : null, flashClass: flashing ? flashing.className : null }; }, firstBlock);
  console.log('evidence link', firstBlock.link, '->', JSON.stringify(landed)); await shot('3-evidence');
}
const base = await open('views/Lessons.base'); 
const baseDom = await page.evaluate(() => { const leaf = window.app.workspace.activeLeaf.view.containerEl; return { rows: leaf.querySelectorAll('.bases-tr, .bases-table-row, tr, .bases-row').length, text: leaf.innerText.replace(/\s+/g, ' ').slice(0, 500), err: leaf.querySelector('.bases-error, .mod-error')?.textContent?.slice(0, 200) ?? null }; });
console.log('base view:', JSON.stringify(base), JSON.stringify(baseDom)); await shot('4-base');
const canvas = await open('maps/Architecture.canvas');
const canvasInfo = await page.evaluate(() => { const v = window.app.workspace.activeLeaf.view; const c = v.canvas; return c ? { nodes: c.nodes?.size ?? null, edges: c.edges?.size ?? null, labels: [...(c.edges?.values?.() ?? [])].map((e) => e.label).slice(0, 5) } : null; });
console.log('canvas view:', JSON.stringify(canvas), JSON.stringify(canvasInfo));
await page.evaluate(() => window.app.workspace.activeLeaf.view.canvas?.zoomToFit?.()); await shot('5-canvas');
// the graph of the whole vault
await page.evaluate(async () => { await window.app.commands.executeCommandById('graph:open'); await new Promise((r) => setTimeout(r, 3500)); }); await shot('6-graph');
await browser.close();
