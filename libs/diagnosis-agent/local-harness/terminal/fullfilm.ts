// terminal/fullfilm.ts - the full-demo films: four screens on one wall clock.
//
// The screens are alice's terminal (Claude Code with the mod), bob's Claude desktop window (frames of that window
// only), carol's war room (the commander) and dave's war room (a viewer). Each step of the story carries one plain
// sentence (its `narration`) and the screen where it happens; the run records the moment each one starts. Two cuts
// come out of that record:
//
//   grid   2560x1440: the four screens in a 2x2 grid, each labelled with a name, a role and a platform, and a caption
//          bar along the bottom with the narration in progress;
//   focus  1920x1080: "follow the action". The screen where the current step happens fills the frame and the other
//          three sit as small thumbnails down the right side, under the same caption bar.
//
// Both play on the wall clock (every source is offset by when it started), in real time and at 2x. This ffmpeg has
// no drawtext, so labels and captions are drawn with Pillow. Everything that decides what is shown when (the
// segments, the focus intervals, the thumbnail slots, the `enable` expressions) is pure and tested.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { concatList, readDesktopFrames } from './video';

export type Screen = 'alice' | 'bob' | 'carol' | 'dave';
export const SCREEN_ORDER: Screen[] = ['alice', 'bob', 'carol', 'dave'];

/** The moment a step starts: which screen it happens on and the sentence a viewer reads. */
export interface Narration {
  t: number;
  screen: Screen;
  text: string;
}

export const PANEL_LABELS: Record<Screen, { name: string; role: string; platform: string; color: [number, number, number] }> = {
  alice: { name: 'Alice', role: 'responder', platform: 'Claude Code in a terminal', color: [138, 168, 255] },
  bob: { name: 'Bob', role: 'responder', platform: 'Claude desktop app', color: [95, 211, 154] },
  carol: { name: 'Carol', role: 'incident commander', platform: 'web war room', color: [255, 196, 92] },
  dave: { name: 'Dave', role: 'viewer', platform: 'web war room', color: [230, 140, 220] },
};

export function panelLabel(s: Screen): string {
  const l = PANEL_LABELS[s];
  return `${l.name}  ·  ${l.role}  ·  ${l.platform}`;
}

export interface Segment {
  /** Epoch ms. */
  from: number;
  to: number;
  screen: Screen;
  text: string;
  /** mm:ss since the film's start. */
  clock: string;
}

/** The narration in progress from each step's own start until the next one's; the first reaches back to `t0`
 * and the last runs to `endAt`. Narrations out of order are sorted. */
export function narrationSegments(narrations: Narration[], t0: number, endAt: number): Segment[] {
  const sorted = [...narrations].sort((a, b) => a.t - b.t);
  return sorted.map((n, i) => {
    const from = i === 0 ? Math.min(t0, n.t) : Math.max(n.t, t0);
    const to = i + 1 < sorted.length ? Math.max(sorted[i + 1].t, from + 200) : Math.max(endAt, from + 1000);
    const sec = Math.max(0, Math.round((from - t0) / 1000));
    return { from, to, screen: n.screen, text: n.text, clock: `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}` };
  });
}

type Interval = [number, number];

/** Seconds since `t0`, neighbouring intervals that touch joined. */
function merge(iv: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const [a, b] of iv) {
    const last = out[out.length - 1];
    if (last && a - last[1] < 0.001) last[1] = b;
    else out.push([a, b]);
  }
  return out;
}

/** When each screen is the focus (the screen where the step in progress happens), seconds since `t0`. */
export function focusIntervals(segs: Segment[], t0: number): Record<Screen, Interval[]> {
  const out: Record<Screen, Interval[]> = { alice: [], bob: [], carol: [], dave: [] };
  for (const s of segs) out[s.screen].push([(s.from - t0) / 1000, (s.to - t0) / 1000]);
  for (const k of SCREEN_ORDER) out[k] = merge(out[k]);
  return out;
}

/** The other three screens, in the fixed order, as the thumbnail slots 0, 1, 2 top to bottom. */
export function thumbOrder(focus: Screen): Screen[] {
  return SCREEN_ORDER.filter((s) => s !== focus);
}

