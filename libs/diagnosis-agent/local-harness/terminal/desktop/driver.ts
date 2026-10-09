// desktop/driver.ts - the Claude desktop app as a participant's screen.
//
// Everything here is confined to the Claude app:
//   - see: capture ONLY Claude's window (`screencapture -x -o -l <windowId>`,
//     never the whole screen, never -R) and read it with Vision (ocr.swift),
//     lines with their boxes when a step has to click one;
//   - type: bring Claude to the front, READ the frontmost process into a
//     variable, abort unless it is "Claude", then send the key, each as its own
//     osascript call (the shape of the hand-tested dtype.sh and dkey.sh);
//   - click: click.swift posts a CGEvent at a screen point, and itself refuses
//     unless Claude is frontmost and the point is inside Claude's window;
//   - find: winid.swift names the window, winbounds.swift measures it.
// The Swift helpers compile on demand with swiftc into the run directory.
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { consolePaneLines, findBox, normalizeOcr, joinButtonBelow, keyCommand, keystrokeCommand, ocrMatches, parseBoxes, screenPoint, type OcrBox, type OcrRead } from './match';

const HERE = __dirname;
const execFileAsync = promisify(execFile);

/** The desktop leg cannot go on safely (Claude is not frontmost, no window, a
 * missing permission). The runner stops sending to the desktop after one. */
export class DesktopAbort extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopAbort';
  }
}

/** A desktop step could not find what it was asked to click or read. The
 * desktop is fine; the step is marked failed and the story goes on. */
export class DesktopMiss extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopMiss';
  }
}

export interface DesktopTools {
  dir: string;
  ocr: string;
  winid: string;
  winbounds: string;
  click: string;
}

/** Compile the helpers into `dir` if they are not there yet. */
export function ensureDesktopTools(dir: string, log: (l: string) => void): DesktopTools {
  mkdirSync(dir, { recursive: true });
  const build = (name: 'ocr' | 'winid' | 'winbounds' | 'click'): string => {
    const out = join(dir, name);
    const src = join(HERE, `${name}.swift`);
    // Rebuilt when the source is newer than the binary (the ocr helper gained --boxes).
    if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) return out;
    const r = spawnSync('swiftc', ['-O', src, '-o', out], { stdio: 'pipe', timeout: 300_000 });
    if (r.status !== 0 || !existsSync(out)) throw new DesktopAbort(`swiftc could not build ${name}.swift: ${r.stderr?.toString().slice(-300)}`);
    log(`desktop: built ${out}`);
    return out;
  };
  return { dir, ocr: build('ocr'), winid: build('winid'), winbounds: build('winbounds'), click: build('click') };
}

