// @landfall/voice — pure model + timeline mapping for war-room voice (feature 020).
// Transcript/segment types, the voice.* event vocabulary, and deterministic
// correlation of a transcript onto the incident timeline + a voice summary. No media,
// no STT, no I/O here — those are wired in later increments (020b/020c). Transcript
// text is untrusted data (constitution V): recorded + correlated, never executed.
export * from './types';
export * from './events';
export * from './correlate';
export * from './media';
export * from './stt';
export * from './stream';
// Feature 051: real adapters behind the existing/new ports, wired only when an
// organization configures a connection (apps/core-api/src/voice/voice.service.ts).
export * from './livekit';
export * from './whisper';