/** For each screen and each thumbnail slot: when that screen sits in that slot, seconds since `t0`. */
export function thumbIntervals(segs: Segment[], t0: number): Record<Screen, Interval[][]> {
  const out: Record<Screen, Interval[][]> = { alice: [[], [], []], bob: [[], [], []], carol: [[], [], []], dave: [[], [], []] };
  for (const s of segs) {
    thumbOrder(s.screen).forEach((who, slot) => out[who][slot].push([(s.from - t0) / 1000, (s.to - t0) / 1000]));
  }
  for (const k of SCREEN_ORDER) out[k] = out[k].map(merge);
  return out;
}

/** An overlay `enable` expression true inside any of the intervals; the filter graph parser needs it quoted. */
export function enableExpr(iv: Interval[]): string {
  if (!iv.length) return '0';
  return iv.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+');
}

export interface Layout {
  width: number;
  height: number;
  /** Where the caption bar sits and how tall. */
  caption: { y: number; h: number; fontSize: number };
}

export const GRID: Layout & { cell: { w: number; h: number }; cells: Record<Screen, { x: number; y: number }> } = {
  width: 2560,
  height: 1440,
  caption: { y: 1320, h: 120, fontSize: 36 },
  cell: { w: 1280, h: 660 },
  cells: { alice: { x: 0, y: 0 }, bob: { x: 1280, y: 0 }, carol: { x: 0, y: 660 }, dave: { x: 1280, y: 660 } },
};

export const FOCUS: Layout & { main: { w: number; h: number }; thumb: { x: number; w: number; h: number; gap: number } } = {
  width: 1920,
  height: 1080,
  caption: { y: 980, h: 100, fontSize: 31 },
  main: { w: 1590, h: 980 },
  thumb: { x: 1600, w: 320, h: 316, gap: 10 },
};

/** The slot's top-left in the focus layout. */
export function thumbPosition(slot: number): { x: number; y: number } {
  return { x: FOCUS.thumb.x, y: slot * (FOCUS.thumb.h + FOCUS.thumb.gap) };
}

/** Greedy word wrap by a width function, at most `maxLines` lines; the last line is cut with dots when it does not fit. */
export function wrapText(text: string, widthOf: (s: string) => number, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (let i = 0; i < words.length; i += 1) {
    const next = line ? `${line} ${words[i]}` : words[i];
    if (widthOf(next) <= maxWidth || !line) {
      line = next;
      continue;
    }
    if (lines.length === maxLines - 1) {
      let rest = [line, ...words.slice(i)].join(' ');
      while (rest.length > 4 && widthOf(`${rest}...`) > maxWidth) rest = rest.slice(0, -2);
      lines.push(`${rest}...`);
      return lines;
    }
    lines.push(line);
    line = words[i];
  }
  if (line) lines.push(line);
  return lines;
}

function runFfmpeg(args: string[], what: string, log: (l: string) => void): boolean {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) log(`video: ${what} failed: ${r.stderr.toString().slice(-700)}`);
  return r.status === 0;
}

function durationSeconds(file: string): number {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  const n = Number(r.stdout.trim());
  return Number.isFinite(n) ? n : 0;
}

/** Caption bars and panel tags, drawn with Pillow into `dir`: `cap-00000.png`..., `tag-<screen>.png` (large, for a
 * grid cell or the focus screen) and `thumb-<screen>.png` (small). */
