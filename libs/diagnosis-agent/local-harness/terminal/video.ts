// terminal/video.ts — the run as a film.
//
// The cast is the primary record (it is text, diffable, and `asciinema play`
// replays it). The mp4 exists for a person who wants to scrub to the moment a
// teammate's message landed and see what the investigator saw. `agg` renders
// the cast to a gif; ffmpeg turns that into an mp4 and, when a browser
// recording of the war room exists, sets the two side by side on one clock.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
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
