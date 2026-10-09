// target.ts — the comms channel string that selects BuzzCommsAdapter and carries
// threading (feature 20260905-104436-buzz-acp-integration,
// contracts/buzz-relay-events.md "Channel string").
//
//   buzz:<channelId>                         top-level post
//   buzz:<channelId>!root=<eventId>          reply inside the incident thread
//   buzz:<channelId>!root=<r>!reply=<e>      reply to one specific message
//   buzz:<channelId>!canvas                  replace the Landfall canvas section
//
// This is the ONLY parser of that string; the adapter and the reactor both use it.
export const BUZZ_TARGET_PREFIX = 'buzz:';

export interface BuzzTarget {
  channelId: string;
  root?: string;
  reply?: string;
  canvas?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_64 = /^[0-9a-f]{64}$/;

export function isBuzzTarget(channel: string): boolean {
  return channel.startsWith(BUZZ_TARGET_PREFIX);
}

export function encodeBuzzTarget(target: BuzzTarget): string {
  assertChannelId(target.channelId);
  let out = `${BUZZ_TARGET_PREFIX}${target.channelId}`;
  if (target.canvas) {
    if (target.root || target.reply) {
      throw new Error('buzz-bridge: a canvas target carries no thread references');
    }
    return `${out}!canvas`;
  }
  if (target.reply && !target.root) {
    throw new Error('buzz-bridge: a reply target needs its thread root');
  }
  if (target.root) {
    assertEventId(target.root);
    out += `!root=${target.root}`;
  }
  if (target.reply) {
    assertEventId(target.reply);
    out += `!reply=${target.reply}`;
  }
  return out;
}

export function parseBuzzTarget(channel: string): BuzzTarget {
  if (!isBuzzTarget(channel)) {
    throw new Error(`buzz-bridge: not a buzz target: ${channel}`);
  }
  const [channelId, ...parts] = channel.slice(BUZZ_TARGET_PREFIX.length).split('!');
  assertChannelId(channelId);
  const target: BuzzTarget = { channelId };
  for (const part of parts) {
    if (part === 'canvas') {
      target.canvas = true;
      continue;
    }
    const eq = part.indexOf('=');
    const key = eq === -1 ? part : part.slice(0, eq);
    const value = eq === -1 ? '' : part.slice(eq + 1);
    if (key === 'root' || key === 'reply') {
      assertEventId(value);
      target[key] = value;
      continue;
    }
    throw new Error(`buzz-bridge: unknown target modifier "${part}"`);
  }
  if (target.canvas && (target.root || target.reply)) {
    throw new Error('buzz-bridge: a canvas target carries no thread references');
  }
  if (target.reply && !target.root) {
    throw new Error('buzz-bridge: a reply target needs its thread root');
  }
  return target;
}

function assertChannelId(channelId: string): void {
  if (!UUID.test(channelId)) {
    throw new Error('buzz-bridge: channel id must be a UUID');
  }
}

function assertEventId(id: string): void {
  if (!HEX_64.test(id)) {
    throw new Error('buzz-bridge: event id must be 64 lowercase hex characters');
  }
}