function drawAssets(dir: string, layout: Layout, segs: Segment[]): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'assets.json'),
    JSON.stringify({
      width: layout.width,
      capH: layout.caption.h,
      fontSize: layout.caption.fontSize,
      steps: segs.map((s) => ({ clock: s.clock, text: s.text, screen: s.screen })),
      labels: SCREEN_ORDER.map((k) => ({ key: k, text: panelLabel(k), small: `${PANEL_LABELS[k].name}  ·  ${PANEL_LABELS[k].platform.replace('Claude Code in a terminal', 'terminal').replace('Claude desktop app', 'Claude desktop').replace('web war room', 'web')}`, color: PANEL_LABELS[k].color })),
    }),
  );
  const py = `
from PIL import Image, ImageFont, ImageDraw
import json, sys
d = sys.argv[1]
cfg = json.load(open(d + '/assets.json'))
def font(size):
    for f in ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf']:
        try:
            return ImageFont.truetype(f, size)
        except Exception:
            pass
    return ImageFont.load_default()
big = font(cfg['fontSize'])
clockf = font(cfg['fontSize'] - 4)
W, H = cfg['width'], cfg['capH']
textx = int(cfg['fontSize'] * 3.4)
def wrap(dr, text, maxw, maxlines):
    words = text.split()
    lines, line = [], ''
    for i, w in enumerate(words):
        nxt = (line + ' ' + w).strip()
        if dr.textlength(nxt, font=big) <= maxw or not line:
            line = nxt
            continue
        if len(lines) == maxlines - 1:
            rest = ' '.join([line] + words[i:])
            while len(rest) > 4 and dr.textlength(rest + '...', font=big) > maxw:
                rest = rest[:-2]
            lines.append(rest + '...')
            return lines
        lines.append(line)
        line = w
    if line:
        lines.append(line)
    return lines
for i, s in enumerate(cfg['steps']):
    im = Image.new('RGB', (W, H), (11, 13, 18))
    dr = ImageDraw.Draw(im)
    dr.text((22, 16), s['clock'], font=clockf, fill=(138, 168, 255))
    lines = wrap(dr, s['text'], W - textx - 30, 2)
    lh = int(cfg['fontSize'] * 1.3)
    top = (H - lh * len(lines)) // 2
    for j, ln in enumerate(lines):
        dr.text((textx, top + j * lh), ln, font=big, fill=(235, 238, 245))
    im.save('%s/cap-%05d.png' % (d, i))
lf = font(26)
sf = font(17)
for l in cfg['labels']:
    for name, text, f, h, pad in (('tag', l['text'], lf, 44, 20), ('thumb', l['small'], sf, 28, 12)):
        w = int(f.getlength(text)) + pad * 2 + 6
        im = Image.new('RGBA', (w, h), (20, 22, 30, 230))
        dr = ImageDraw.Draw(im)
        dr.rectangle([0, 0, 5, h], fill=tuple(l['color']) + (255,))
        dr.text((pad + 4, (h - f.size) // 2 - 2), text, font=f, fill=(235, 238, 245, 255))
        im.save('%s/%s-%s.png' % (d, name, l['key']))
`;
  const r = spawnSync('python3', ['-c', py, dir], { stdio: 'pipe' });
  if (r.status !== 0) throw new Error(`drawing the captions failed: ${r.stderr.toString().slice(-400)}`);
}

export interface FullDemoInput {
  runDir: string;
  terminalMp4: string;
  terminalStartedAt: number;
  carolVideo: string;
  carolStartedAt: number;
  daveVideo: string;
  daveStartedAt: number;
  desktopFramesDir: string;
  narrations: Narration[];
  log: (l: string) => void;
  /** The fast cut's factor (default 2). */
  speed?: number;
}

export interface FullDemoFilms {
  grid?: string;
  gridFast?: string;
  focus?: string;
  focusFast?: string;
}

/** Everything the two filter graphs share: the clock and the sources. */
function timeline(input: FullDemoInput): { t0: number; endAt: number; frames: ReturnType<typeof readDesktopFrames> } | null {
  const frames = readDesktopFrames(input.desktopFramesDir);
  if (!frames.length) {
    input.log('video: full-demo films skipped (no desktop frames)');
    return null;
  }
  for (const f of [input.terminalMp4, input.carolVideo, input.daveVideo]) {
    if (!existsSync(f)) {
      input.log(`video: full-demo films skipped (${f} is missing)`);
      return null;
    }
  }
  const lastNarration = input.narrations.length ? Math.max(...input.narrations.map((n) => n.t)) : 0;
  const starts = [input.terminalStartedAt, input.carolStartedAt, input.daveStartedAt, frames[0].at, ...(input.narrations.length ? [Math.min(...input.narrations.map((n) => n.t))] : [])].filter((n) => n > 0);
  const t0 = Math.min(...starts);
  const ends = [
    input.terminalStartedAt + durationSeconds(input.terminalMp4) * 1000,
    input.carolStartedAt + durationSeconds(input.carolVideo) * 1000,
    input.daveStartedAt + durationSeconds(input.daveVideo) * 1000,
    frames[frames.length - 1].at + 1000,
    lastNarration + 5000,
  ];
  return { t0, endAt: Math.max(...ends) + 1500, frames };
}

