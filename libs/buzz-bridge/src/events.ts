// events.ts — the signed Nostr events Landfall publishes to a Buzz relay
// (feature 20260905-104436-buzz-acp-integration, contracts/buzz-relay-events.md
// "Channel message event" and "Canvas document").
//
// Kinds and tag names come from ./constants, which mirrors the captured fixture;
// see that file's header for the rule. Threading is NIP-10 (`e` tags with
// root/reply markers) inside a NIP-29 group (`h` tag). The optional NIP-OA
// `auth` tag is the channel owner's attestation of this bot's key and is added
// to every event when the connection holds one.
import { finalizeEvent, type VerifiedEvent } from 'nostr-tools';

/** The Nostr event shape as consumers see it, re-exported so nothing outside this
 * library has to depend on `nostr-tools` directly (its types travel with the
 * bridge, the way the signing does). */
export type { Event as NostrEvent, VerifiedEvent } from 'nostr-tools';
import {
  KIND_CANVAS,
  KIND_CHANNEL_MESSAGE,
  MARKER_REPLY,
  MARKER_ROOT,
  TAG_AUTH,
  TAG_EVENT,
  TAG_GROUP,
} from './constants';
import { secretKeyBytes } from './identity';

/** `["auth", ownerPubkey, conditions, sig]` per NIP-OA. */
export type AuthTag = [typeof TAG_AUTH, string, string, string];
/** The tag name as its literal type, for building an {@link AuthTag}. */
export const TAG_AUTH_LITERAL: typeof TAG_AUTH = TAG_AUTH;

export interface ChannelMessageInput {
  channelId: string;
  content: string;
  /** Thread root event id; present on every post after the first. */
  root?: string;
  /** Specific message being replied to (requires `root`). */
  reply?: string;
  authTag?: AuthTag | null;
  secretKey: string;
  /** Seconds since epoch; defaults to now. Injected for deterministic tests. */
  createdAt?: number;
}

export interface CanvasInput {
  channelId: string;
  content: string;
  authTag?: AuthTag | null;
  secretKey: string;
  createdAt?: number;
}

export function buildChannelMessage(input: ChannelMessageInput): VerifiedEvent {
  if (input.reply && !input.root) {
    throw new Error('buzz-bridge: a reply needs its thread root');
  }
  const tags: string[][] = [[TAG_GROUP, input.channelId]];
  if (input.root) tags.push([TAG_EVENT, input.root, '', MARKER_ROOT]);
  if (input.reply) tags.push([TAG_EVENT, input.reply, '', MARKER_REPLY]);
  if (input.authTag) tags.push([...input.authTag]);
  return finalizeEvent(
    {
      kind: KIND_CHANNEL_MESSAGE,
      created_at: input.createdAt ?? nowSeconds(),
      tags,
      content: input.content,
    },
    secretKeyBytes(input.secretKey),
  );
}

export function buildCanvas(input: CanvasInput): VerifiedEvent {
  const tags: string[][] = [[TAG_GROUP, input.channelId]];
  if (input.authTag) tags.push([...input.authTag]);
  return finalizeEvent(
    {
      kind: KIND_CANVAS,
      created_at: input.createdAt ?? nowSeconds(),
      tags,
      content: input.content,
    },
    secretKeyBytes(input.secretKey),
  );
}

/** The NIP-10 root of a captured message, if it carries one. */
export function threadRootOf(event: { tags: string[][] }): string | undefined {
  const marked = event.tags.find((t) => t[0] === TAG_EVENT && t[3] === MARKER_ROOT);
  if (marked) return marked[1];
  // Deprecated positional NIP-10: the first `e` tag is the root.
  const first = event.tags.find((t) => t[0] === TAG_EVENT);
  return first?.[1];
}

/** Validates an owner attestation tag's shape (not its signature). */
export function isAuthTag(value: unknown): value is AuthTag {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value[0] === TAG_AUTH &&
    /^[0-9a-f]{64}$/.test(String(value[1])) &&
    typeof value[2] === 'string' &&
    /^[0-9a-f]{128}$/.test(String(value[3]))
  );
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
