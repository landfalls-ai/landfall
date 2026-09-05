// constants.ts — the Buzz event kinds and tag names Landfall signs against
// (feature 20260905-104436-buzz-acp-integration, contracts/buzz-relay-events.md).
//
// ⚠️ THESE MIRROR test/fixtures/buzz-messages-sample.json, NOT THE OTHER WAY
// ROUND. The fixture is a read-only capture of real relay events (T071); until it
// is captured it is a labelled placeholder. events.contract-spec.ts asserts that
// what buildChannelMessage() produces has the same tag names and order as the
// fixture, so if the capture disagrees with these values the test fails and this
// file is the one place to change. Do not "fix" the test to match this file.

/** NIP-29 group chat message, Buzz's v2 shape (`KIND_STREAM_MESSAGE_V2`). */
export const KIND_CHANNEL_MESSAGE = 40002;
/** Buzz's per-channel canvas document (`KIND_CANVAS`). */
export const KIND_CANVAS = 40100;
/** NIP-98 HTTP auth event. */
export const KIND_HTTP_AUTH = 27235;

/** NIP-29 group (channel) tag. */
export const TAG_GROUP = 'h';
/** NIP-10 event reference tag. */
export const TAG_EVENT = 'e';
/** NIP-10 markers on an `e` tag. */
export const MARKER_ROOT = 'root';
export const MARKER_REPLY = 'reply';
/** NIP-OA owner attestation tag. */
export const TAG_AUTH = 'auth';
