// @landfall/voice — pure model + timeline mapping for war-room voice (feature 020).
// Transcript/segment types, the voice.* event vocabulary, and deterministic
// correlation of a transcript onto the incident timeline + a voice summary. No media,
// no STT, no I/O here — those are wired in later increments (020b/020c). Transcript
// text is untrusted data (constitution V): recorded + correlated, never executed.
export * from './types';
export * from './events';
export * from './correlate';
export * from './media';
export * from './egress';
export * from './stt';
export * from './stream';
export * from './recording';
