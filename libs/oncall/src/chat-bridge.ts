// chat-bridge.ts — the PURE half of the chat-workspace bridge (Landfall Edge
// US8, T195/T196; spec.md FR-052/FR-054/FR-055, `research.md` R10).
//
// ── WHY THIS SITS BESIDE `channel-mirror.ts` AND NOT IN A NEW LIB ───────────
//
// The mirror and the bridge are two OUTPUT SHAPES over one mechanism, not two
// mechanisms. `ChannelMirrorService` already owns everything US8 scenario 1
// needs and everything scenario 3 promises — a NATS-subscribed reactor with a
// fixed loop-safe allow-list, a per-incident in-flight lock, a per-minute rate
// cap, content-hash de-dupe, freeze-on-close, background-role gating,
// per-tenant credential resolution, default-OFF real egress, and a
// Landfall-owned bot identity. A parallel bridge subsystem would be a SECOND,
// separately-gated path to a real customer workspace, which is the one thing
// `research.md` R10 rejects outright.
//
// So the split is: the mirror answers "what is true NOW" in ONE message
// refreshed in place; the bridge answers "what just happened" as ONE post per
// entry. Same reactor, same gate, same de-dupe discipline, different render.
//
// ── THE ALLOW-LIST IS PARALLEL, NOT WIDENED, AND THAT IS THE POINT ─────────
//
// `MATERIAL_TYPES` (channel-mirror.service.ts) is the set of events that change
// the STATUS. Widening it to carry bridgeable entries would silently make every
// new bridge entry also force a status refresh — two posts per event, and the
// rate cap consumed twice as fast. `BRIDGEABLE_TYPES` is therefore its own set,
// and the two overlap only where an event genuinely does both.
//
// ⚠️ LOOP SAFETY IS A PROPERTY OF THIS SET AND OF NOTHING ELSE. Neither
// `oncall.channel.mirrored` nor `chat.bridge.entry.*` is in it, so the bridge
// cannot react to its own output. That is the same structural guarantee the
// mirror has, restated here because a bridge is exactly the shape of thing that
// grows a feedback loop the first time someone adds "and also post replies".

import { escapeUntrusted } from './paging';

/**
 * The fixed, loop-safe allow-list of event types that produce a bridged entry
 * (FR-052's "bounded allow-list, not the whole timeline").
 *
 * WHAT IS DELIBERATELY ABSENT, since an absence is what nothing fails on:
 *
 *   • `chat.message` and every free-text room event — the bridge is for
 *     SIGNIFICANT entries; relaying the room's conversation into a channel
 *     turns a war room into a mirror of itself and doubles every notification
 *     a responder already has.
 *   • `oncall.channel.mirrored` and `chat.bridge.*` — the bridge's own output.
 *     Their absence is what makes a loop structurally impossible rather than
 *     merely unlikely.
 *   • `edge.capture.*` / raw investigation capture — it is redacted locally and
 *     published selectively (FR-009); re-publishing it to a chat workspace
 *     would put it in front of an audience the redaction policy never
 *     considered.
 */
export const BRIDGEABLE_TYPES: ReadonlySet<string> = new Set([
  'agent.finding',
  'edge.finding',
  'agent.hypothesis.raised',
  'proposal.opened',
  'proposal.decided',
  'line.ruled_out',
  'incident.resolved',
  'incident.closed',
]);

/** A timeline event as the bridge reads it. */
export interface BridgeableEvent {
  seq?: number;
  type: string;
  payload?: Record<string, unknown>;
}

/** One rendered bridge entry, ready to be drafted through the comms gate. */
export interface BridgeEntry {
  /** The rendered post. Every untrusted span escaped (feature 028's FR-014). */
  text: string;
  /** Content hash, for the same de-dupe reason `statusHash` exists. */
  hash: string;
  /** Who or what produced the entry — FR-052's attribution requirement. */
  attribution: string;
  /** The proposal this entry is about, when it is about one. Present only for
   * `proposal.opened`, and it is what a vote affordance would address. */
  proposalId?: string;
}

/** One-line human label per bridgeable type. A closed map rather than a
 * prettified event name, so a new event type cannot leak its internal dotted
 * name into a customer's channel by default. */
const HEADLINES: Readonly<Record<string, string>> = {
  'agent.finding': 'New finding',
  'edge.finding': 'New finding',
  'agent.hypothesis.raised': 'New hypothesis',
  'proposal.opened': 'Decision opened',
  'proposal.decided': 'Decision reached',
  'line.ruled_out': 'Line ruled out',
  'incident.resolved': 'Incident resolved',
  'incident.closed': 'Incident closed',
};

/**
 * Render one timeline event as a bridged entry, or `undefined` when this event
 * is not bridgeable at all.
 *
 * ⚠️ ATTRIBUTION IS READ FROM THE PAYLOAD'S `displayName`, NEVER RESOLVED HERE
 * AND NEVER FALLING BACK TO AN ID. Feature 024 stamps a display name onto every
 * attributed event at write time precisely so downstream readers render a name
 * without a second lookup and without ever seeing a raw id. An entry whose
 * payload carries no name is attributed to the generic role rather than to the
 * raw `humanActorId` — a customer's chat workspace is the LAST place a raw
 * internal identifier should surface, and the id buys the reader nothing there.
 */