/** The id of Claude's largest window, or null when it has none. */
export function claudeWindowId(tools: DesktopTools): number | null {
  const out = execFileSync(tools.winid, ['Claude'], { encoding: 'utf8', timeout: 10_000 }).trim();
  const id = Number(out);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Claude's window bounds in screen points. */
export function claudeBounds(tools: DesktopTools): { x: number; y: number; w: number; h: number } {
  const [x, y, w, h] = execFileSync(tools.winbounds, ['Claude'], { encoding: 'utf8', timeout: 10_000 }).trim().split(/\s+/).map(Number);
  if (!(w > 0 && h > 0)) throw new DesktopAbort('the Claude app has no window on screen');
  return { x, y, w, h };
}

/** Capture Claude's window to `path` (png, or jpg by extension). Never the
 * screen: with no window id it throws. */
export function captureClaude(tools: DesktopTools, path: string, windowId?: number | null): void {
  const id = windowId ?? claudeWindowId(tools);
  if (id === null) throw new DesktopAbort('the Claude app has no window to capture');
  const args = ['-x', '-o', ...(path.endsWith('.jpg') ? ['-t', 'jpg'] : []), '-l', String(id), path];
  const r = spawnSync('screencapture', args, { stdio: 'pipe', timeout: 15_000 });
  if (r.status !== 0 || !existsSync(path) || statSync(path).size === 0) {
    throw new DesktopAbort(`screencapture of the Claude window ${id} failed: ${r.stderr?.toString().trim() || `exit ${r.status}`} (is Screen Recording allowed for this terminal?)`);
  }
}

/** The text lines Vision reads in an image. */
export function ocrImage(tools: DesktopTools, path: string): string[] {
  const r = spawnSync(tools.ocr, [path], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) throw new DesktopAbort(`ocr failed on ${path}: ${r.stderr?.trim() || `exit ${r.status}`}`);
  return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** The text lines with their boxes. */
export function ocrBoxesOf(tools: DesktopTools, path: string): OcrRead {
  const r = spawnSync(tools.ocr, ['--boxes', path], { encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) throw new DesktopAbort(`ocr failed on ${path}: ${r.stderr?.trim() || `exit ${r.status}`}`);
  return parseBoxes(r.stdout);
}

/** The frontmost process's name, or null when it cannot be read. */
export function frontmostProcess(): string | null {
  const r = spawnSync('osascript', ['-e', 'tell application "System Events" to get name of first process whose frontmost is true'], { encoding: 'utf8', timeout: 10_000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Activate Claude, read the frontmost process, and abort unless it is Claude. */
function frontOrAbort(what: string, settleSeconds = 0.4): void {
  const r = spawnSync('osascript', ['-e', 'tell application "Claude" to activate'], { encoding: 'utf8', timeout: 10_000 });
  if (r.status !== 0) throw new DesktopAbort(`${what}: could not activate Claude: ${r.stderr.trim()}`);
  spawnSync('sleep', [String(settleSeconds)]);
  const front = frontmostProcess();
  if (front !== 'Claude') throw new DesktopAbort(`${what}: nothing was sent, the frontmost process is ${front ?? 'unknown'}, not Claude`);
}

function sendCommand(command: string, what: string): void {
  const r = spawnSync('osascript', ['-e', command], { encoding: 'utf8', timeout: 30_000 });
  if (r.status !== 0) throw new DesktopAbort(`${what}: osascript failed: ${r.stderr.trim()} (is Accessibility allowed for this terminal?)`);
}

/** Type `text` into Claude and, with `submit`, press Return after a moment. */
export function typeIntoClaude(text: string, submit = true): void {
  frontOrAbort('desktop-type');
  sendCommand(keystrokeCommand(text), 'desktop-type');
  if (submit) {
    spawnSync('sleep', ['0.3']);
    frontOrAbort('desktop-type (Return)', 0.1);
    sendCommand(keyCommand('Return'), 'desktop-type (Return)');
  }
}

/** Press one key in Claude (`Return`, `Escape`, `5`, `Cmd+N`). */
export function pressInClaude(key: string): void {
  frontOrAbort('desktop-press');
  sendCommand(keyCommand(key), 'desktop-press');
}

/** Click a screen point in Claude's window `count` times (0.5 s apart). The
 * click helper refuses unless Claude is frontmost and the point is inside it. */
export function clickInClaude(tools: DesktopTools, point: { x: number; y: number }, count = 2): void {
  frontOrAbort('desktop-click', 0.3);
  const r = spawnSync(tools.click, [String(point.x), String(point.y), String(count)], { encoding: 'utf8', timeout: 30_000 });
  if (r.status === 4) throw new DesktopAbort(`desktop-click: ${r.stderr.trim()}`);
  if (r.status !== 0) throw new DesktopAbort(`desktop-click: click helper failed: ${r.stderr.trim() || `exit ${r.status}`}`);
}

/** One capture of Claude's window, read with Vision, with the window's bounds. */
export function lookAtClaude(tools: DesktopTools, file: string): { read: OcrRead; bounds: { x: number; y: number; w: number; h: number } } {
  captureClaude(tools, file);
  const read = ocrBoxesOf(tools, file);
  writeFileSync(`${file}.txt`, `${read.boxes.map((b) => b.text).join('\n')}\n`);
  return { read, bounds: claudeBounds(tools) };
}

/** Find a line of text in a fresh capture and click it (twice by default: the
 * first click on a button or tab in the console pane only focuses the pane).
 * Returns the box it clicked. Throws DesktopMiss when the text is not on screen. */
export function clickText(tools: DesktopTools, file: string, text: string, opts: { times?: number; exact?: boolean; belowY?: number; pane?: boolean; attempts?: number } = {}): OcrBox {
  const attempts = opts.attempts ?? 5;
  let lastRead = '';
  for (let i = 0; i < attempts; i += 1) {
    // The pane redraws a moment after the previous click: look again before giving up.
    const { read, bounds } = lookAtClaude(tools, file);
    const box = findBox(read, text, opts);
    if (box) {
      clickInClaude(tools, screenPoint(box, read, bounds), opts.times ?? 2);
      spawnSync('sleep', ['0.6']);
      return box;
    }
    lastRead = read.boxes.slice(0, 12).map((b) => b.text).join(' / ').slice(0, 200);
    spawnSync('sleep', ['0.9']);
  }
  throw new DesktopMiss(`"${text}" is not on the Claude window after ${attempts} looks (read: ${lastRead})`);
}

/** Is the console pane showing a line that satisfies `test`, on a fresh look? */
function paneShows(tools: DesktopTools, file: string, test: (normalizedLines: string[]) => boolean): boolean {
  const { read } = lookAtClaude(tools, file);
  return test(consolePaneLines(read).map(normalizeOcr));
}

export type DashboardTarget = { kind: 'shared' } | { kind: 'mine' } | { kind: 'person'; name: string };

/** Open the Wall tab and one dashboard in the console pane, confirming each by what the pane then says.
 * The tab: its header reads "Landfall . Wall"; a click that did not take (the pane was redrawing, the
 * first click only focused it) is made again, up to three times. The dashboard: the shared wall and
 * `mine` by their chips ("Shared wall", clipped to "Shared ..." in an older mod, and "mine"); a person
 * by the chip with their name, which an older mod clips to "collab-... 2" for everybody, in which case
 * `Next dashboard` is pressed until the pane's header reads "<name>'s dashboard". Returns how it got there. */
export function openDashboard(tools: DesktopTools, dir: string, target: DashboardTarget): string {
  let how = '';
  let onWall = false;
  for (let i = 0; i < 3 && !onWall; i += 1) {
    clickText(tools, join(dir, 'wall-tab.png'), 'Wall', { times: 2, exact: true, pane: true });
    onWall = paneShows(tools, join(dir, 'wall-check.png'), (lines) => lines.some((l) => l === 'landfall wall'));
    if (!onWall) spawnSync('sleep', ['0.8']);
  }
  how += onWall ? 'Wall tab' : 'Wall tab (not confirmed)';
  const chip = target.kind === 'shared' ? 'Shared' : target.kind === 'mine' ? 'mine' : target.name;
  // A dashboard with no widget yet is headed "<name> has not shared a dashboard yet" instead of "<name>'s dashboard".
  const header = target.kind === 'person' ? new RegExp(`${normalizeOcr(target.name)} (s dashboard|has not shared)`) : null;
  // The chips carry a widget count ("mine 1") and a person's chip appears only once the wall has read
  // their dashboard (it re-reads every 15 s). So: look for the chip a few times; if it is not there, step
  // through the dashboards with Next dashboard until the header names the person; if that fails too, press
  // Refresh and go round again.
  for (let round = 0; round < 3; round += 1) {
    try {
      clickText(tools, join(dir, 'chip.png'), chip, { times: 2, pane: true, attempts: round === 0 ? 3 : 2 });
      how += `, chip "${chip}"`;
      if (!header || paneShows(tools, join(dir, 'chip-check.png'), (lines) => lines.some((l) => header.test(l)))) return how;
    } catch (err) {
      if (!(err instanceof DesktopMiss)) throw err;
      if (target.kind !== 'person') {
        if (round === 2) throw err;
      } else how += `, no chip "${chip}"`;
    }
    if (header) {
      // Already there (a chip click that was not confirmed, an earlier round)?
      if (paneShows(tools, join(dir, 'next-check.png'), (lines) => lines.some((l) => header.test(l)))) return `${how}, already on it`;
      try {
        for (let i = 0; i < 5; i += 1) {
          clickText(tools, join(dir, 'next.png'), 'Next dashboard', { times: 1, pane: true, attempts: 2 });
          if (paneShows(tools, join(dir, 'next-check.png'), (lines) => lines.some((l) => header.test(l)))) return `${how}, Next dashboard x${i + 1}`;
        }
      } catch (err) {
        // A tall dashboard pushes the buttons below the pane's fold: not an error, go on to Refresh.
        if (!(err instanceof DesktopMiss)) throw err;
        how += ', no Next dashboard button in view';
      }
    }
    try {
      clickText(tools, join(dir, 'refresh.png'), 'Refresh', { times: 1, pane: true, attempts: 2 });
      how += ', Refresh';
      spawnSync('sleep', ['1.5']);
    } catch {
      /* no Refresh button on this screen */
    }
  }
  throw new DesktopMiss(`${how}: never reached ${target.kind === 'person' ? `${target.name}'s` : target.kind} dashboard`);
}

/** On a new session's start screen, pick the working folder: open the folder chip (it reads
 * "checkout-service" for EVERY recent folder of that name: the app's default was the screenshot rig's
 * `lf-review`, whose `.mcp.json` runs a stand-in server with five tools and no widget parameter), then
 * click the menu entry whose path line holds `pathNeedle` (the recognizer reads "lf" as "If", so the
 * needle is matched on the words after it). Returns the path line it clicked. */
export function chooseFolder(tools: DesktopTools, dir: string, chipText: string, pathNeedle: string): OcrBox {
  const chip = clickText(tools, join(dir, 'folder-chip.png'), chipText, { times: 1 });
  spawnSync('sleep', ['1.2']);
  const { read, bounds } = lookAtClaude(tools, join(dir, 'folder-menu.png'));
  const entry = findBox(read, pathNeedle);
  if (!entry) throw new DesktopMiss(`the folder menu (opened from "${chip.text}") has no entry for ${pathNeedle} (read: ${read.boxes.slice(0, 16).map((b) => b.text).join(' / ').slice(0, 240)})`);
  clickInClaude(tools, screenPoint(entry, read, bounds), 1);
  spawnSync('sleep', ['0.8']);
  return entry;
}

/** In the incident picker: find the card whose text names the incident by its
 * display id (or title) and click that card's Join button, twice. */
export function clickJoinOnCard(tools: DesktopTools, file: string, needles: string[]): OcrBox {
  const { read, bounds } = lookAtClaude(tools, file);
  for (const needle of needles) {
    const title = findBox(read, needle);
    if (!title) continue;
    const join = joinButtonBelow(read, title);
    if (!join) throw new DesktopMiss(`found the card "${title.text}" but no Join button below it`);
    clickInClaude(tools, screenPoint(join, read, bounds), 2);
    // The console must now be on THIS room, which is open. A console that stayed on an old, resolved
    // room would show widgets with the same titles and make every later look a false pass.
    let state = 'unknown';
    for (let i = 0; i < 10; i += 1) {
      spawnSync('sleep', ['1']);
      const text = ` ${consolePaneLines(lookAtClaude(tools, file).read).map(normalizeOcr).join(' ')} `;
      state = / resolved /.test(text) ? 'resolved' : / sev[1-4] /.test(text) && / open /.test(text) ? 'open' : 'unknown';
      if (state === 'open') return join;
    }
    throw new DesktopAbort(`after Join the console shows ${state === 'resolved' ? 'an old, resolved room' : 'no open room'}: later looks would be about the wrong room`);
  }
  throw new DesktopMiss(`no card in the picker names ${needles.map((n) => `"${n}"`).join(' or ')} (read: ${read.boxes.slice(0, 16).map((b) => b.text).join(' / ').slice(0, 240)})`);
}

/** A frame the recorder kept: the file and when it was captured (ms). */
export interface Frame {
  file: string;
  at: number;
}

/** The whole run's picture of Claude's window: a capture loop using ONLY
 * `screencapture -x -o -l <window id>`, as fast as it goes up to about 3 frames
 * a second, to timestamped files (`<ms>.jpg`). Expects read its frames, so a
 * latency is measured against a frame that is also in the video. */
export class DesktopRecorder {
  readonly dir: string;
  private running = false;
  private loop: Promise<void> | null = null;
  private frames: Frame[] = [];
  private ocrCache = new Map<string, Promise<OcrRead>>();
  private windowId: number | null = null;
  private windowIdAt = 0;
  /** The first error that stopped a capture (Claude has no window, no permission). */
  lastError: string | null = null;

  constructor(
    private readonly tools: DesktopTools,
    dir: string,
    private readonly minIntervalMs = 300,
  ) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
  }

  get count(): number {
    return this.frames.length;
  }

  latest(): Frame | undefined {
    return this.frames[this.frames.length - 1];
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.loop;
  }

  private async run(): Promise<void> {
    while (this.running) {
      const began = Date.now();
      try {
        // The window id is looked up again every 10 s: the app may reopen its window.
        if (this.windowId === null || began - this.windowIdAt > 10_000) {
          this.windowId = claudeWindowId(this.tools);
          this.windowIdAt = began;
        }
        if (this.windowId === null) throw new Error('the Claude app has no window to capture');
        const tmp = join(this.dir, 'capturing.jpg');
        await execFileAsync('screencapture', ['-x', '-o', '-t', 'jpg', '-l', String(this.windowId), tmp], { timeout: 15_000 });
        // Named by the moment the capture finished, so the file name is the frame's clock.
        const at = Date.now();
        const file = join(this.dir, `${at}.jpg`);
        if (existsSync(tmp) && statSync(tmp).size > 0) {
          renameSync(tmp, file);
          this.frames.push({ file, at });
        }
        this.lastError = null;
      } catch (err) {
        this.windowId = null;
        this.lastError = String(err).slice(0, 200);
        await new Promise((r) => setTimeout(r, 1000));
      }
      const wait = this.minIntervalMs - (Date.now() - began);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  }

  /** The first frame captured after `afterAt`, waiting up to `timeoutMs`. */
  async nextFrame(afterAt: number, timeoutMs = 10_000): Promise<Frame | undefined> {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const f = this.frames.find((fr) => fr.at > afterAt);
      if (f) return f;
      await new Promise((r) => setTimeout(r, 100));
    }
    return undefined;
  }

  /** The text lines and boxes of one frame, read once however many steps ask. */
  read(frame: Frame): Promise<OcrRead> {
    let p = this.ocrCache.get(frame.file);
    if (!p) {
      p = execFileAsync(this.tools.ocr, ['--boxes', frame.file], { timeout: 60_000, maxBuffer: 4_000_000 }).then((r) => parseBoxes(r.stdout));
      this.ocrCache.set(frame.file, p);
    }
    return p;
  }

  /** Wait until `test` holds for the lines of a frame captured after `sinceAt`; the frame's
   * capture time (or null on timeout) and the last lines read. */
  async waitUntil(test: (lines: string[]) => boolean, timeoutMs: number, opts: { sinceAt?: number; stopWhen?: () => boolean; pane?: boolean } = {}): Promise<{ at: number | null; lines: string[] }> {
    const deadline = Date.now() + timeoutMs;
    let after = opts.sinceAt ?? 0;
    let lastLines: string[] = [];
    while (Date.now() < deadline && !(opts.stopWhen?.() ?? false)) {
      const frame = await this.nextFrame(after, Math.max(1, Math.min(5000, deadline - Date.now())));
      if (!frame) continue;
      after = frame.at;
      const read = await this.read(frame).catch(() => null);
      lastLines = read ? (opts.pane ? consolePaneLines(read) : read.boxes.map((b) => b.text)) : [];
      if (test(lastLines)) return { at: frame.at, lines: lastLines };
    }
    return { at: null, lines: lastLines };
  }

  /** Wait until the frames show `text` (the OCR matcher of match.ts). */
  waitFor(text: string, timeoutMs: number, opts: { sinceAt?: number; stopWhen?: () => boolean; pane?: boolean } = {}): Promise<{ at: number | null; lines: string[] }> {
    return this.waitUntil((lines) => ocrMatches(lines, text), timeoutMs, opts);
  }
}
