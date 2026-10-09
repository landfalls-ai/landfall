// terminal/video.ts — the run as a film.
//
// The cast is the primary record (it is text, diffable, and `asciinema play`
// replays it). The mp4 exists for a person who wants to scrub to the moment a
// teammate's message landed and see what the investigator saw. `agg` renders
// the cast to a gif; ffmpeg turns that into an mp4 and, when a browser
// recording of the war room exists, sets the two side by side on one clock.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { which } from './tmux';

export function renderCast(castPath: string, mp4Path: string, log: (l: string) => void): string | null {
  const agg = which('agg');
  const ffmpeg = which('ffmpeg');
  if (!agg || !ffmpeg) {
    log(`video: skipped (need agg${agg ? '' : ' [missing]'} and ffmpeg${ffmpeg ? '' : ' [missing]'}; brew install agg ffmpeg)`);
    return null;
  }
  const gif = mp4Path.replace(/\.mp4$/, '.gif');
  const a = spawnSync(agg, ['--idle-time-limit', '4', '--font-size', '14', castPath, gif], { stdio: 'pipe' });
  if (a.status !== 0) {
    log(`video: agg failed: ${a.stderr.toString().slice(-300)}`);
    return null;
  }
  const f = spawnSync(
    ffmpeg,
    ['-y', '-loglevel', 'error', '-i', gif, '-movflags', 'faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', mp4Path],
    { stdio: 'pipe' },
  );
  if (f.status !== 0) {
    log(`video: ffmpeg failed: ${f.stderr.toString().slice(-300)}`);
    return null;
  }
  return existsSync(mp4Path) ? mp4Path : null;
}

/** Terminal on the left, war room on the right, both scaled to the same
 * height; `browserOffsetMs` shifts the browser track so both start on the run's clock. */
export function composite(terminalMp4: string, browserVideo: string, browserOffsetMs: number, outPath: string, log: (l: string) => void): string | null {
  const ffmpeg = which('ffmpeg');
  if (!ffmpeg) return null;
  const offset = (Math.max(0, browserOffsetMs) / 1000).toFixed(3);
  const r = spawnSync(
    ffmpeg,
    [
      '-y', '-loglevel', 'error',
      '-i', terminalMp4,
      '-itsoffset', offset, '-i', browserVideo,
      '-filter_complex', '[0:v]scale=-2:900[a];[1:v]scale=-2:900[b];[a][b]hstack=inputs=2:shortest=0[v]',
      '-map', '[v]', '-pix_fmt', 'yuv420p', '-movflags', 'faststart', outPath,
    ],
    { stdio: 'pipe' },
  );
  if (r.status !== 0) {
    log(`video: composite failed: ${r.stderr.toString().slice(-300)}`);
    return null;
  }
  return outPath;
}

// --- all screens: the terminal, the Claude desktop window and the war room on one clock ---------------

/** One line of a run's log, as events.json keeps it. */
export interface RunEvent {
  t: number;
  who: string;
  what: string;
}

/** A frame of the Claude window the recorder kept (`<epoch ms>.jpg`). */
export interface DesktopFrame {
  file: string;
  at: number;
}

export function readDesktopFrames(dir: string): DesktopFrame[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => ({ name, at: Number(name.replace(/\.jpg$/, '')) }))
    .filter((f) => /\.jpg$/.test(f.name) && Number.isFinite(f.at))
    .sort((a, b) => a.at - b.at)
    .map((f) => ({ file: join(dir, f.name), at: f.at }));
}

/** Frames as a concat list: each shown until the next, a gap of more than `maxHoldMs` held no longer
 * (the window was hidden or a capture failed), the last for a second. Pure, so a test can read it. */
export function concatList(items: Array<{ file: string; at: number }>, endAt: number, maxHoldMs = 30_000): string {
  const lines: string[] = [];
  items.forEach((f, i) => {
    const next = i + 1 < items.length ? items[i + 1].at : Math.min(endAt, f.at + 1000);
    const hold = Math.max(40, Math.min(maxHoldMs, next - f.at));
    lines.push(`file '${f.file.replace(/'/g, "'\\''")}'`, `duration ${(hold / 1000).toFixed(3)}`);
  });
  if (items.length) lines.push(`file '${items[items.length - 1].file.replace(/'/g, "'\\''")}'`);
  return `${lines.join('\n')}\n`;
}