export function buildBridgeEntry(event: BridgeableEvent): BridgeEntry | undefined {
  if (!event || !BRIDGEABLE_TYPES.has(event.type)) return undefined;
  const p = event.payload ?? {};
  const attribution = attributionOf(p);
  const headline = HEADLINES[event.type] ?? 'Update';
  const detail = detailOf(event.type, p);
  const text = detail
    ? `${headline} — ${attribution}\n${detail}`
    : `${headline} — ${attribution}`;
  const proposalId =
    event.type === 'proposal.opened' && typeof p.proposalId === 'string' && p.proposalId
      ? p.proposalId
      : undefined;
  return {
    text,
    hash: bridgeEntryHash(text),
    attribution,
    ...(proposalId ? { proposalId } : {}),
  };
}

/**
 * The body text per event type. Each field is escaped, and each is capped —
 * an unbounded finding pasted into a channel is both a readability problem and
 * a way to push everything else out of a responder's viewport.
 */
function detailOf(type: string, p: Record<string, unknown>): string {
  switch (type) {
    case 'agent.finding':
    case 'edge.finding':
      return escapeUntrusted(p.summary ?? p.text ?? p.statement, 400);
    case 'agent.hypothesis.raised':
      return escapeUntrusted(p.statement ?? p.hypothesis ?? p.text, 400);
    case 'proposal.opened':
      return escapeUntrusted(p.statement, 400);
    case 'proposal.decided': {
      const verdict = escapeUntrusted(p.verdict, 20) || 'decided';
      const statement = escapeUntrusted(p.statement, 300);
      return statement ? `${verdict}: ${statement}` : verdict;
    }
    case 'line.ruled_out':
      return escapeUntrusted(p.statement ?? p.lineKey, 400);
    case 'incident.resolved':
    case 'incident.closed':
      return escapeUntrusted(p.summary ?? p.reason, 400);
    default:
      return '';
  }
}

/**
 * FR-052's attribution, one field, no id fallback.
 *
 * A `kind: 'system'` payload is attributed to Landfall itself rather than to a
 * name, because a derived transition is not somebody's action — the same rule
 * `ProposalsService` applies when it attributes `proposal.decided` to the
 * service and not to the last voter.
 */
function attributionOf(p: Record<string, unknown>): string {
  const kind = typeof p.kind === 'string' ? p.kind : '';
  if (kind === 'system') return 'Landfall';
  const name = escapeUntrusted(p.displayName, 60);
  if (name) return name;
  return kind === 'agent' ? 'An investigating agent' : 'A participant';
}

/** Stable content hash (djb2) — `statusHash`'s shape, for the same reason: the
 * hash IS the content, so a de-dupe check needs no counter to bump. */
export function bridgeEntryHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return `b${h.toString(16)}`;
}

/**
 * The bridge's own configuration for one incident — the ONLY input to
 * {@link chatBridgeVersionOf}.
 */
export interface ChatBridgeConfig {
  /** The chat channel entries are posted into. */
  channelRef: string;
  /** The workspace the channel belongs to (Slack team id), when known. */
  workspaceRef?: string;
  /** Whether votes may be cast from the channel back into the incident. */
  inboundVotesEnabled: boolean;
}

/**
 * The content-hash version a bridge's STANDING APPROVAL is bound to.
 *
 * ⚠️ THIS EXISTS BECAUSE OF PRINCIPLE V, AND IT IS THE HALF OF T196 THAT IS
 * EASY TO GET WRONG. US8 scenario 1 says entries "appear" in the channel, which
 * implies auto-posting — and with real egress ON, `ChannelMirrorService`
 * DRAFTS through the feature-009 approval gate, as does paging. Auto-posting
 * around that gate would be the only path in this codebase that writes to a
 * customer workspace with no human decision behind it.
 *
 * The sanctioned way through is feature 056's STANDING APPROVAL, and the part
 * of it that matters is not the table — it is `escalationPolicyVersionOf`'s
 * property: the approval is bound to a deterministic content hash OF THE
 * CONFIGURATION IT APPROVED, so any edit invalidates it structurally, with no
 * counter for a write path to forget to bump.
 *
 * ⚠️ RECORDED DIVERGENCE FROM T196'S LITERAL WORDING, and the reason is the
 * property itself. T196 says "ride feature 056's standing approval". Riding
 * that row LITERALLY — reusing `escalationPolicyVersionOf(escalationConfig)` as
 * the bridge's version — would hash the wrong configuration: an org could
 * re-point its bridge at a different channel, or turn inbound votes on, and the
 * escalation hash would not move, so an approval granted for one channel would
 * silently keep authorizing posts into another. That is precisely the failure
 * the content hash exists to prevent, reintroduced by reusing it across two
 * configurations. So the MECHANISM is reused verbatim (same DJB2 shape as
 * `escalationPolicyVersionOf` and `libs/comms`'s `versionOf`, same
 * "the version IS the content" reasoning) over the bridge's OWN config.
 */
export function chatBridgeVersionOf(config: ChatBridgeConfig): string {
  const canonical = `${config.channelRef}|${config.workspaceRef ?? ''}|${
    config.inboundVotesEnabled ? 'inbound' : 'outbound-only'
  }`;
  let h = 5381;
  for (let i = 0; i < canonical.length; i++) h = ((h << 5) + h + canonical.charCodeAt(i)) >>> 0;
  return `v${h.toString(16)}`;
}
