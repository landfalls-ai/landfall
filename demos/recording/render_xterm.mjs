// render_xterm.mjs: render an asciicast (v2 or v3) to H.264 MP4 through xterm.js in headless
// Chromium, frame-accurately: the cast is replayed on a virtual clock, a frame is screenshotted only
// when the terminal changed, and PNG frames are piped into ffmpeg.
//
//   node render_xterm.mjs <cast> <out.mp4> [--wallclock | --no-wallclock] [--from 8] [--to 13]
//        [--fps 30] [--speed 1] [--idle 2] [--font-size 15] [--dsf 2] [--title "jhonny: claude"]
//        [--theme github-dark]
//
// Two clocks:
//   wallclock  file time == wall time: no idle limit, speed 1, and the video runs to the cast's
//              meta.duration_s (the moment the cast was closed), not to its last output event.
//              This is what compose.py needs: it places every stream at its start_epoch_ms and
//              assumes each second of file is a second of wall time. It is the DEFAULT whenever
//              <cast>.meta.json exists and neither --idle nor --speed is given.
//   compressed idle gaps capped at --idle (default 2 s), sped up by --speed; ends 1 s after the last
//              output. For a standalone clip only: its timeline is NOT wall time. --no-wallclock
//              forces it.
// Either way <out.mp4>.render.json records {mode, start_epoch_ms, duration_s, ...}; compose.py
// refuses a video whose sidecar says "compressed".
//
// Playwright is resolved from a checkout that has it installed (read-only use of its node_modules).
import { createRequire } from 'node:module';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// This repo's own checkout first (demos/recording/../..), then the main checkout.
const PW_CANDIDATES = [process.env.PLAYWRIGHT_FROM, resolve(HERE, '..', '..'), join(homedir(), 'WorkSpace', 'landfall')].filter(Boolean);
const DEMO_HOME = process.env.LANDFALL_DEMO_HOME || join(homedir(), '.landfall-demo');
const PW_ROOT = PW_CANDIDATES.find((d) => existsSync(join(d, 'node_modules', '@playwright', 'test')));
if (!PW_ROOT) throw new Error(`@playwright/test not found under any of: ${PW_CANDIDATES.join(', ')}`);
const { chromium } = createRequire(join(PW_ROOT, 'package.json'))('@playwright/test');

const args = process.argv.slice(2);
const [castPath, outPath] = args;
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const has = (k) => args.includes(`--${k}`);
const die = (msg) => {
  console.error(`render_xterm: ${msg}`);
  process.exit(2);
};
const metaPath = `${castPath}.meta.json`;
const META = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : null;
if (has('wallclock') && has('no-wallclock')) die('--wallclock and --no-wallclock together');
if (has('wallclock') && (has('idle') || (has('speed') && Number(opt('speed')) !== 1))) {
  die('--wallclock renders at wall time: it takes no --idle and no --speed other than 1');
}
const WALLCLOCK = has('wallclock') || (!has('no-wallclock') && META !== null && !has('idle') && !has('speed'));
if (WALLCLOCK && !META) console.error(`render_xterm: warning: no ${metaPath}; the video ends at the last output event, not when the cast was closed`);
const FPS = Number(opt('fps', 30));
const SPEED = WALLCLOCK ? 1 : Number(opt('speed', 1));
const IDLE = WALLCLOCK ? Infinity : Number(opt('idle', 2));
const FROM = Number(opt('from', 0));
const TO = opt('to') ? Number(opt('to')) : Infinity;
const FONT = Number(opt('font-size', 15));
const DSF = Number(opt('dsf', 2));
const TITLE = opt('title', '');
const LH = Number(opt('line-height', 1.0));

const THEMES = {
  'github-dark': {
    background: '#0d1117', foreground: '#e6edf3', cursor: '#e6edf3', selectionBackground: '#264f78',
    black: '#484f58', red: '#ff7b72', green: '#3fb950', yellow: '#d29922', blue: '#58a6ff', magenta: '#bc8cff',
    cyan: '#39c5cf', white: '#b1bac4', brightBlack: '#6e7681', brightRed: '#ffa198', brightGreen: '#56d364',
    brightYellow: '#e3b341', brightBlue: '#79c0ff', brightMagenta: '#d2a8ff', brightCyan: '#56d4dd', brightWhite: '#ffffff',
  },
};
const theme = THEMES[opt('theme', 'github-dark')];

// ---- parse the cast (v2: absolute times; v3: intervals) onto the adjusted timeline -------------
const lines = readFileSync(castPath, 'utf8').split('\n').filter(Boolean);
const header = JSON.parse(lines[0]);
const cols = header.width ?? header.term?.cols;
const rows = header.height ?? header.term?.rows;
const events = [];
let prevRaw = 0;
let adj = 0;
for (const l of lines.slice(1)) {
  const [t, code, data] = JSON.parse(l);
  const raw = header.version === 3 ? prevRaw + t : t;
  adj += Math.min(raw - prevRaw, IDLE) / SPEED;
  prevRaw = raw;
  if (code === 'o') events.push({ t: adj, data });
}
const lastT = events.length ? events[events.length - 1].t : 0;
const total = Math.min(TO, WALLCLOCK ? (META ? Number(META.duration_s) : lastT) : lastT + 1);
if (!(total > FROM)) die(`nothing to render: from ${FROM} s, to ${total} s`);
const START_EPOCH_MS = WALLCLOCK ? (META?.start_epoch_ms ?? header.x_start_epoch_ms ?? null) : null;

