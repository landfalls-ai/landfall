// browser_rec.mjs: one long-lived, headed Chrome per person, recorded as ONE continuous video.
//
// The process owns a Playwright persistent context (a dedicated profile dir per person, so the
// operator signs in by hand once and the profile keeps the session), and exposes a tiny control
// API on 127.0.0.1 so separate script steps (curl, the terminal driver, a composer) can act on
// the same live page without re-launching it. This tool never types a password: sign-in is the
// operator's, by hand, before /record/start.
//
//   node browser_rec.mjs --person jhonny --port 7811 [--viewport 1440x810] [--dsf 2]
//        [--video 1920x1080] [--fps 30] [--url <start url>] [--backup-webm] [--headless]
//        [--profile <dir>] [--out <dir>] [--cursor]
//
// Every endpoint takes its arguments as query params OR a JSON body (body wins).
//   GET  /status
//   POST /goto          {url, waitUntil?}
//   POST /click         {selector | text | role+name, smooth?, timeout?}
//   POST /hover         {selector | text | role+name, smooth?, timeout?}
//   POST /type          {selector | text, value, delay?, clear?, enter?, timeout?}
//                       no delay: human pace (40-120 ms/char, small hesitations); delay: fixed ms
//                       no selector/text: types into whatever has focus
//   POST /press         {key, selector?, count?}          e.g. "Enter", "Meta+K", "Escape"
//   POST /wait_text     {text | regex, flags?, selector?, exact?, timeout?}  200, or 408 on timeout
//   POST /run           {fn: "async (page, ctx) => { ... return x }", args?, timeout?}
//                       or the raw function source as the body. Runs in THIS process, returns
//                       {ok, result}. ctx = {context, args, log, marker, sleep}.
//   POST /marker        {label}
//   POST /screenshot
//   POST /record/start  returns {path, start_epoch_ms} (t=0 = the first real frame)
//   POST /record/stop   returns the meta (also written next to the mp4 as .meta.json)
//   POST /quit
//
// Recording = page.screencast (JPEG frames, quality 92) -> a wall-clock frame clock -> ffmpeg
// libx264 CRF 18 into a fragmented MP4 (a crash leaves a playable file). Playwright's own
// recordVideo is VP8 at a fixed 1 Mbit/s, too soft for text at 1080p; --backup-webm keeps it
// anyway as a second, independent recording.
//
// --cursor draws a pointer in the page (screencast frames carry no OS cursor) and makes /click and
// /hover glide to their target instead of teleporting, so a viewer can follow the hand.
//
// Requests carrying an Origin or Sec-Fetch-* header, or a Host other than 127.0.0.1/localhost:<port>,
// are refused: /run is code execution, so no web page (including the one being recorded) may reach it.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);
const flag = (k) => argv.includes(`--${k}`);

// @playwright/test is resolved from a checkout that has it installed; the first that exists wins.
// This repo's own checkout first (demos/recording/../..), then the main checkout.
const PW_CANDIDATES = [process.env.PLAYWRIGHT_FROM, resolve(HERE, '..', '..'), join(homedir(), 'WorkSpace', 'landfall')].filter(Boolean);
const PW_ROOT = PW_CANDIDATES.find((d) => existsSync(join(d, 'node_modules', '@playwright', 'test')));
if (!PW_ROOT) throw new Error(`@playwright/test not found under any of: ${PW_CANDIDATES.join(', ')}`);
const { chromium } = createRequire(join(PW_ROOT, 'package.json'))('@playwright/test');