/** Caption lines from a run's events: the step in progress from its own start until the next one, the
 * clock relative to `t0`. A desktop snapshot line is not a step. */
export function captionSteps(events: RunEvent[], t0: number, endAt: number): Array<{ from: number; to: number; clock: string; text: string }> {
  const steps = events.filter((e) => !/^desktop snap:/.test(e.what)).map((e) => ({ at: Math.max(e.t, t0), text: `${e.who}: ${e.what}` }));
  return steps.map((s, i) => {
    const to = i + 1 < steps.length ? steps[i + 1].at : endAt;
    const sec = Math.max(0, Math.round((s.at - t0) / 1000));
    return { from: s.at, to: Math.max(to, s.at + 400), clock: `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`, text: s.text };
  });
}

function runFfmpeg(args: string[], what: string, log: (l: string) => void): boolean {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) log(`video: ${what} failed: ${r.stderr.toString().slice(-500)}`);
  return r.status === 0;
}

/** Caption bars (1920x70) and panel name tags, drawn with Pillow (this ffmpeg has no drawtext or subtitles). */
function drawCaptionsAndTags(dir: string, steps: Array<{ clock: string; text: string }>): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'captions.json'), JSON.stringify(steps));
  const py = `
from PIL import Image, ImageFont, ImageDraw
import json, sys
d = sys.argv[1]
def font(size):
    for f in ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf']:
        try:
            return ImageFont.truetype(f, size)
        except Exception:
            pass
    return ImageFont.load_default()
big, small = font(27), font(26)
steps = json.load(open(d + '/captions.json'))
for i, s in enumerate(steps):
    im = Image.new('RGB', (1920, 70), (11, 13, 18))
    dr = ImageDraw.Draw(im)
    dr.text((18, 19), s['clock'], font=big, fill=(138, 168, 255))
    text = s['text']
    while dr.textlength(text, font=small) > 1920 - 130 and len(text) > 8:
        text = text[:-4] + '...'
    dr.text((100, 19), text, font=small, fill=(235, 238, 245))
    im.save(f'{d}/cap-{i:05d}.png')
tags = [('t-alice', 'Alice  \\u00b7  terminal', (138, 168, 255)), ('t-bob', 'Bob  \\u00b7  Claude desktop', (95, 211, 154)), ('t-carol', 'Carol  \\u00b7  war room', (255, 196, 92))]
for name, text, color in tags:
    f = font(19)
    w = int(f.getlength(text)) + 28
    im = Image.new('RGBA', (w, 34), (20, 22, 30, 230))
    dr = ImageDraw.Draw(im)
    dr.rectangle([0, 0, 5, 34], fill=color + (255,))
    dr.text((15, 6), text, font=f, fill=(235, 238, 245, 255))
    im.save(f'{d}/{name}.png')
`;
  execFileSync('python3', ['-c', py, dir]);
}

/** One film with all three screens, on the wall clock: alice's terminal on the left, bob's Claude desktop
 * window above carol's war room on the right, each keeping its aspect ratio, a name tag on each, and a
 * caption bar under them with the step the run log says is in progress. 1920 wide. Returns the paths written. */
