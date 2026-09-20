// voice/audio.ts — synthesizes short, real-speech WAV fixtures via macOS
// `say` + `afconvert`, so the voice-harness feeds genuine spoken words into
// Chrome's fake-microphone capture (`--use-file-for-fake-audio-capture`)
// instead of a synthetic tone: a real speech engine can then actually
// transcribe it, and the transcript's content is a real check, not just
// "something non-empty appeared."
//
// macOS-only by design — this harness runs on a developer's own machine, the
// same assumption `livekit-server --dev` already makes in the voice docs
// (apps/docs/src/pages/integrations/Voice.tsx). On another OS, supply
// pre-recorded WAV files with --sample-a/--sample-b instead.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** Synthesizes `text` as a 48kHz mono 16-bit PCM WAV file at
 * `<outDir>/<name>.wav` and returns its path. */
export function synthesizeSpeechWav(text: string, outDir: string, name: string): string {
  mkdirSync(outDir, { recursive: true });
  const aiff = join(outDir, `${name}.aiff`);
  const wav = join(outDir, `${name}.wav`);
  try {
    execFileSync('say', ['-o', aiff, text], { stdio: 'pipe' });
    execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@48000', aiff, wav], { stdio: 'pipe' });
  } catch (err) {
    throw new Error(
      `could not synthesize a speech sample with macOS 'say'/'afconvert' (${String(err)}). ` +
        'On a non-macOS machine, supply pre-recorded WAV files with --sample-a/--sample-b instead.',
    );
  }
  return wav;
}