const PERSON = opt('person', 'test');
const PORT = Number(opt('port', 7811));
const [VW, VH] = opt('viewport', '1440x810').split('x').map(Number);
const DSF = Number(opt('dsf', 2));
const [OW, OH] = opt('video', '1920x1080').split('x').map(Number);
const FPS = Number(opt('fps', 30));
const DEMO_HOME = process.env.LANDFALL_DEMO_HOME || join(homedir(), '.landfall-demo');
const OUT = resolve(opt('out', join(DEMO_HOME, 'out', 'browser')));
const PROFILE = resolve(opt('profile', join(DEMO_HOME, 'profiles', PERSON)));
const CURSOR = flag('cursor');
// A silent microphone for every take that is not a voice take (see the launch args).
const SILENT_WAV = join(DEMO_HOME, 'vo', 'silence-48k.wav');
if (!existsSync(SILENT_WAV)) {
  mkdirSync(dirname(SILENT_WAV), { recursive: true });
  const n = 48000 * 2; // two seconds of 16-bit mono zeros, looped by Chrome
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(48000, 24);
  b.writeUInt32LE(96000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  writeFileSync(SILENT_WAV, b);
}
mkdirSync(OUT, { recursive: true });
mkdirSync(PROFILE, { recursive: true });
const logPath = join(OUT, `${PERSON}.log.jsonl`);
const log = (kind, extra = {}) => appendFileSync(logPath, JSON.stringify({ epoch_ms: Date.now(), kind, ...extra }) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const context = await chromium.launchPersistentContext(PROFILE, {
  channel: 'chrome',
  headless: flag('headless'),
  viewport: { width: VW, height: VH },
  deviceScaleFactor: DSF,
  colorScheme: 'dark',
  // The incident's own clock is UTC (the sim, the agents, the typed times). A browser in local
  // time shows 09:xx beside an agent saying 06:xx, so both recorders run in UTC by default.
  timezoneId: opt('tz', 'UTC'),
  // A headed window that is covered or minimised is throttled by Chrome, and a throttled page
  // paints no screencast frames. These keep it painting.
  args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
         '--disable-background-timer-throttling', '--hide-crash-restore-bubble',
         // Sound (operator directive, 2026-09-30): a room joins its voice conversation on page load,
         // mic on, and two recorder browsers on one Mac would otherwise play each other through the
         // speakers. So every recorder is muted (--mute-audio: nothing plays out of the computer) and
         // its microphone is a SILENT file, never the real mic and never Chrome's beeping test tone.
         // A voice take passes --fake-mic-file <spoken English WAV> instead; stop the seat as soon as
         // the take ends, because Chrome loops that file for as long as the page is open.
         // --audio-out lifts the mute (only for a take that needs to hear the room live).
         ...(flag('audio-out') ? [] : ['--mute-audio']),
         '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
         `--use-file-for-fake-audio-capture=${opt('fake-mic-file') || SILENT_WAV}`],
  ...(flag('backup-webm') ? { recordVideo: { dir: join(OUT, `${PERSON}-webm`), size: { width: OW, height: OH } } } : {}),
});
const page = context.pages()[0] ?? (await context.newPage());

// ---- the in-page pointer (--cursor) ------------------------------------------------------------
const CURSOR_SCRIPT = `(() => {
  const install = () => {
    if (document.getElementById('__rec_cursor')) return;
    const c = document.createElement('div');
    c.id = '__rec_cursor';
    c.style.cssText = 'position:fixed;left:0;top:0;width:24px;height:24px;pointer-events:none;z-index:2147483647;transform:translate(-200px,-200px);will-change:transform';
    c.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    const at = (e) => { c.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'; };
    addEventListener('mousemove', at, true);
    addEventListener('mousedown', () => { c.style.filter = 'drop-shadow(0 0 6px #58a6ff)'; }, true);
    addEventListener('mouseup', () => { c.style.filter = ''; }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();`;
let mouse = { x: VW / 2, y: VH / 2 };
if (CURSOR) {
  await context.addInitScript(CURSOR_SCRIPT);
  await page.evaluate(CURSOR_SCRIPT).catch(() => {});
}
if (opt('url')) await page.goto(opt('url'));

async function glideTo(x, y) {
  const dist = Math.hypot(x - mouse.x, y - mouse.y);
  const steps = Math.max(8, Math.min(45, Math.round(dist / 14)));
  await page.mouse.move(x, y, { steps });
  mouse = { x, y };
}

// ---- recording -----------------------------------------------------------------------------------
let rec = null; // { ff, startEpochMs, frames, latest, timer, path, chapters }

async function startRecording() {
  if (rec) return rec;
  const path = join(OUT, `${PERSON}-${new Date().toISOString().replace(/[:.]/g, '-')}.mp4`);
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-',
    '-vf', `scale=${OW}:${OH}:flags=lanczos:force_original_aspect_ratio=decrease:out_range=tv,pad=${OW}:${OH}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-g', String(FPS * 2),
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof', path], { stdio: ['pipe', 'inherit', 'inherit'] });
  rec = { ff, path, frames: 0, latest: null, startEpochMs: null, screencastFrames: 0, chapters: [] };
  const r = rec;
  await page.screencast.start({
    size: { width: OW, height: OH },
    quality: 92,
    onFrame: ({ data }) => {
      r.latest = data;
      r.screencastFrames++;
      if (r.startEpochMs === null) {
        r.startEpochMs = Date.now(); // t=0 of the file is the first real frame
        log('record.start', { path, startEpochMs: r.startEpochMs });
      }
    },
  });
  // The frame clock: emit exactly as many frames as wall time says are due, repeating the last
  // screencast frame when the page did not repaint. Keeps file time == wall time over hours.
  r.timer = setInterval(() => {
    if (!r.latest) return;
    const due = Math.floor(((Date.now() - r.startEpochMs) / 1000) * FPS) + 1;
    while (r.frames < due) {
      r.ff.stdin.write(r.latest);
      r.frames++;
    }
  }, 1000 / FPS / 2);
  return rec;
}

async function stopRecording() {
  if (!rec) return null;
  const r = rec;
  rec = null;
  clearInterval(r.timer);
  await page.screencast.stop();
  r.ff.stdin.end();
  await new Promise((res) => r.ff.on('close', res));
  const meta = { person: PERSON, video: r.path, start_epoch_ms: r.startEpochMs, end_epoch_ms: Date.now(),
    frames: r.frames, fps: FPS, screencast_frames: r.screencastFrames, viewport: `${VW}x${VH}@${DSF}x`, size: `${OW}x${OH}`,
    chapters: r.chapters };
  writeFileSync(r.path + '.meta.json', JSON.stringify(meta, null, 2));
  log('record.stop', meta);
  return meta;
}

// ---- locating things -------------------------------------------------------------------------
// selector: any Playwright selector. text: a label, placeholder or visible text. role+name: ARIA.
async function locate(p, prefer = 'click') {
  const exact = !!p.exact;
  if (p.selector) return page.locator(p.selector).first();
  if (p.role) return page.getByRole(p.role, p.name ? { name: p.name, exact } : {}).first();
  if (p.text) {
    const order = prefer === 'input'
      ? [page.getByLabel(p.text, { exact }), page.getByPlaceholder(p.text, { exact }), page.getByRole('textbox', { name: p.text, exact })]
      : [page.getByRole('button', { name: p.text, exact }), page.getByRole('link', { name: p.text, exact }), page.getByLabel(p.text, { exact })];
    for (const cand of order) if (await cand.count()) return cand.first();
    return page.getByText(p.text, { exact }).first();
  }
  return null;
}

async function pointAt(loc, timeout) {
  await loc.waitFor({ state: 'visible', timeout });
  await loc.scrollIntoViewIfNeeded({ timeout });
  const box = await loc.boundingBox();
  if (!box) throw new Error('target has no box');
  const jitter = () => (Math.random() - 0.5) * 0.3;
  return { x: box.x + box.width * (0.5 + jitter()), y: box.y + box.height * (0.5 + jitter()) };
}

async function humanType(value, fixedDelay) {
  if (fixedDelay !== undefined && fixedDelay !== null && fixedDelay !== '') {
    await page.keyboard.type(value, { delay: Number(fixedDelay) });
    return;
  }
  for (const ch of value) {
    await page.keyboard.type(ch);
    let d = 40 + Math.random() * 80;
    if (' ,.;:'.includes(ch) && Math.random() < 0.08) d += 250 + Math.random() * 450; // small hesitations
    await sleep(d);
  }
}

function jsonable(v) {
  if (v === undefined) return null;
  try { return JSON.parse(JSON.stringify(v)); } catch { return String(v); }
}

function addMarker(label) {
  const epoch_ms = Date.now();
  const entry = { epoch_ms, label };
  if (rec?.startEpochMs) {
    entry.t = (epoch_ms - rec.startEpochMs) / 1000;
    rec.chapters.push(entry);
  }
  log('marker', entry);
  return { ok: true, recording: !!rec, ...entry };
}

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms))]);

// ---- HTTP --------------------------------------------------------------------------------------
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);
const readBody = (req) => new Promise((res, rej) => {
  let b = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { b += c; if (b.length > 4e6) rej(new Error('body too large')); });
  req.on('end', () => res(b));
  req.on('error', rej);
});

const server = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const reply = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.headers.origin || Object.keys(req.headers).some((h) => h.startsWith('sec-fetch-'))) return reply(403, { error: 'browser-originated requests are refused' });
  if (!ALLOWED_HOSTS.has(req.headers.host ?? '')) return reply(403, { error: 'bad Host header' });
  try {
    const raw = req.method === 'POST' ? await readBody(req) : '';
    let body = {};
    let rawSource = null;
    if (raw.trim()) {
      try { body = JSON.parse(raw); } catch { rawSource = raw; }
      if (typeof body !== 'object' || body === null || Array.isArray(body)) body = {};
    }
    const p = { ...Object.fromEntries(u.searchParams), ...body };
    const timeout = Number(p.timeout ?? 15000);

    if (u.pathname === '/status') return reply(200, { person: PERSON, url: page.url(), title: await page.title().catch(() => null),
      recording: !!rec, startEpochMs: rec?.startEpochMs ?? null, frames: rec?.frames ?? 0, path: rec?.path ?? null,
      profile: PROFILE, cursor: CURSOR, pid: process.pid });
    if (req.method !== 'POST') return reply(405, { error: 'POST' });

    if (u.pathname === '/goto') {
      await page.goto(p.url, p.waitUntil ? { waitUntil: p.waitUntil } : {});
      log('goto', { url: page.url() });
      return reply(200, { url: page.url() });
    }
    if (u.pathname === '/click' || u.pathname === '/hover') {
      const loc = await locate(p, 'click');
      if (!loc) return reply(400, { error: 'selector, text or role required' });
      const smooth = p.smooth === undefined ? CURSOR : [true, 'true', '1'].includes(p.smooth);
      if (smooth) {
        const { x, y } = await pointAt(loc, timeout);
        await glideTo(x, y);
        if (u.pathname === '/click') { await sleep(80 + Math.random() * 120); await page.mouse.down(); await sleep(60); await page.mouse.up(); }
      } else if (u.pathname === '/click') {
        await loc.click({ timeout });
      } else {
        await loc.hover({ timeout });
      }
      log(u.pathname.slice(1), { selector: p.selector, text: p.text, role: p.role, name: p.name, smooth });
      return reply(200, { ok: true });
    }
    if (u.pathname === '/type') {
      if (typeof p.value !== 'string') return reply(400, { error: 'value (string) required' });
      const loc = await locate(p, 'input');
      if (loc) {
        if (CURSOR) { const { x, y } = await pointAt(loc, timeout); await glideTo(x, y); }
        await loc.click({ timeout });
        if ([true, 'true', '1'].includes(p.clear)) await loc.fill('', { timeout });
      }
      const t0 = Date.now();
      await humanType(p.value, p.delay);
      if ([true, 'true', '1'].includes(p.enter)) { await sleep(350 + Math.random() * 400); await page.keyboard.press('Enter'); }
      log('type', { selector: p.selector, text: p.text, chars: p.value.length });
      return reply(200, { ok: true, chars: p.value.length, started_epoch_ms: t0, ended_epoch_ms: Date.now() });
    }
    if (u.pathname === '/press') {
      if (!p.key) return reply(400, { error: 'key required' });
      const n = Number(p.count ?? 1);
      for (let i = 0; i < n; i++) {
        if (p.selector) await page.locator(p.selector).first().press(p.key, { timeout });
        else await page.keyboard.press(p.key);
        if (i < n - 1) await sleep(120);
      }
      log('press', { key: p.key, count: n });
      return reply(200, { ok: true });
    }
    if (u.pathname === '/wait_text') {
      if (!p.text && !p.regex) return reply(400, { error: 'text or regex required' });
      const scope = p.selector ? page.locator(p.selector) : page;
      const target = p.regex ? new RegExp(p.regex, p.flags ?? '') : p.text;
      const t0 = Date.now();
      try {
        await scope.getByText(target, p.regex ? {} : { exact: !!p.exact }).first().waitFor({ state: 'visible', timeout: Number(p.timeout ?? 30000) });
      } catch (err) {
        return reply(408, { ok: false, waited_ms: Date.now() - t0, error: String(err).split('\n')[0] });
      }
      log('wait_text', { text: p.text, regex: p.regex, waited_ms: Date.now() - t0 });
      return reply(200, { ok: true, waited_ms: Date.now() - t0 });
    }
    if (u.pathname === '/run') {
      const src = typeof p.fn === 'string' ? p.fn : typeof p.source === 'string' ? p.source : rawSource;
      if (!src) return reply(400, { error: 'fn (function source) required' });
      const fn = (0, eval)(`(${src})`);
      if (typeof fn !== 'function') return reply(400, { error: 'source did not evaluate to a function' });
      const t0 = Date.now();
      const result = await withTimeout(Promise.resolve(fn(page, { context, args: p.args ?? null, log, marker: addMarker, sleep })),
        Number(p.timeout ?? 60000), '/run');
      log('run', { ms: Date.now() - t0 });
      return reply(200, { ok: true, result: jsonable(result), ms: Date.now() - t0 });
    }
    if (u.pathname === '/marker') return reply(200, addMarker(p.label ?? ''));
    if (u.pathname === '/screenshot') { const f = join(OUT, `${PERSON}-${Date.now()}.png`); await page.screenshot({ path: f }); return reply(200, { path: f }); }
    if (u.pathname === '/record/start') {
      const r = await startRecording();
      const t0 = Date.now();
      while (r.startEpochMs === null && Date.now() - t0 < 5000) await sleep(20);
      return reply(200, { path: r.path, start_epoch_ms: r.startEpochMs, recording: true,
        ...(r.startEpochMs === null ? { warning: 'no frame yet: start_epoch_ms is set by the first painted frame; read /status' } : {}) });
    }
    if (u.pathname === '/record/stop') return reply(200, (await stopRecording()) ?? { recording: false });
    if (u.pathname === '/quit') {
      const meta = await stopRecording();
      reply(200, meta ?? { ok: true });
      server.close();
      await context.close(); // finalises the --backup-webm file, if any
      process.exit(0);
    }
    return reply(404, { error: 'unknown' });
  } catch (err) {
    return reply(500, { error: String(err).split('\n')[0] });
  }
});
server.listen(PORT, '127.0.0.1', () => {
  log('ready', { port: PORT, profile: PROFILE });
  console.log(JSON.stringify({ ready: true, port: PORT, profile: PROFILE, pid: process.pid, playwright_from: PW_ROOT }));
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, async () => { await stopRecording(); await context.close(); process.exit(0); });
