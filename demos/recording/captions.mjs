// captions.mjs — caption art as transparent 1920x1080 PNGs, rendered by headless Chromium.
// This ffmpeg build (Homebrew 9.0.1) has no drawtext/subtitles/ass (no libfreetype/libass), so
// captions are images composited with overlay=enable='between(t,a,b)'. It also means brand fonts
// and real typography instead of drawtext's single-line text.
//
//   node captions.mjs captions.json outdir
//   captions.json: [{ "id": "c1", "kind": "chapter", "text": "Open the room", "sub": "Jhonny declares ..." },
//                   { "id": "fast4", "kind": "badge", "text": "Sped up 4x" },
//                   { "id": "lbl-browser", "kind": "label", "text": "Jhonny · browser", "x": 40, "y": 40 }]
import { createRequire } from 'node:module';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// This repo's own checkout first (demos/recording/../..), then the main checkout.
const PW_CANDIDATES = [process.env.PLAYWRIGHT_FROM, resolve(HERE, '..', '..'), join(homedir(), 'WorkSpace', 'landfall')].filter(Boolean);
const PW_ROOT = PW_CANDIDATES.find((d) => existsSync(join(d, 'node_modules', '@playwright', 'test')));
if (!PW_ROOT) throw new Error(`@playwright/test not found under any of: ${PW_CANDIDATES.join(', ')}`);
const { chromium } = createRequire(join(PW_ROOT, 'package.json'))('@playwright/test');
const [specPath, outDir] = process.argv.slice(2);
const items = JSON.parse(readFileSync(specPath, 'utf8'));
mkdirSync(outDir, { recursive: true });

