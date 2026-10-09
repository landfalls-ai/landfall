// read-verbs.ts — the five panel read verbs (Landfall Edge T050;
// `contracts/panel-daemon-ipc.md`, "Read verbs").
//
// ⚠️ EVERY READ IS SERVED FROM THE LOCAL MIRROR, NEVER THE NETWORK. That is
// Appendix A6 and it is the whole shape of the product's offline story: a
// control-plane partition degrades a read to STALE, MARKED WITH ITS AGE —
// never a hang, never an error, never an empty view (US1 AS4, FR-004).
//
// Nothing in this file may `await` a network call. Not as a rule of taste: the
// panel calls `frame` on every open, and a read that could block on the network
// turns "the office wifi dropped" into a panel that spins during an incident.
// The daemon's `live-room.ts` is the only thing that talks to the control plane,
// and it writes into the mirror these verbs read.
//
// THE AGE IS ON THE READ, NOT BESIDE IT. Every verb returns {@link Aged}, so a
// caller cannot render a value without having been handed its age and its
// staleness. A shape where freshness was a separate `status` call is a shape
// where the panel renders the frame and forgets the badge — and a war room that
// silently shows forty-minute-old state as current is worse than one that shows
// nothing.
//
// ⚠️ `harnesses` IS NOW REAL (T129, Phase 7). It was wired from T050 returning
// honest emptiness rather than omitted — `contracts/panel-daemon-ipc.md` lists
// five read verbs, and a panel that got `-32601 unknown method` for one of them
// could not tell "not built yet" from "this daemon is broken". The default here
// is still an empty list, for a daemon constructed without a discovery probe
// (every spec that does not care about harnesses), and the composition root
// supplies the real one.
//
// ⚠️ AND IT IS THE ONE READ THAT DOES NOT COME FROM THE MIRROR. Everything else
// in this file is a projection of incident state; discovery is a fact about the
// LOCAL MACHINE, which no control plane knows and no partition can make stale.
// It still returns `Aged` — uniformly, so no caller has to learn which reads
// carry an age — and its age is the mirror's, which is honest: it says nothing
// about the freshness of a probe that ran just now, and a caller that renders it
// as one is reading a field this verb does not claim.
import type { MirrorStore } from '../mirror/store';
import type { CliDaemonRooms } from '../cli-daemon';
import { MEANINGFULNESS_RULE } from '../capture/meaningfulness';
import { aged } from '../mirror/freshness';
import { buildDaemonHealth, type DaemonHealthReport } from '../verify/health';
import type { Aged, Attention, ComponentStatus, ReadVerb, RoomEventsResult, StatusResult } from './protocol';
import type { VerbHandler } from './server';
import type { RoomWaiters, VoiceRing } from './room-waiters';
import { foldAttention } from '../attention';

/** What the daemon knows about the room it is attached to. `undefined` before
 * any incident has been joined — a first-run state the panel renders as "not
 * joined", never as an empty incident. */
export interface RoomSnapshot {
  incidentId: string;
  /** The organization slug the incident lives under. Carried so `frame` can
   * name the room even before the first hydration lands (feature
   * 20260905-104436, T032: the ACP process rebinds from this read). */
  slug?: string;
  /** Epoch ms of the last successful control-plane sync, or `undefined` if
   * there has never been one. */
  lastSyncedAtMs?: number;
}