export function composeAllScreens(opts: {
  runDir: string;
  terminalMp4: string;
  terminalStartedAt: number;
  warRoomVideo: string | null;
  browserStartedAt: number;
  desktopFramesDir: string;
  events: RunEvent[];
  speed: number;
  log: (l: string) => void;
}): { allScreens?: string; allScreensFast?: string } {
  const { runDir, log } = opts;
  const frames = readDesktopFrames(opts.desktopFramesDir);
  if (!existsSync(opts.terminalMp4) || !opts.warRoomVideo || !existsSync(opts.warRoomVideo)) {
    log('video: all-screens skipped (needs the terminal film and the war room recording)');
    return {};
  }
  if (!frames.length) {
    log('video: all-screens skipped (no desktop frames)');
    return {};
  }
  const work = join(runDir, 'all-screens-work');
  mkdirSync(work, { recursive: true });
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', opts.terminalMp4], { encoding: 'utf8' });
  const terminalEnd = opts.terminalStartedAt + Math.round(Number(probe.stdout.trim() || 0) * 1000);
  const lastEvent = opts.events.length ? opts.events[opts.events.length - 1].t : 0;
  const starts = [opts.terminalStartedAt, opts.browserStartedAt, frames[0].at, ...(opts.events.length ? [opts.events[0].t] : [])].filter((n) => n > 0);
  const t0 = Math.min(...starts);
  const endAt = Math.max(terminalEnd, frames[frames.length - 1].at + 1000, lastEvent) + 2000;
  const total = (endAt - t0) / 1000;
  const off = (t: number): string => (Math.max(0, t - t0) / 1000).toFixed(3);

  // The desktop window as a video, frames held until the next one.
  writeFileSync(join(work, 'desktop.txt'), concatList(frames, endAt));
  const desktopMp4 = join(work, 'desktop.mp4');
  if (!runFfmpeg(['-f', 'concat', '-safe', '0', '-i', join(work, 'desktop.txt'), '-vf', 'scale=-2:550,fps=8,format=yuv420p', '-r', '8', '-an', desktopMp4], 'desktop panel', log)) return {};

  // The captions as a video of bars.
  const steps = captionSteps(opts.events, t0, endAt);
  if (!steps.length) steps.push({ from: t0, to: endAt, clock: '00:00', text: 'run' });
  drawCaptionsAndTags(work, steps);
  const capList = steps.map((s, i) => `file 'cap-${String(i).padStart(5, '0')}.png'\nduration ${((s.to - s.from) / 1000).toFixed(3)}`);
  // The first bar starts at t0 even when the first event is later (clamped above); a bar is held to the end.
  capList.push(`file 'cap-${String(steps.length - 1).padStart(5, '0')}.png'`);
  writeFileSync(join(work, 'captions.txt'), `${capList.join('\n')}\n`);
  const capMp4 = join(work, 'captions.mp4');
  if (!runFfmpeg(['-f', 'concat', '-safe', '0', '-i', join(work, 'captions.txt'), '-vf', 'fps=4,format=yuv420p', '-r', '4', '-an', capMp4], 'caption bar', log)) return {};

  // Cells: terminal 700x1100 on the left; desktop and war room each 1220x550 on the right; captions 1920x70 below.
  const out = join(runDir, 'all-screens.mp4');
  const filters = [
    '[1:v]scale=700:1100:force_original_aspect_ratio=decrease[a]',
    '[2:v]scale=1220:550:force_original_aspect_ratio=decrease[b]',
    '[3:v]scale=1220:550:force_original_aspect_ratio=decrease[c]',
    '[0:v][a]overlay=x=(700-w)/2:y=(1100-h)/2:eof_action=repeat[v1]',
    '[v1][b]overlay=x=700+(1220-w)/2:y=(550-h)/2:eof_action=repeat[v2]',
    '[v2][c]overlay=x=700+(1220-w)/2:y=550+(550-h)/2:eof_action=repeat[v3]',
    '[v3][4:v]overlay=x=0:y=1100:eof_action=repeat[v4]',
    '[v4][5:v]overlay=x=8:y=8[v5]',
    '[v5][6:v]overlay=x=704:y=8[v6]',
    '[v6][7:v]overlay=x=704:y=558,format=yuv420p[v]',
  ];
  const ok = runFfmpeg(
    [
      '-f', 'lavfi', '-i', `color=c=0x0e1016:s=1920x1170:r=25:d=${total.toFixed(3)}`,
      '-itsoffset', off(opts.terminalStartedAt), '-i', opts.terminalMp4,
      '-itsoffset', off(frames[0].at), '-i', desktopMp4,
      '-itsoffset', off(opts.browserStartedAt), '-i', opts.warRoomVideo,
      '-i', capMp4,
      '-i', join(work, 't-alice.png'),
      '-i', join(work, 't-bob.png'),
      '-i', join(work, 't-carol.png'),
      '-filter_complex', filters.join(';'),
      '-map', '[v]', '-t', total.toFixed(3), '-r', '25', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-movflags', 'faststart', out,
    ],
    'all-screens composite',
    log,
  );
  if (!ok) return {};
  const made: { allScreens?: string; allScreensFast?: string } = { allScreens: out };
  const fast = join(runDir, `all-screens-x${opts.speed}.mp4`);
  if (runFfmpeg(['-i', out, '-vf', `setpts=PTS/${opts.speed}`, '-r', '25', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-movflags', 'faststart', fast], 'all-screens fast cut', log)) made.allScreensFast = fast;
  return made;
}