/** Both films, real time and 2x. Returns the paths that were written. */
export function composeFullDemo(input: FullDemoInput): FullDemoFilms {
  const { runDir, log } = input;
  const tl = timeline(input);
  if (!tl) return {};
  const { t0, endAt, frames } = tl;
  const total = (endAt - t0) / 1000;
  const off = (t: number): string => (Math.max(0, t - t0) / 1000).toFixed(3);
  const speed = input.speed ?? 2;
  const work = join(runDir, 'full-demo-work');
  mkdirSync(work, { recursive: true });
  const segs = narrationSegments(input.narrations, t0, endAt);
  if (!segs.length) segs.push({ from: t0, to: endAt, screen: 'carol', text: 'The incident run', clock: '00:00' });

  // The Claude window as a video: frames held until the next, 6 a second, 1080 high.
  writeFileSync(join(work, 'desktop.txt'), concatList(frames, endAt));
  const desktopMp4 = join(work, 'desktop.mp4');
  if (!runFfmpeg(['-f', 'concat', '-safe', '0', '-i', join(work, 'desktop.txt'), '-vf', 'scale=-2:1080,fps=6,format=yuv420p', '-r', '6', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', desktopMp4], 'desktop panel', log)) return {};

  const sources = (): string[] => [
    '-itsoffset', off(input.terminalStartedAt), '-i', input.terminalMp4,
    '-itsoffset', off(frames[0].at), '-i', desktopMp4,
    '-itsoffset', off(input.carolStartedAt), '-i', input.carolVideo,
    '-itsoffset', off(input.daveStartedAt), '-i', input.daveVideo,
  ];
  // Input indices: 0 the base colour, 1..4 the screens in SCREEN_ORDER, 5 the caption bars, 6..9 tags, 10..13 thumb tags.
  const assetInputs = (dir: string, capMp4: string): string[] => [
    '-i', capMp4,
    ...SCREEN_ORDER.flatMap((k) => ['-i', join(dir, `tag-${k}.png`)]),
    ...SCREEN_ORDER.flatMap((k) => ['-i', join(dir, `thumb-${k}.png`)]),
  ];
  const captionVideo = (dir: string, layout: Layout): string | null => {
    drawAssets(dir, layout, segs);
    const list = segs.map((s, i) => `file 'cap-${String(i).padStart(5, '0')}.png'\nduration ${((s.to - s.from) / 1000).toFixed(3)}`);
    list.push(`file 'cap-${String(segs.length - 1).padStart(5, '0')}.png'`);
    writeFileSync(join(dir, 'captions.txt'), `${list.join('\n')}\n`);
    const out = join(dir, 'captions.mp4');
    return runFfmpeg(['-f', 'concat', '-safe', '0', '-i', join(dir, 'captions.txt'), '-vf', 'fps=4,format=yuv420p', '-r', '4', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', out], 'caption bar', log) ? out : null;
  };
  const encode = (args: string[], out: string, what: string): boolean =>
    runFfmpeg([...args, '-map', '[v]', '-t', total.toFixed(3), '-r', '25', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', 'faststart', out], what, log);
  const fastCut = (film: string, out: string, what: string): boolean =>
    runFfmpeg(['-i', film, '-vf', `setpts=PTS/${speed}`, '-r', '25', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', 'faststart', out], what, log);

  const made: FullDemoFilms = {};

  // --- the grid: 2560x1440, four cells of 1280x660 and a caption bar ---
  {
    const dir = join(work, 'grid');
    const cap = captionVideo(dir, GRID);
    if (cap) {
      const f: string[] = [];
      SCREEN_ORDER.forEach((k, i) => {
        f.push(`[${i + 1}:v]scale=${GRID.cell.w}:${GRID.cell.h}:force_original_aspect_ratio=decrease,pad=${GRID.cell.w}:${GRID.cell.h}:(ow-iw)/2:(oh-ih)/2:color=0x14161e,setsar=1[c${i}]`);
        f.push(`[c${i}][${6 + i}:v]overlay=10:8[g${i}]`);
      });
      let prev = '0:v';
      SCREEN_ORDER.forEach((k, i) => {
        f.push(`[${prev}][g${i}]overlay=${GRID.cells[k].x}:${GRID.cells[k].y}:eof_action=repeat[o${i}]`);
        prev = `o${i}`;
      });
      f.push(`[${prev}][5:v]overlay=0:${GRID.caption.y}:eof_action=repeat[v]`);
      const out = join(runDir, 'full-demo-grid.mp4');
      if (encode(['-f', 'lavfi', '-i', `color=c=0x0e1016:s=${GRID.width}x${GRID.height}:r=25:d=${total.toFixed(3)}`, ...sources(), ...assetInputs(dir, cap), '-filter_complex', f.join(';')], out, 'grid film')) {
        made.grid = out;
        const fast = join(runDir, `full-demo-grid-x${speed}.mp4`);
        if (fastCut(out, fast, 'grid fast cut')) made.gridFast = fast;
      }
    }
  }

  // --- the focus cut: 1920x1080, the active screen large, the other three as thumbnails ---
  {
    const dir = join(work, 'focus');
    const cap = captionVideo(dir, FOCUS);
    if (cap) {
      const focus = focusIntervals(segs, t0);
      const thumbs = thumbIntervals(segs, t0);
      const f: string[] = [];
      let prev = '0:v';
      let n = 0;
      const chain = (label: string, x: number, y: number, iv: Interval[]): void => {
        f.push(`[${prev}][${label}]overlay=${x}:${y}:enable='${enableExpr(iv)}':eof_action=repeat[x${n}]`);
        prev = `x${n}`;
        n += 1;
      };
      SCREEN_ORDER.forEach((k, i) => {
        const slots = [0, 1, 2].filter((slot) => thumbs[k][slot].length > 0);
        const wantsMain = focus[k].length > 0;
        const outputs = (wantsMain ? 1 : 0) + (slots.length ? 1 : 0);
        if (outputs === 0) {
          f.push(`[${i + 1}:v]nullsink`);
          return;
        }
        const src = outputs === 2 ? `s${i}` : `${i + 1}:v`;
        if (outputs === 2) f.push(`[${i + 1}:v]split=2[s${i}a][s${i}b]`);
        const mainIn = outputs === 2 ? `[s${i}a]` : `[${src}]`;
        const thumbIn = outputs === 2 ? `[s${i}b]` : `[${src}]`;
        if (wantsMain) {
          f.push(`${mainIn}scale=${FOCUS.main.w}:${FOCUS.main.h}:force_original_aspect_ratio=decrease,pad=${FOCUS.main.w}:${FOCUS.main.h}:(ow-iw)/2:(oh-ih)/2:color=0x14161e,setsar=1[m${i}p]`);
          f.push(`[m${i}p][${6 + i}:v]overlay=12:10[m${i}]`);
          chain(`m${i}`, 0, 0, focus[k]);
        }
        if (slots.length) {
          f.push(`${thumbIn}scale=${FOCUS.thumb.w}:${FOCUS.thumb.h}:force_original_aspect_ratio=decrease,pad=${FOCUS.thumb.w}:${FOCUS.thumb.h}:(ow-iw)/2:(oh-ih)/2:color=0x14161e,setsar=1[t${i}p]`);
          f.push(`[t${i}p][${10 + i}:v]overlay=4:4[t${i}]`);
          if (slots.length > 1) f.push(`[t${i}]split=${slots.length}${slots.map((slot) => `[t${i}_${slot}]`).join('')}`);
          slots.forEach((slot) => chain(slots.length > 1 ? `t${i}_${slot}` : `t${i}`, thumbPosition(slot).x, thumbPosition(slot).y, thumbs[k][slot]));
        }
      });
      f.push(`[${prev}][5:v]overlay=0:${FOCUS.caption.y}:eof_action=repeat[v]`);
      const out = join(runDir, 'full-demo-focus.mp4');
      if (encode(['-f', 'lavfi', '-i', `color=c=0x0e1016:s=${FOCUS.width}x${FOCUS.height}:r=25:d=${total.toFixed(3)}`, ...sources(), ...assetInputs(dir, cap), '-filter_complex', f.join(';')], out, 'focus film')) {
        made.focus = out;
        const fast = join(runDir, `full-demo-focus-x${speed}.mp4`);
        if (fastCut(out, fast, 'focus fast cut')) made.focusFast = fast;
      }
    }
  }
  return made;
}