export interface ReadVerbDeps {
  store: MirrorStore;
  room: () => RoomSnapshot | undefined;
  daemon: () => StatusResult['daemon'];
  controlPlane: () => StatusResult['controlPlane'];
  /** FR-032/FR-033's per-harness attach tier. Empty until Phase 6. */
  attach?: () => StatusResult['attach'];
  /** ⚠️ NOT decoration — `contracts/panel-daemon-ipc.md` requires
   * guardrail-inactive be VISIBLE rather than inferred, because FR-040/SC-012
   * guarantee an investigator can quit Edge and keep working, and a panel that
   * could not say "guardrails inactive" would let their absence be assumed.
   * Reports `inactive` until Phase 6 builds the PDP, which is the true value. */
  guardrail?: () => StatusResult['guardrail'];
  /** FR-022's addressed deliveries. Empty until Phase 5 (US3). */
  deliveries?: () => unknown[];
  /** FR-043's discovery (T129). A function rather than a value because a harness
   * can be installed, or a Codex feature flag flipped, while the daemon is
   * running — a list captured at construction would tell an investigator their
   * newly-installed harness does not exist. */
  harnesses?: () => unknown[];
  /** Attach HOSTS (feature 20260905-104436, T034). Same posture as
   * `harnesses`: a local-machine probe, a function so it is re-read per call. */
  hosts?: () => unknown[];
  /** Each harness's own icon, as a `data:` URL (2026-09-11; see
   * `daemon/harness/icons.ts`). Deliberately the OPPOSITE posture from
   * `harnesses`/`hosts` above: a harness's icon does not change while it stays
   * installed, extracting one means a real `sips` subprocess per harness, and
   * this is read on the SAME ~1s poll `harnesses` is (`App.tsx`'s `POLL_MS`)
   * — so `main.ts`'s implementation caches the result rather than re-running
   * `sips` four times a second for artwork that never moves. */
  icons?: () => Record<string, string>;
  /** What this install carries, can install, or must get from a vendor
   * (specs/20260914-090029-edge-desktop-parity, T087; `harness/components.ts`).
   * Probed per call like `harnesses`: an install in progress changes it. */
  components?: () => ComponentStatus[];
  /** The CLI room daemon's rooms and readers (`daemon/cli-daemon.ts`), from the
   * watcher's cache. Same local, no-credential posture as `harnesses`. */
  cliRooms?: () => CliDaemonRooms;
  /**
   * ⚠️ THE GUARDRAIL RULE SET ITSELF (T161), for the Full tier's PDP — which
   * runs in a DIFFERENT PROCESS from this daemon, because the ACP proxy is
   * spawned by the investigator's editor rather than by launchd.
   *
   * `status.guardrail` reports the STATE and is what the panel renders; this
   * returns the rules. See `protocol.ts`'s `READ_VERBS` for why the surface was
   * widened here rather than letting that process open the encrypted mirror
   * itself or fetch per tool call. Defaults to a disabled, empty set: an
   * un-configured org is the common case and must read as "nothing is refused",
   * never as an error.
   */
  guardrails?: () => unknown;
  /**
   * ⚠️ CAPTURE'S COUNTERS (T058/T059/T065). Not decoration, for the same reason
   * `guardrail` above is not: three of this feature's decisions are "drop it and
   * TELL the investigator", and each is only acceptable because it is visible.
   *
   * The default reports honest zeros with the shipped rule id, so a daemon with
   * no capture attached says "nothing has been captured" rather than
   * `-32601 unknown field` — the same distinction `harnesses` draws between "not
   * built yet" and "this daemon is broken".
   */
  capture?: () => StatusResult['capture'];
  /** FR-010's "tell the participant what the purge dropped". Absent when the
   * last retention pass dropped nothing unpublished. */
  retention?: () => StatusResult['retention'];
  /** Which control plane the daemon resolved and from where
   * (specs/20260914-090029-edge-desktop-parity, T008). Absent in tests that
   * build the verbs without a daemon; the panel treats a missing field as
   * "unknown", never as a localhost default. */
  config?: () => StatusResult['config'];
  /** `status.viewer` — the subject of the held session (transport-seam §5).
   * Absent in tests that build the verbs without a daemon. */
  viewer?: () => StatusResult['viewer'];
  /**
   * What `room.events` waits on and drains (transport-seam §4). Absent means
   * the verb answers from the mirror alone and never waits — the shape a
   * unit test without a live room gets.
   */
  live?: {
    waiters: RoomWaiters;
    voice: VoiceRing;
    presenceGeneration(incidentId: string): number;
  };
  /** "Landfall 153" for an incident the daemon knows by number (the org
   * dashboard cache); `undefined` otherwise. For `attention`'s rows. */
  displayIdFor?: (incidentId: string) => string | undefined;
  now?: () => number;
}

/** `room.events`' hard ceiling: longer than this and the panel's RPC client
 * (25 s socket timeout, T034) would give up first and report the daemon as
 * unusable when it was merely waiting. */
export const MAX_ROOM_EVENTS_WAIT_MS = 20_000;

/** What `status.capture` reports before any capture pipeline is attached. Zeros
 * rather than `undefined`: a panel that has to distinguish "no field" from "zero"
 * will eventually render one as the other. */
