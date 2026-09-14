// audioCapture.ts — the microphone into feature 051's audio chunk store
// (2026-09-14). A MediaRecorder over the published microphone track emits one
// container chunk per timeslice; the first carries the header, so the server
// can join them into one playable file for playback and batch transcription.
// The server allocates every chunk's seq; this only uploads in order.

export interface AudioCaptureOptions {
  track: MediaStreamTrack;
  /** Milliseconds per chunk. The upload route is throttled well above 5 s chunks. */
  timesliceMs?: number;
  onChunk: (blob: Blob, contentType: string) => Promise<void>;
  onError?: (message: string) => void;
}

export interface AudioCaptureHandle {
  /** Stop capture; resolves once the last chunk has been handed to onChunk. */
  stop: () => Promise<void>;
  contentType: string;
}

function pickMimeType(): string {
  const MR = (
    globalThis as unknown as { MediaRecorder?: { isTypeSupported?: (t: string) => boolean } }
  ).MediaRecorder;
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (MR?.isTypeSupported?.(t)) return t;
  }
  return 'audio/webm';
}

export function isAudioCaptureAvailable(): boolean {
  return (
    typeof (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder !== 'undefined'
  );
}

export function startAudioCapture(opts: AudioCaptureOptions): AudioCaptureHandle | null {
  if (!isAudioCaptureAvailable()) return null;
  const mimeType = pickMimeType();
  const stream = new MediaStream([opts.track]);
  const recorder = new MediaRecorder(stream, { mimeType });
  const contentType = mimeType.split(';')[0];
  // Uploads run strictly in order: a chunk waits for the previous one so the
  // server's own seq allocation matches capture order.
  let chain: Promise<void> = Promise.resolve();
  recorder.ondataavailable = (ev) => {
    if (!ev.data || ev.data.size === 0) return;
    chain = chain
      .then(() => opts.onChunk(ev.data, contentType))
      .catch((e: unknown) => opts.onError?.((e as Error).message));
  };
  recorder.onerror = () => opts.onError?.('audio capture failed');
  recorder.start(opts.timesliceMs ?? 5000);
  return {
    contentType,
    stop: async () => {
      if (recorder.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          recorder.onstop = () => resolve();
          recorder.stop();
        });
      }
      await chain;
    },
  };
}