// ---- page -------------------------------------------------------------------------------------
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: DSF, viewport: { width: 2400, height: 1600 } });
await page.setContent(`<!doctype html><html><head><style>
  html,body{margin:0;background:${opt('bg', '#0b0f14')}}
  #frame{display:inline-block;padding:0;margin:0;background:${theme.background};border-radius:12px;overflow:hidden;
         box-shadow:0 0 0 1px #30363d}
  #bar{height:34px;display:${TITLE ? 'flex' : 'none'};align-items:center;gap:8px;padding:0 14px;background:#161b22;
       border-bottom:1px solid #30363d;font:500 13px -apple-system,system-ui,sans-serif;color:#8b949e}
  .dot{width:12px;height:12px;border-radius:50%} #bar .t{margin-left:10px}
  #term{padding:14px 16px}
  .xterm-viewport{overflow:hidden!important} .xterm .xterm-scrollable-element > .scrollbar{display:none!important}
</style></head><body><div id="frame"><div id="bar"><span class="dot" style="background:#ff5f57"></span>
<span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span>
<span class="t">${TITLE}</span></div><div id="term"></div></div></body></html>`);
await page.addStyleTag({ path: join(DEMO_HOME, 'xt/node_modules/@xterm/xterm/css/xterm.css') });
await page.addScriptTag({ path: join(DEMO_HOME, 'xt/node_modules/@xterm/xterm/lib/xterm.js') });
await page.evaluate(
  async ({ cols, rows, FONT, theme, LH }) => {
    await document.fonts.ready;
    const term = new window.Terminal({
      cols, rows, fontSize: FONT, lineHeight: LH, cursorBlink: false, scrollback: 0,
      fontFamily: "ui-monospace, 'SF Mono', Menlo, 'Apple Symbols', monospace", theme,
      allowProposedApi: true, customGlyphs: true, drawBoldTextInBrightColors: false,
    });
    term.open(document.getElementById('term'));
    window.term = term;
    window.feed = (chunks) => new Promise((res) => term.write(chunks.join(''), res));
  },
  { cols, rows, FONT, theme, LH },
);
const frame = page.locator('#frame');
const box = await frame.boundingBox();
const W = Math.round(box.width * DSF) & ~1;
const H = Math.round(box.height * DSF) & ~1;

// ---- ffmpeg sink ------------------------------------------------------------------------------
const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
  '-vf', `crop=${W}:${H}:0:0,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-tune', 'animation',
  '-movflags', '+faststart', outPath], { stdio: ['pipe', 'inherit', 'inherit'] });

let i = 0;
let ei = 0;
let last = null;
let shots = 0;
const t0 = Date.now();
// fast-forward to FROM without screenshots
const pre = [];
while (ei < events.length && events[ei].t < FROM) pre.push(events[ei++].data);
if (pre.length) await page.evaluate((c) => window.feed(c), pre);
// exactly round((total - FROM) * FPS) frames, so the file lasts (total - FROM) seconds
const NFRAMES = Math.max(1, Math.round((total - FROM) * FPS));
for (let t = FROM; i < NFRAMES; t = FROM + ++i / FPS) {
  const chunk = [];
  while (ei < events.length && events[ei].t <= t) chunk.push(events[ei++].data);
  if (chunk.length) await page.evaluate((c) => window.feed(c), chunk);
  if (chunk.length || !last) {
    last = await frame.screenshot({ type: 'png', omitBackground: false });
    shots++;
  }
  if (!ff.stdin.write(last)) await new Promise((r) => ff.stdin.once('drain', r));
}
ff.stdin.end();
await new Promise((r) => ff.on('close', r));
await browser.close();
const sidecar = {
  cast: castPath, out: outPath, mode: WALLCLOCK ? 'wallclock' : 'compressed',
  start_epoch_ms: START_EPOCH_MS === null ? null : START_EPOCH_MS + FROM * 1000,
  duration_s: +(NFRAMES / FPS).toFixed(3), fps: FPS, from: FROM, to: TO === Infinity ? null : TO,
  idle: WALLCLOCK ? null : IDLE, speed: SPEED, cast_mtime_ms: statSync(castPath).mtimeMs,
  argv: process.argv.slice(2),
};
writeFileSync(`${outPath}.render.json`, JSON.stringify(sidecar, null, 2));
console.log(JSON.stringify({ out: outPath, mode: sidecar.mode, start_epoch_ms: sidecar.start_epoch_ms, frames: i,
  screenshots: shots, size: `${W}x${H}`, cols, rows, seconds: sidecar.duration_s, renderMs: Date.now() - t0 }));