export const EMPTY_CAPTURE_STATS: StatusResult['capture'] = {
  offered: 0,
  spooled: 0,
  droppedOverRedacted: 0,
  droppedForBackpressure: 0,
  refusedSpoolFull: 0,
  refusedRedactionViolation: 0,
  errors: 0,
  // Imported rather than repeated: two declarations of the rule id is two things
  // to drift, and the whole point of putting it on the wire is that a reader can
  // trust it names the threshold actually running.
  meaningfulnessRuleId: MEANINGFULNESS_RULE.id,
  pending: 0,
};

/** One timeline row as the panel reads it. A projection of `MirrorEntry` with
 * the encrypted payload already decrypted by the store. */
export interface TimelineRow {
  seq: number;
  type: string;
  actor: Record<string, unknown>;
  payload: Record<string, unknown>;
  /** ⚠️ ADVISORY ONLY (T057, Appendix A7). Present so the panel can DISPLAY a
   * time; `seq` is what orders. Rows arrive here already sorted by `seq`, and a
   * consumer that re-sorts by this field reintroduces exactly the clock-skew
   * bug the mirror avoids. */
  createdAt: string;
}

export function createReadVerbs(deps: ReadVerbDeps): Record<ReadVerb, VerbHandler> {
  const now = deps.now ?? ((): number => Date.now());

  /** The freshness inputs shared by every read, computed once per call so two
   * verbs answered in the same breath cannot report different ages. */
  const context = (): {
    incidentId?: string;
    asOfSeq: number;
    lastSyncedAtMs?: number;
    connected: boolean;
    now: number;
  } => {
    const room = deps.room();
    const connected = deps.controlPlane().connected;
    return {
      ...(room ? { incidentId: room.incidentId } : {}),
      asOfSeq: room ? deps.store.headSeq(room.incidentId) : -1,
      ...(room?.lastSyncedAtMs !== undefined ? { lastSyncedAtMs: room.lastSyncedAtMs } : {}),
      connected,
      now: now(),
    };
  };

  const verbs: Record<ReadVerb, VerbHandler> = {
    /**
     * `status` — the one read the panel makes before anything else. The three
     * states this design refuses to let be inferred are all here: whether the
     * control plane is reachable, whether guardrails are active, and how old
     * the mirror is.
     */
    status: (): StatusResult => {
      const ctx = context();
      return {
        daemon: deps.daemon(),
        controlPlane: deps.controlPlane(),
        attach: deps.attach?.() ?? [],
        // ⚠️ THE DEFAULT IS `advisory`, NOT `blocking`. A daemon constructed
        // without a guardrail source enforces nothing, and the field that says
        // so has to say so — the same reason `state` defaults to `inactive`
        // here rather than to something reassuring.
        guardrail: deps.guardrail?.() ?? { state: 'inactive', enforcement: 'advisory' },
        mirror: {
          asOfSeq: ctx.asOfSeq,
          freshnessMs: aged(null, ctx).freshnessMs,
        },
        capture: deps.capture?.() ?? EMPTY_CAPTURE_STATS,
        ...(deps.retention?.() ? { retention: deps.retention()! } : {}),
        ...(deps.config ? { config: deps.config() } : {}),
        ...(deps.viewer ? { viewer: deps.viewer() } : {}),
      };
    },

    /**
     * `room.events` — the long-poll (transport-seam §4). Answers at once when
     * the caller is behind on anything (entries past `sinceSeq`, or a
     * `generation` older than the room's), otherwise holds for up to
     * `timeoutMs` and then answers with whatever is there — possibly nothing,
     * which the panel treats as "still connected, nothing new". Never waits
     * on the control plane: `connected` is reported, not awaited.
     */
    'room.events': async (params: Record<string, unknown>): Promise<RoomEventsResult> => {
      const incidentId = typeof params.incidentId === 'string' ? params.incidentId : '';
      const sinceSeq = asSeq(params.sinceSeq);
      const sinceGeneration = typeof params.generation === 'number' && Number.isFinite(params.generation) ? params.generation : -1;
      const timeoutMs = Math.min(
        MAX_ROOM_EVENTS_WAIT_MS,
        typeof params.timeoutMs === 'number' && params.timeoutMs >= 0 ? params.timeoutMs : MAX_ROOM_EVENTS_WAIT_MS,
      );
      const sinceVoice = asSeq(params.sinceVoiceSeq);

      const page = (): RoomEventsResult => {
        const ctx = context();
        const following = ctx.incidentId === incidentId && incidentId !== '';
        const rows = following ? deps.store.entriesSince(incidentId, sinceSeq).slice(0, MAX_TIMELINE_ROWS) : [];
        return {
          events: rows.map((entry) => ({
            seq: entry.seq,
            type: entry.type,
            ...(typeof entry.actor.actorType === 'string' ? { actorType: entry.actor.actorType } : {}),
            ...(typeof entry.actor.actorId === 'string' ? { actorId: entry.actor.actorId } : {}),
            payload: entry.payload,
            occurredAt: entry.createdAt,
          })),
          asOfSeq: following ? ctx.asOfSeq : -1,
          generation: deps.live?.waiters.generation(incidentId) ?? 0,
          presenceGeneration: deps.live?.presenceGeneration(incidentId) ?? 0,
          deliveries: deps.deliveries?.() ?? [],
          voicePartials: deps.live?.voice.since(incidentId, sinceVoice) ?? [],
          connected: ctx.connected,
          freshnessMs: aged(null, ctx).freshnessMs,
        };
      };

      const first = page();
      if (first.events.length > 0 || first.generation > sinceGeneration || !deps.live) return first;
      await deps.live.waiters.wait(incidentId, sinceGeneration, timeoutMs);
      return page();
    },

    /** `attention` — data-model §6, folded by `daemon/attention.ts`. */
    attention: (params: Record<string, unknown>): Attention => {
      const ctx = context();
      const room = deps.room();
      const base = { asOfSeq: ctx.asOfSeq, freshnessMs: aged(null, ctx).freshnessMs };
      if (!ctx.incidentId) return { votesWaiting: [], urgentDeliveries: 0, ...base };
      const seen = Array.isArray(params.seenProposalIds)
        ? params.seenProposalIds.filter((id): id is string => typeof id === 'string')
        : [];
      const fold = foldAttention({
        incidentId: ctx.incidentId,
        slug: room?.slug ?? '',
        entries: deps.store.entriesSince(ctx.incidentId, -1),
        viewerHumanActorId: deps.viewer?.()?.humanActorId ?? null,
        pendingDeliveries: (deps.deliveries?.() ?? []) as Array<{ tier: string }>,
        seenProposalIds: seen,
      });
      const displayId = deps.displayIdFor?.(ctx.incidentId);
      return {
        ...fold,
        votesWaiting: fold.votesWaiting.map((v) => ({ ...v, ...(displayId ? { displayId } : {}) })),
        ...base,
      };
    },

    /**
     * `frame` — the cached server-computed frame, with its age.
     *
     * `value: null` when nothing has ever hydrated. Explicitly null rather than
     * an empty frame shape: an empty brief with an empty participant list is a
     * claim about the incident ("nothing is known, nobody is here"), and the
     * daemon does not know that. Null is the absence of a claim, which is what
     * a panel needs in order to render "not joined yet" instead of a war room
     * that looks abandoned.
     */
    frame: (): Aged<Record<string, unknown> | null> => {
      const ctx = context();
      if (!ctx.incidentId) return aged(null, ctx);
      const cached = deps.store.getFrame(ctx.incidentId);
      // ⚠️ THE ROOM'S IDENTITY RIDES THE FRAME (feature 20260905-104436, T032).
      // The server-computed frame carries the incident's title, severity and
      // brief but not its id; the daemon knows the id the moment it joins,
      // BEFORE the first hydration lands. A joined-but-not-yet-hydrated room is
      // therefore `{ incidentId, slug }` rather than `null`: "not joined" and
      // "joined, nothing mirrored yet" are different answers, and the ACP
      // process binds on the first one being false.
      const room = deps.room();
      return aged(
        {
          ...(cached?.frame ?? {}),
          incidentId: ctx.incidentId,
          ...(room?.slug ? { slug: room.slug } : {}),
        },
        ctx,
      );
    },

    /**
     * `timeline` — mirror entries after a cursor, deduped by `seq`.
     *
     * Deduplication is structural rather than performed here: `mirror_entry`'s
     * PRIMARY KEY is `seq`, so the store cannot hold two rows for one position.
     * The ordering is the store's `ORDER BY seq ASC` for the same reason —
     * see this file's note on `createdAt`.
     */
    timeline: (params: Record<string, unknown>): Aged<TimelineRow[]> => {
      const ctx = context();
      if (!ctx.incidentId) return aged([], ctx);
      const sinceSeq = asSeq(params.sinceSeq);
      const limit = asLimit(params.limit);
      const rows = deps.store
        .entriesSince(ctx.incidentId, sinceSeq)
        .slice(0, limit)
        .map((entry) => ({
          seq: entry.seq,
          type: entry.type,
          actor: entry.actor,
          payload: entry.payload,
          createdAt: entry.createdAt,
        }));
      return aged(rows, ctx);
    },

    /**
     * `deliveries` — pending tiered deliveries for this participant, with
     * attribution (FR-022).
     *
     * Empty until Phase 5 builds the router. Wired now for the same reason
     * `harnesses` is: an absent verb and an empty one are different answers,
     * and only one of them is true today.
     */
    deliveries: (): Aged<unknown[]> => aged(deps.deliveries?.() ?? [], context()),

    /** `harnesses` — FR-043 discovery (T129). See this file's header for why
     * this one read is not a projection of the mirror. */
    harnesses: (): Aged<unknown[]> => aged(deps.harnesses?.() ?? [], context()),

    /** `hosts` — attach HOSTS and this machine's attachment through each
     * (feature 20260905-104436, T034/T037). Local, like `harnesses`. */
    hosts: (): Aged<unknown[]> => aged(deps.hosts?.() ?? [], context()),

    /** `icons` — see `ReadVerbDeps.icons`'s own doc comment for the caching
     * rationale; this handler is a thin pass-through, same shape as
     * `harnesses`/`hosts`, not a second cache. */
    icons: (): Aged<Record<string, string>> => aged(deps.icons?.() ?? {}, context()),

    /** `components` — self-install §3; see `ReadVerbDeps.components`. */
    components: (): Aged<ComponentStatus[]> => aged(deps.components?.() ?? [], context()),
    cliRooms: (): Aged<CliDaemonRooms> =>
      aged(deps.cliRooms?.() ?? { available: false, socketPath: '', rooms: [] }, context()),

    /**
     * `guardrails` — the rule set the Full tier's PDP enforces (T161).
     *
     * ⚠️ THE AGE ON THIS READ IS THE MIRROR'S, AND THE RULE SET CARRIES ITS OWN
     * `asOf` INSIDE. They answer different questions and both matter: the
     * mirror's age says how current this daemon's view of the ROOM is, and the
     * set's `asOf` says how current the ORGANIZATION'S POLICY is. A partition
     * ages the first immediately and the second not at all — the rules keep
     * enforcing, and may never relax on staleness.
     */
    guardrails: (): Aged<unknown> =>
      aged(deps.guardrails?.() ?? { enabled: false, version: 0, asOf: new Date(0).toISOString(), rules: [] }, context()),

    /**
     * `health` — the OPERATOR's read (T218).
     *
     * ⚠️ IT CALLS `status()` RATHER THAN RE-READING THE DEPS. One input, two
     * judgments: a daemon that told an operator it was healthy while telling
     * its own investigator it was offline would be worse than either signal
     * alone, and reading `deps` twice is exactly how that happens — `context()`
     * is already recomputed per call for the same reason.
     *
     * ⚠️ AND IT IS NOT WRAPPED IN `Aged`, WHICH EVERY OTHER READ HERE IS. That
     * is not an oversight and not an exception to this file's rule: `Aged` marks
     * how old the MIRROR's view of the incident is, and this verb reports on the
     * DAEMON, which is not a projection of anything remote and cannot be stale.
     * The mirror's age is not absent from the answer — it is the `mirror` check,
     * where it has been turned into a verdict, which is the whole point of this
     * verb. A caller reading `freshnessMs` off a health report would be reading
     * the age of the wrong thing.
     */
    health: (): DaemonHealthReport => {
      const status = (verbs.status as () => StatusResult)();
      return buildDaemonHealth(status, now);
    },
  };

  return verbs;
}

/** A cursor from the panel. Anything unparseable is `-1` ("from the start"),
 * never a throw: a malformed cursor is a panel bug, and answering it with the
 * whole timeline is both correct and harmless, whereas an exception here would
 * surface as a war room that will not open. */
function asSeq(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : -1;
}

/** Bounded so a panel bug cannot ask the daemon to decrypt and serialize an
 * entire incident's timeline in one synchronous call. 2,034 events in one real
 * incident with three agents is the datapoint plan.md carries; FR-008's
 * automatic capture raises it. */
const MAX_TIMELINE_ROWS = 2_000;

function asLimit(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return MAX_TIMELINE_ROWS;
  return Math.min(Math.floor(n), MAX_TIMELINE_ROWS);
}