const esc = (s = '') => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const css = `
  html,body{margin:0;width:1920px;height:1080px;background:transparent;font-family:'IBM Plex Sans',-apple-system,'Helvetica Neue',sans-serif}
  .chapter{position:absolute;left:56px;bottom:56px;max-width:1200px;padding:22px 30px 24px;border-radius:16px;
           background:rgba(13,17,23,.86);box-shadow:0 0 0 1px rgba(240,246,252,.14),0 12px 40px rgba(0,0,0,.45)}
  .chapter .n{font:600 20px/1 ui-monospace,'SF Mono',monospace;color:#7ee2b8;letter-spacing:.04em;margin-bottom:10px}
  .chapter .t{font-weight:650;font-size:44px;line-height:1.1;color:#f0f6fc}
  .chapter .s{margin-top:10px;font-size:24px;line-height:1.3;color:#9da7b3}
  .badge{position:absolute;right:56px;bottom:72px;padding:12px 20px;border-radius:999px;background:#d29922;color:#0d1117;
         font:700 26px/1 -apple-system,sans-serif;letter-spacing:.02em;box-shadow:0 6px 24px rgba(0,0,0,.4)}
  .strip{position:absolute;left:96px;right:96px;bottom:14px;height:62px;display:flex;align-items:center;gap:22px;
         padding:0 26px;border-radius:12px;background:rgba(13,17,23,.9);box-shadow:0 0 0 1px rgba(240,246,252,.12)}
  .strip .n{font:600 20px/1 ui-monospace,'SF Mono',monospace;color:#7ee2b8;letter-spacing:.04em;white-space:nowrap}
  .strip .t{font-weight:650;font-size:30px;color:#f0f6fc;white-space:nowrap}
  .strip .s{font-size:24px;color:#9da7b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .card{position:absolute;inset:0;background:#0b0f14;display:flex;flex-direction:column;justify-content:center;padding:0 180px}
  .card .k{font:600 24px/1 ui-monospace,'SF Mono',monospace;color:#7ee2b8;letter-spacing:.08em;text-transform:uppercase;margin-bottom:28px}
  .card .t{font-weight:700;font-size:92px;line-height:1.02;color:#f0f6fc;letter-spacing:-.01em}
  .card .s{margin-top:26px;font-size:38px;line-height:1.3;color:#c9d1d9;max-width:1400px}
  .card .f{position:absolute;left:180px;right:180px;bottom:90px;font-size:27px;line-height:1.45;color:#a0a9b4;max-width:1500px}
  .phone-card{position:absolute;inset:0;background:#0b0f14;display:flex;align-items:center;gap:120px;padding:0 160px}
  .phone-card .l{flex:1}
  .phone-card .k{font:600 24px/1 ui-monospace,'SF Mono',monospace;color:#7ee2b8;letter-spacing:.08em;text-transform:uppercase;margin-bottom:24px}
  .phone-card .t{font-weight:700;font-size:68px;line-height:1.05;color:#f0f6fc}
  .phone-card .s{margin-top:24px;font-size:32px;line-height:1.35;color:#c9d1d9}
  .phone-card .f{margin-top:34px;font-size:20px;color:#8b949e}
  .phone{width:430px;height:880px;border-radius:64px;background:#1c2128;box-shadow:0 0 0 12px #2d333b,0 30px 80px rgba(0,0,0,.6);padding:34px 22px;display:flex;flex-direction:column;gap:18px;font-family:-apple-system,'SF Pro Text',sans-serif}
  .phone .bar{display:flex;justify-content:space-between;color:#8b949e;font-size:17px;padding:0 14px}
  .phone .hd{text-align:center;color:#e6edf3;font-weight:600;font-size:21px;padding-bottom:10px;border-bottom:1px solid #30363d}
  .phone .u{align-self:flex-end;max-width:84%;background:#2f81f7;color:#fff;border-radius:22px 22px 6px 22px;padding:14px 18px;font-size:19px;line-height:1.35}
  .phone .u .v{display:flex;align-items:center;gap:8px;font-size:14px;opacity:.85;margin-bottom:6px}
  .phone .u .v i{display:inline-block;width:3px;background:#fff;border-radius:2px}
  .phone .tool{align-self:flex-start;font:500 14px/1 ui-monospace,monospace;color:#7ee2b8;background:#12261e;border:1px solid #1f6f4a;border-radius:10px;padding:8px 12px}
  .phone .a{align-self:flex-start;max-width:92%;background:#262c36;color:#e6edf3;border-radius:22px 22px 22px 6px;padding:14px 18px;font-size:18px;line-height:1.42}
  .phone .ill{margin-top:auto;text-align:center;color:#6e7681;font-size:13px}
  .tag{position:absolute;left:36px;top:32px;display:flex;align-items:center;gap:14px;padding:14px 22px 14px 18px;border-radius:10px;
       background:rgba(0,17,65,.92);box-shadow:0 0 0 1px rgba(61,219,217,.45),0 10px 30px rgba(0,0,0,.45);font-family:'IBM Plex Sans',-apple-system,sans-serif}
  .tag i{width:10px;height:10px;border-radius:50%;background:#3ddbd9;box-shadow:0 0 0 4px rgba(61,219,217,.2)}
  .tag .t{font-weight:600;font-size:30px;line-height:1.15;color:#eef4ff}
  .speed{position:absolute;right:36px;top:32px;padding:10px 16px;border-radius:999px;background:#f1c21b;color:#04122e;
         font:600 22px/1 'IBM Plex Mono',ui-monospace,monospace;letter-spacing:.02em;box-shadow:0 6px 20px rgba(0,0,0,.4)}
  .note{position:absolute;right:36px;top:32px;padding:10px 16px;border-radius:8px;background:rgba(0,17,65,.9);color:#d0e2ff;
        font:500 21px/1.2 'IBM Plex Sans',-apple-system,sans-serif;box-shadow:0 0 0 1px rgba(166,200,255,.3)}
  .callout{position:absolute;padding:12px 18px;border-radius:10px;background:#3ddbd9;color:#001141;font:600 26px/1.2 'IBM Plex Sans',-apple-system,sans-serif;
           box-shadow:0 10px 30px rgba(0,0,0,.45);max-width:760px}
  .callout::after{content:'';position:absolute;width:0;height:0;border:12px solid transparent}
  .callout.up::after{left:var(--ax,40px);top:-22px;border-bottom-color:#3ddbd9}
  .callout.down::after{left:var(--ax,40px);bottom:-22px;border-top-color:#3ddbd9}
  .callout.none::after{display:none}
  .box{position:absolute;border:4px solid #3ddbd9;border-radius:8px;box-shadow:0 0 0 3px rgba(0,17,65,.55),0 0 24px rgba(61,219,217,.35)}
  .mask{position:absolute}
  .text{position:absolute;color:#eef4ff;font:600 28px/1.25 'IBM Plex Sans',-apple-system,sans-serif;text-shadow:0 2px 12px rgba(0,0,0,.6)}
  .label{position:absolute;padding:8px 14px;border-radius:8px;background:rgba(13,17,23,.8);color:#e6edf3;
         font:600 20px/1 -apple-system,sans-serif;box-shadow:0 0 0 1px rgba(240,246,252,.14)}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
for (const it of items) {
  let body = '';
  // Top-left chapter tag, top-right speed/note: nothing covers the bottom of the frame.
  if (it.kind === 'tag') body = `<div class="tag"><i></i><span class="t">${esc(it.text)}</span></div>`;
  if (it.kind === 'speed') body = `<div class="speed">${esc(it.text)}</div>`;
  if (it.kind === 'note') body = `<div class="note">${esc(it.text)}</div>`;
  // A pointer label; x/y is the box's top-left, ax the arrow's offset inside it, dir up|down.
  if (it.kind === 'box') body = `<div class="box" style="left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px${it.color ? ';border-color:' + it.color : ''}"></div>`;
  if (it.kind === 'mask') body = `<div class="mask" style="left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px;background:${it.color || '#0d1117'}"></div>`;
  if (it.kind === 'text') body = `<div class="text" style="left:${it.x}px;top:${it.y}px;${it.width ? 'width:' + it.width + 'px;' : ''}${it.size ? 'font-size:' + it.size + 'px;' : ''}${it.align ? 'text-align:' + it.align + ';' : ''}${it.color ? 'color:' + it.color : ''}">${esc(it.text)}</div>`;
  if (it.kind === 'callout') body = `<div class="callout ${it.dir || 'up'}" style="left:${it.x}px;top:${it.y}px;--ax:${it.ax ?? 40}px">${esc(it.text)}</div>`;
  // A full-frame slide written as its own HTML document (opaque).
  if (it.kind === 'html') {
    // By URL, so a slide can link the shared slide kit next to it; fonts must be ready before the shot.
    await page.goto('file://' + resolve(it.file), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(outDir, `${it.id}.png`) });
    continue;
  }
  if (it.kind === 'chapter') body = `<div class="chapter">${it.n ? `<div class="n">${esc(it.n)}</div>` : ''}<div class="t">${esc(it.text)}</div>${it.sub ? `<div class="s">${esc(it.sub)}</div>` : ''}</div>`;
  if (it.kind === 'badge') body = `<div class="badge">${esc(it.text)}</div>`;
  if (it.kind === 'label') body = `<div class="label" style="left:${it.x}px;top:${it.y}px">${esc(it.text)}</div>`;
  // One line under a quad: chapter number, title, one short line of what is happening.
  if (it.kind === 'strip') body = `<div class="strip">${it.n ? `<span class="n">${esc(it.n)}</span>` : ''}<span class="t">${esc(it.text)}</span>${it.sub ? `<span class="s">${esc(it.sub)}</span>` : ''}</div>`;
  // A full frame: title card, end card.
  if (it.kind === 'card') body = `<div class="card">${it.n ? `<div class="k">${esc(it.n)}</div>` : ''}<div class="t">${esc(it.text)}</div>${it.sub ? `<div class="s">${esc(it.sub)}</div>` : ''}${it.foot ? `<div class="f">${esc(it.foot)}</div>` : ''}</div>`;
  // A slide with a phone mock-up: left text, right a chat (it.user, it.tools[], it.answer).
  if (it.kind === 'phone') body = `<div class="phone-card"><div class="l">${it.n ? `<div class="k">${esc(it.n)}</div>` : ''}<div class="t">${esc(it.text)}</div>${it.sub ? `<div class="s">${esc(it.sub)}</div>` : ''}${it.foot ? `<div class="f">${esc(it.foot)}</div>` : ''}</div><div class="phone"><div class="bar"><span>10:21</span><span>5G</span></div><div class="hd">Claude</div><div class="u"><div class="v"><i style="height:8px"></i><i style="height:14px"></i><i style="height:10px"></i><i style="height:16px"></i><i style="height:9px"></i>voice</div>${esc(it.user)}</div>${(it.tools || []).map((x) => `<div class="tool">${esc(x)}</div>`).join('')}<div class="a">${esc(it.answer)}</div><div class="ill">${esc(it.ill || 'Illustration')}</div></div></div>`;
  // Several labels on one transparent frame, e.g. a name on each pane of a quad.
  if (it.kind === 'labels') body = it.items.map((l) => `<div class="label" style="left:${l.x}px;top:${l.y}px">${esc(l.text)}</div>`).join('');
  // The chapter tag, centred: for a quad, where the four panes meet.
  if (it.kind === 'tagc') body = `<div class="tag" style="left:50%;top:calc(50% - 14px);transform:translate(-50%,-100%)"><i></i><span class="t">${esc(it.text)}</span></div>`;
  await page.setContent(`<!doctype html><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&family=Silkscreen:wght@400;700&display=swap"><style>${css}</style>${body}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(outDir, `${it.id}.png`), omitBackground: true });
}
await browser.close();
console.log(JSON.stringify({ rendered: items.map((i) => `${i.id}.png`) }));
