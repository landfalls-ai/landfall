// desktop/driver.ts - the Claude desktop app as a participant's screen.
//
// Three things, each confined to the Claude app:
//   - see: capture ONLY Claude's window (`screencapture -l <windowId>`, never
//     the whole screen) and read it with Vision (ocr.swift);
//   - type: bring Claude to the front, then send keys, with the frontmost
//     check inside the same AppleScript that sends them (match.ts);
//   - find: winid.swift names the window.
// The two Swift helpers compile on demand with swiftc into the run directory.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NOT_FRONTMOST, pressScript, typeScript } from './match';

const HERE = __dirname;

/** The desktop leg cannot go on safely (Claude is not frontmost, no window, a
 * missing permission). The runner stops sending to the desktop after one. */
export class DesktopAbort extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopAbort';
  }
}

export interface DesktopTools {
  dir: string;
  ocr: string;
  winid: string;
}

/** Compile the two helpers into `dir` if they are not there yet. */
export function ensureDesktopTools(dir: string, log: (l: string) => void): DesktopTools {
  mkdirSync(dir, { recursive: true });
  const build = (name: 'ocr' | 'winid'): string => {
    const out = join(dir, name);
    if (existsSync(out)) return out;
    const r = spawnSync('swiftc', ['-O', join(HERE, `${name}.swift`), '-o', out], { stdio: 'pipe', timeout: 300_000 });
    if (r.status !== 0 || !existsSync(out)) throw new DesktopAbort(`swiftc could not build ${name}.swift: ${r.stderr?.toString().slice(-300)}`);
    log(`desktop: built ${out}`);
    return out;
  };
  return { dir, ocr: build('ocr'), winid: build('winid') };
}

/** The id of Claude's largest window, or null when it has none. */
export function claudeWindowId(tools: DesktopTools): number | null {
  const out = execFileSync(tools.winid, ['Claude'], { encoding: 'utf8', timeout: 10_000 }).trim();
  const id = Number(out);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Capture Claude's window to `path`. Never the screen: with no window id it throws. */
export function captureClaude(tools: DesktopTools, path: string): void {
  const id = claudeWindowId(tools);
  if (id === null) throw new DesktopAbort('the Claude app has no window to capture');
  const r = spawnSync('screencapture', ['-x', '-o', '-l', String(id), path], { stdio: 'pipe', timeout: 15_000 });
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

/** The frontmost process's name, or null when it cannot be read. */
export function frontmostProcess(): string | null {
  const r = spawnSync('osascript', ['-e', 'tell application "System Events" to get name of first process whose frontmost is true'], { encoding: 'utf8', timeout: 10_000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

function activateClaude(): void {
  const r = spawnSync('osascript', ['-e', 'tell application "Claude" to activate'], { encoding: 'utf8', timeout: 10_000 });
  if (r.status !== 0) throw new DesktopAbort(`could not activate Claude: ${r.stderr.trim()}`);
}

function runScript(script: string, what: string): void {
  const r = spawnSync('osascript', ['-e', script], { encoding: 'utf8', timeout: 30_000 });
  if (r.status === 0) return;
  const err = r.stderr.trim();
  if (err.includes(NOT_FRONTMOST)) throw new DesktopAbort(`${what}: nothing was sent, Claude is not the frontmost app (${err.split(NOT_FRONTMOST)[1]?.replace(/^: /, '').split('\n')[0]})`);
  throw new DesktopAbort(`${what}: osascript failed: ${err} (is Accessibility allowed for this terminal?)`);
}

/** Activate Claude, confirm it is frontmost, type `text` and press Return. */
export function typeIntoClaude(text: string, submit = true): void {
  activateClaude();
  spawnSync('sleep', ['0.5']);
  const front = frontmostProcess();
  if (front !== 'Claude') throw new DesktopAbort(`desktop-type: nothing was sent, the frontmost process is ${front ?? 'unknown'}, not Claude`);
  runScript(typeScript(text, submit), 'desktop-type');
}

/** Activate Claude, confirm it is frontmost and press one key. */
export function pressInClaude(key: string): void {
  activateClaude();
  spawnSync('sleep', ['0.4']);
  const front = frontmostProcess();
  if (front !== 'Claude') throw new DesktopAbort(`desktop-press: nothing was sent, the frontmost process is ${front ?? 'unknown'}, not Claude`);
  runScript(pressScript(key), 'desktop-press');
}
