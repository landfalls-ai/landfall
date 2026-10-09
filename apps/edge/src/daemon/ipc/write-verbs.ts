// write-verbs.ts — the panel's eight write verbs (Landfall Edge T112/T113;
// `contracts/panel-daemon-ipc.md`, "Write verbs").
//
// ⚠️ THIS FILE WIDENS A SURFACE THAT WAS DELIBERATELY NARROW, SO IT RE-DERIVES
// THE BOUNDARY RATHER THAN ASSUMING IT. `EDGE_AGENT_INTEGRATION.md` §6.1.1 keeps
// three verbs, none of which writes to the room and none of which returns a
// token. The panel genuinely needs writes — spec.md:402: *"Decisions happen in
// the Landfall panel or a bridged chat workspace"*, and voting inside the
// harness's own terminal is explicitly out of scope — so the surface widens, and
// the three rules below are what keeps the widening safe.
//
// ── RULE 1 — THE PANEL SUPPLIES NO IDENTITY, AND CANNOT ────────────────────
//
// `humanActorId` is the daemon's edge-session subject, verified server-side as
// `req.user.sub`. It is never a value the panel names, and the enforcement is
// STRUCTURAL rather than a filter here: every params shape below is validated
// against the `.strict()` `libs/contracts` schema the SERVER validates, and none
// of those schemas has anywhere to put an actor. A panel that sent one gets a
// local rejection with a reason, not a silently-stripped field — because a
// caller whose identity claim was quietly dropped believes something about the
// write that is not true.
//
// A vote or an attention feed keyed on a client-supplied identity is a write AS,
// or a read OF, somebody else's queue. That is why this is rule one.
//
// ── RULE 2 — EVERY WRITE IS ENQUEUED, NEVER ISSUED SYNCHRONOUSLY ───────────
//
// Each carries a CLIENT-GENERATED `idempotencyKey` and goes onto the durable
// outbound spool with an `fsync` before this function returns. A panel crash
// between enqueue and publish can then neither duplicate the write (the server
// dedupes on the key) nor lose it (it is on disk). It is also what makes a vote
// cast during a network partition a vote that lands later rather than a vote
// that failed — FR-010, and the reason the spool exists at all.
//
// ── RULE 3 — A WRITE RETURNS ACCEPTANCE, NEVER A VERDICT ───────────────────
//
// `{ outcome: 'accepted' | 'rejected-locally' }` and nothing more of the
// SERVER's. The server's answer — did the proposal pass, did the claim win the
// race — arrives back through the ordinary mirror update, so there is EXACTLY
// ONE path by which state becomes true. A verb that returned the verdict would
// be a second one, and the two would disagree the first time a response was lost
// in flight. (`redactionCount` is not a verdict and is not the server's: it is
// what rule 4 removed on this laptop, before anything was sent.)
//
// ── RULE 4 — NOTHING A PERSON TYPED IS SPOOLED UNREDACTED ──────────────────
//
// Every params shape here carries FREE TEXT a responder typed under pressure —
// a proposal `statement`, a vote `reason`, a line `label`, each up to 400
// characters (`libs/contracts/src/dto/edge-decisions.ts`). That text is appended
// to an APPEND-ONLY timeline and broadcast live to the whole room, so a
// connection string pasted in while explaining a vote is a credential published
// to every current participant and kept forever.
//
// The capture path has always run `libs/edge-redaction`'s `serializeCapture`
// chokepoint before an entry touches disk (`capture/pipeline.ts` step 4); this
// path did not, and "redacted later in the post-incident view" is not the same
// guarantee — FR-009 is specific that removal happens *on the investigator's
// machine before anything is sent*, and a spool entry can sit through a crash, a
// restart and a reboot before it publishes. So `enqueue` below runs the SAME
// module, the SAME ruleset and the SAME fail-closed assertion, and the server
// runs it again on arrival (`apps/core-api/src/edge/capture-redaction.ts`) for
// the callers that are not this daemon.
//
// ── VERBS THAT MUST NOT EXIST (T113) ───────────────────────────────────────
//
// Named in `protocol.ts`'s `FORBIDDEN_VERBS` and asserted in
// `test/us4-write-verbs.spec.ts`, because an assertion about an ABSENCE is
// exactly the kind that rots silently:
//
//   • nothing returns a token or a credential — the panel authenticates to the
//     daemon by filesystem permission, not by holding a secret;
//   • nothing executes a command, spawns a process, or writes to a harness's
//     configuration — those are daemon-internal, JOURNALED operations
//     (`data-model.md` §11), not panel-callable. Read that as it is written: the
//     prohibition is on a verb that lets the PANEL name a file and a value.
//     `attach` below does cause a journaled configuration write, and it is not
//     an exception to this rule — the panel names a harness id, the daemon
//     derives both the target and the exact entry, and the change is reversible
//     from the journal. A `writeConfig`/`installHook` verb taking a path and a
//     payload remains forbidden and absent;
//   • nothing bypasses the guardrail PDP or answers a
//     `session/request_permission` on the agent's behalf without a human in
//     front of it.
import {
  ClaimLineSchema,
  HumanVoteSchema,
  OpenProposalSchema,
  ReleaseLineSchema,
  WithdrawProposalSchema,
} from '@landfall/contracts';
import { EdgeRedactionViolation, serializeCapture } from '@landfall/edge-redaction';

import { SpoolFullError, type Spool } from '../spool/spool';
import type { SpoolPayloadKind } from '../spool/entry';
import type { RoomSnapshot } from './read-verbs';
import { INSTALLABLE_COMPONENTS, type InstallableComponent, type WriteAck, type WriteVerb } from './protocol';
import type { VerbHandler } from './server';

/**
 * The shape of a `libs/contracts` zod schema, structurally.
 *
 * ⚠️ TYPED STRUCTURALLY RATHER THAN AS `ZodType`, ON PURPOSE. `apps/edge` does
 * not depend on `zod` and should not start: it ships inside a notarized,
 * MDM-deployed bundle, and every dependency added there is one more thing to
 * carry onto a responder's laptop. The SCHEMAS themselves come from
 * `@landfall/contracts` — the same objects the server validates with — so this
 * is only about how they are named here, not about validating against a second
 * definition.
 */
interface Validating {
  safeParse(value: unknown): { success: true; data: unknown } | { success: false };
}

/** What a real harness attach did. Deliberately NOT a `WriteAck`: this layer
 * decides how an outcome is reported to the panel, and a dependency that
 * returned the ack itself would be deciding it from outside. */
export interface HarnessAttachResult {
  outcome: 'attached' | 'already-attached' | 'failed';
  /** A short, non-sensitive reason on `failed`, and the settings file's path on
   * success — the one detail an investigator actually wants ("what did you
   * change?"). */
  detail?: string;
}

export interface HarnessDetachResult {
  outcome: 'detached' | 'not-installed' | 'failed';
  detail?: string;
}

/** What attaching through a third-party HOST did (feature 20260905-104436,
 * T037). The paste values and the next step are what the panel shows the moment
 * the write is accepted; the owner's approval arrives later, through `hosts`. */
export interface HostAttachResult {
  outcome: 'pending' | 'verified' | 'failed';
  /** buzz-one-action §2: the sentence and the snapshot, while pending. */
  instruction?: string;
  snapshotPath?: string;
  nextStep?: string;
  detail?: string;
}

export interface HostDetachResult {
  outcome: 'detached' | 'not-attached' | 'failed';
  ownerStep?: string;
  detail?: string;
}

export interface WriteVerbDeps {
  spool: Spool;
  room: () => RoomSnapshot | undefined;
  /** Wake the outbound drain. Fire-and-forget: a vote must be ACCEPTED the
   * moment it is durable, not when the network happens to be up. */
  drain: () => void;
  /**
   * FR-033's Default-tier attach: register Edge's capture hook in this
   * workspace's harness configuration.
   *
   * ⚠️ OPTIONAL, AND ITS ABSENCE IS AN HONEST REFUSAL RATHER THAN A NO-OP. The
   * daemon supplies it; a caller constructing these verbs without one (an
   * isolated test, a future context with no filesystem) gets a
   * `rejected-locally` naming that, not a verb that silently claims to have
   * attached. See `attach` below.
   */
  attachHarness?: (harnessId: string) => HarnessAttachResult;
  detachHarness?: (harnessId: string) => HarnessDetachResult;
  /**
   * Attach through a third-party HOST that spawns Edge (Buzz Desktop; feature
   * 20260905-104436). Optional for the same reason `attachHarness` is: absence
   * is an honest refusal, never a silent claim.
   */
  attachHost?: (hostId: string, input: { channelId?: string }) => Promise<HostAttachResult>;
  detachHost?: (hostId: string) => HostDetachResult;
  /**
   * Self-install §3's one-click CLI install (specs/20260914-090029-edge-
   * desktop-parity, T085/T087). Starts the install and returns once it is
   * ACCEPTED, never once it is done — progress is read through `components`.
   * Optional for the same reason the others are: absence is an honest
   * refusal, never a silent claim.
   */
  installComponent?: (id: InstallableComponent, harnessId: string | undefined) => { ok: true } | { ok: false; reason: string };
}

/** A local refusal, with the short non-sensitive reason the panel shows. Never
 * a server verdict, and never the params — a params echo on a write verb would
 * put a vote's reason text into an error path. */
function rejected(idempotencyKey: string, reason: string): WriteAck {
  return { outcome: 'rejected-locally', idempotencyKey, reason };
}

/**
 * Acceptance, plus what rule 4 removed from what the investigator typed.
 *
 * ⚠️ `redactionCount` IS OMITTED WHEN IT IS ZERO, and that is not micro-
 * optimization. Rule 3's shape is `{ outcome, idempotencyKey }`; a counter that
 * was always present would read as a field of the ack, and the common case —
 * nothing was removed — has nothing to tell the responder. When it IS present,
 * it is the "tell the responder" half of FR-009 (`redact.ts`'s second earned
 * behaviour: *redaction never silently rewrites what somebody wrote*), so the
 * panel can say "2 values were removed from your reason" rather than leaving the
 * investigator to notice `[redacted]` in the room and wonder who did it.
 */
function accepted(idempotencyKey: string, redactionCount = 0): WriteAck {
  return {
    outcome: 'accepted',
    idempotencyKey,
    ...(redactionCount > 0 ? { redactionCount } : {}),
  };
}

/** The client-generated key, read before validation so even a rejection can be
 * correlated with the panel's own optimistic state. */
function keyOf(params: Record<string, unknown>): string {
  return typeof params.idempotencyKey === 'string' ? params.idempotencyKey : '';
}

/**
 * Enqueue one write.
 *
 * ⚠️ `target` — the `proposalId` or `claimId` — IS SEPARATED FROM THE BODY, not
 * left in it. It is transport addressing, and a `.strict()` server schema would
 * reject the whole write if it arrived as a payload field. Same separation
 * `EdgeController.contribute` already makes for `idempotencyKey`, and for the
 * same reason.
 *
 * ⚠️ AND IT REDACTS BEFORE IT SPOOLS — rule 4. The order is the guarantee: the
 * redacted body is what `Spool.accept` fsyncs, so the raw text is never on this
 * laptop's disk at all, which is what `redact.ts`'s header means by *"redacting
 * on the way out would mean the raw credential was durably stored in the
 * meantime, in a file that outlives the process."*
 */
function enqueue(
  deps: WriteVerbDeps,
  kind: SpoolPayloadKind,
  schema: Validating,
  params: Record<string, unknown>,
  target?: string,
): WriteAck {
  const idempotencyKey = keyOf(params);
  const room = deps.room();
  if (!room) {
    return rejected(idempotencyKey, 'not attached to an incident yet — join a war room first');
  }

  // Validated against the SCHEMA THE SERVER USES, so the panel builds exactly
  // the body that will be published and a malformed write is refused here
  // rather than sitting in the queue failing forever.
  //
  // ⚠️ THE RAW BODY IS VALIDATED FIRST, ON PURPOSE. Rule 1 is enforced by
  // `.strict()` rejecting a panel-supplied `humanActorId`, and redaction runs
  // over whatever it is handed — so redacting before this check would leave a
  // refused identity claim to be reported as a redaction problem instead of as
  // the identity problem it is.
  const parsed = schema.safeParse(stripTarget(params));
  if (!parsed.success) {
    return rejected(idempotencyKey, 'this write does not match the shape the control plane accepts');
  }
  if (!idempotencyKey) {
    return rejected('', 'every write needs a client-generated idempotencyKey');
  }

  // ── RULE 4, at the one place every write passes through ────────────────────
  //
  // The SAME chokepoint the capture path uses: redact → serialize → assert →
  // throw, over the WHOLE body rather than a list of field names, because
  // `redactDeep`'s own header states the reason — walking the structure means a
  // field added to one of these DTOs later is redacted by default rather than by
  // somebody remembering to add it to a list.
  let body: Record<string, unknown>;
  let redactionCount: number;
  try {
    const result = serializeCapture(parsed.data);
    body = result.redaction.value as Record<string, unknown>;
    redactionCount = result.redaction.redactionCount;
  } catch (error) {
    if (error instanceof EdgeRedactionViolation) {
      // FAIL CLOSED, and the reason names the CLASS and nothing else — never a
      // sample, never an offset, never a length, since an offset plus a length
      // is most of a secret (`EdgeRedactionViolation`'s own rule).
      return rejected(
        idempotencyKey,
        `this write still carries a ${error.kind} after redaction — take it out of the text and try again`,
      );
    }
    throw error;
  }

  // ⚠️ THE REDACTED BODY IS RE-VALIDATED, AND A FAILURE HERE IS ITS OWN REFUSAL.
  // Redaction can in principle rewrite one of the shape-constrained fields — a
  // `lineKey` or an `idempotencyKey` that happens to match a detector — and
  // `[redacted]` satisfies neither pattern. The capture path hit the same thing
  // and dropped the offending ENTITY HINT (`pipeline.ts`), which works because a
  // hint is an index; these fields are the addressing, so there is nothing to
  // drop. Refusing locally with a reason beats queueing a write that would 400
  // at the server until the retention window dropped it.
  if (!schema.safeParse(body).success) {
    return rejected(
      idempotencyKey,
      'redaction rewrote a field this write has to keep exactly — put the credential in the text, not in an identifier',
    );
  }

  try {
    const entry = deps.spool.accept({
      incidentId: room.incidentId,
      kind,
      body,
      idempotencyKey,
      ...(target ? { target } : {}),
    });
    // Durable BEFORE this returns (`Spool.accept` fsyncs), and only then do we
    // wake the drain — the ordering is what makes rule 2 a guarantee rather
    // than a hope.
    deps.drain();
    return accepted(entry.idempotencyKey, redactionCount);
  } catch (error) {
    if (error instanceof SpoolFullError) {
      // ⚠️ REFUSED, NEVER DROPPED, AND THE INVESTIGATOR IS TOLD. Silently
      // discarding a responder's vote is the quiet failure FR-012 exists to
      // prevent, and it is worse here than for a capture: a vote nobody knows
      // was lost is a decision taken by a majority that did not exist.
      return rejected(idempotencyKey, error.message);
    }
    throw error;
  }
}

/**
 * Everything except the addressing fields the schemas do not accept.
 *
 * ⚠️ AN ALLOW-DENY LIST OF TWO NAMES, NOT A CATCH-ALL FILTER. Only `proposalId`
 * and `claimId` are stripped, and every OTHER unexpected field is deliberately
 * left in so the `.strict()` schema rejects the write. A generic "drop what the
 * schema does not know" would quietly swallow a `humanActorId` a panel sent —
 * which is the one thing rule 1 says must be refused rather than stripped.
 */
const ADDRESSING_FIELDS = ['proposalId', 'claimId'] as const;

function stripTarget(params: Record<string, unknown>): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...params };
  for (const field of ADDRESSING_FIELDS) delete rest[field];
  return rest;
}

function targetOf(params: Record<string, unknown>, field: 'proposalId' | 'claimId'): string {
  return typeof params[field] === 'string' ? (params[field] as string) : '';
}

/** The host branch of `attach` (feature 20260905-104436, T037). */
async function attachThroughHost(
  deps: WriteVerbDeps,
  idempotencyKey: string,
  harnessId: string,
  host: string,
  params: Record<string, unknown>,
): Promise<WriteAck> {
  if (harnessId !== 'claude-code') {
    return rejected(idempotencyKey, `a host attach fronts claude-code only, not "${harnessId || 'an unnamed harness'}"`);
  }
  const tier = typeof params.tier === 'string' ? params.tier : 'full';
  if (tier !== 'full') {
    return rejected(idempotencyKey, `a session through ${host} runs at the full tier only, not "${tier}"`);
  }
  // No channel is required (buzz-one-action §1): the owner picks it in Buzz
  // at import time. One is carried through only if the panel had one.
  const channelId = typeof params.channelId === 'string' ? params.channelId.trim() : '';
  if (!deps.attachHost) return rejected(idempotencyKey, 'this daemon cannot attach through a third-party host');

  const result = await deps.attachHost(host, channelId ? { channelId } : {});
  if (result.outcome === 'failed') {
    return rejected(idempotencyKey, result.detail ?? `${host} could not be attached`);
  }
  return {
    ...accepted(idempotencyKey),
    hostAttach: {
      hostId: host,
      state: result.outcome,
      ...(result.instruction ? { instruction: result.instruction } : {}),
      ...(result.snapshotPath ? { snapshotPath: result.snapshotPath } : {}),
      ...(result.nextStep ? { nextStep: result.nextStep } : {}),
      ...(result.detail ? { detail: result.detail } : {}),
    },
  };
}

export function createWriteVerbs(deps: WriteVerbDeps): Record<WriteVerb, VerbHandler> {
  return {
    /** Cast a human vote on a proposal. The panel names no voter — the daemon's
     * edge-session subject is the voter, server-side. */
    vote: (params): WriteAck => {
      const proposalId = targetOf(params, 'proposalId');
      if (!proposalId) return rejected(keyOf(params), 'a vote needs the proposal it is on');
      return enqueue(deps, 'vote', HumanVoteSchema, params, proposalId);
    },

    proposeOpen: (params): WriteAck => enqueue(deps, 'proposal-open', OpenProposalSchema, params),

    proposeWithdraw: (params): WriteAck => {
      const proposalId = targetOf(params, 'proposalId');
      if (!proposalId) return rejected(keyOf(params), 'a withdrawal needs the proposal it is on');
      return enqueue(deps, 'proposal-withdraw', WithdrawProposalSchema, params, proposalId);
    },

    lineClaim: (params): WriteAck => enqueue(deps, 'line-claim', ClaimLineSchema, params),

    lineRelease: (params): WriteAck => {
      const claimId = targetOf(params, 'claimId');
      if (!claimId) return rejected(keyOf(params), 'a release needs the claim it is on');
      return enqueue(deps, 'line-release', ReleaseLineSchema, params, claimId);
    },

    /**
     * ⚠️ WIRED AND HONESTLY REFUSING, RATHER THAN ABSENT OR FAKED.
     *
     * FR-039's explicit-confirmation hand-off is US6 (Phase 8) and has NO server
     * route yet — `EdgeController` exposes claim, release, rule-out and list,
     * and nothing else. Two alternatives were available and both are worse:
     *
     *   • OMIT the verb, and the panel gets `-32601 unknown method`, which it
     *     cannot tell from "this daemon is broken" (`read-verbs.ts` records this
     *     exact reasoning for `harnesses`, and the precedent is followed here);
     *   • ENQUEUE it anyway, and a hand-off the investigator believes they made
     *     sits in the spool 404-ing until the retention window drops it — a
     *     write reported as accepted that can never land, which is precisely
     *     what rule 2's durability promise is supposed to rule out.
     *
     * So it refuses locally, with the reason, and becomes real when Phase 8
     * builds the route it targets.
     */
    lineTransferConfirm: (params): WriteAck =>
      rejected(
        keyOf(params),
        'handing a line to someone else is not available yet — release it and ask them to claim it',
      ),

    /**
     * ⚠️ NOW REAL FOR CLAUDE CODE, AND STILL REFUSING BY NAME FOR EVERYTHING
     * ELSE. This verb used to be an honest stub; `harness/install-hooks.ts` is
     * what makes it a real Default-tier attach — it registers Edge's capture
     * hook in this workspace's `.claude/settings.json`, journaled and reversible
     * (FR-008/FR-033/FR-044). Until it existed, the whole capture pipeline had
     * no way to receive a single real event from a running harness.
     *
     * ⚠️ IT IS THE ONE WRITE VERB THAT DOES NOT ENQUEUE, and that was already
     * true of the stub. Rule 2 above is about writes that BECOME PART OF THE
     * INCIDENT RECORD — a vote, a claim — and this changes nothing on any
     * timeline; it changes a file on this laptop. Spooling it would promise
     * crash-safe delivery of something that has no destination. Rules 1 and 3
     * still hold unchanged: the panel names no identity, and the answer is
     * acceptance, never a verdict.
     *
     * ⚠️ AND IT IS NOT `installHook`. `protocol.ts`'s `FORBIDDEN_VERBS` forbids
     * a PANEL-CALLABLE verb that writes to a harness's configuration, because
     * such a verb would let the panel name an arbitrary file and an arbitrary
     * value. `attach` names neither: the target file and the exact entry are
     * both derived by the daemon, and the write is journaled — which is
     * precisely what that list's own comment means by *"daemon-internal,
     * JOURNALED operations (`data-model.md` §11), not panel-callable"*.
     *
     * ⚠️ EVERY OTHER HOST IS REFUSED EXPLICITLY, NEVER SILENTLY ACCEPTED. Codex's
     * hook subsystem is feature-flagged off (`capture/hooks/codex.ts`'s
     * `readCodexHooksFlag`) and Cursor's registration has never been
     * round-tripped by this code. An `accepted` for either would put the panel
     * on a tier the daemon cannot execute, which is the invisible failure the
     * delivery surface's downgrade records exist to prevent.
     */
    /**
     * `installComponent` — `protocol.ts`'s recorded widening. The panel names
     * a component from a closed enum and, optionally, a harness id; the
     * daemon derives the URL, the version, the checksum source, the
     * destination and the installer's argv. Not spooled: local, not outbound.
     */
    installComponent: (params): WriteAck => {
      const idempotencyKey = keyOf(params);
      if (!idempotencyKey) return rejected('', 'every write needs a client-generated idempotencyKey');
      const id = typeof params.id === 'string' ? params.id : '';
      if (!(INSTALLABLE_COMPONENTS as readonly string[]).includes(id)) {
        return rejected(idempotencyKey, 'Landfall Edge cannot install that');
      }
      const harnessId = typeof params.harnessId === 'string' ? params.harnessId : undefined;
      if (!deps.installComponent) return rejected(idempotencyKey, 'this daemon cannot install components');
      const started = deps.installComponent(id as InstallableComponent, harnessId);
      return started.ok ? accepted(idempotencyKey) : rejected(idempotencyKey, started.reason);
    },

    attach: (params): WriteAck | Promise<WriteAck> => {
      const idempotencyKey = keyOf(params);
      if (!idempotencyKey) return rejected('', 'every write needs a client-generated idempotencyKey');

      const harnessId = typeof params.harnessId === 'string' ? params.harnessId : '';

      // ── A HOST ATTACH (feature 20260905-104436, T037) ─────────────────────
      // Buzz Desktop spawns `landfall-edge acp`; the harness it fronts is still
      // claude-code, at the FULL tier, and Edge writes nothing anywhere: Buzz's
      // own owner-reviewed form is the registration, and verification is a
      // read. So this branch is not `installHook` either — the panel names a
      // host id and a channel, and the daemon derives everything else. It is
      // the ONE asynchronous branch (it spawns the host's CLI); the harness
      // path below stays synchronous, as its own tests require.
      const host = typeof params.host === 'string' ? params.host : '';
      if (host) return attachThroughHost(deps, idempotencyKey, harnessId, host, params);

      if (harnessId !== 'claude-code') {
        return rejected(
          idempotencyKey,
          `attaching to "${harnessId || 'an unnamed harness'}" is not available yet — only claude-code can be attached`,
        );
      }

      // The tier is checked rather than accepted, for the same reason the host
      // is. What this installs is the DEFAULT tier's capture hook; `full` needs
      // the editor-spawned ACP process and `minimum` needs an MCP registration,
      // and neither is what this write does.
      const tier = typeof params.tier === 'string' ? params.tier : '';
      if (tier && tier !== 'default') {
        return rejected(
          idempotencyKey,
          `attaching at the "${tier}" tier is not available yet — Landfall Edge can attach claude-code at the default tier`,
        );
      }

      if (!deps.attachHarness) {
        return rejected(idempotencyKey, 'this daemon cannot write harness configuration');
      }

      const result = deps.attachHarness(harnessId);
      if (result.outcome === 'failed') {
        return rejected(idempotencyKey, result.detail ?? 'the harness configuration could not be written');
      }
      return accepted(idempotencyKey);
    },

    /**
     * The reverse, and it reuses the UNINSTALLER's reversal rather than deleting
     * anything itself — see `harness/install-hooks.ts`'s
     * `uninstallClaudeCodeHooks`. That is what keeps "our entry" meaning one
     * thing: byte-equality with a journaled value, with a hand-edited entry left
     * in place and reported instead of removed.
     *
     * `not-installed` is ACCEPTED, not rejected. Detaching something that is
     * already detached is the state the caller asked for, and reporting it as a
     * failure would make a panel show an error for a room it is correctly out of.
     */
    detach: (params): WriteAck => {
      const idempotencyKey = keyOf(params);
      if (!idempotencyKey) return rejected('', 'every write needs a client-generated idempotencyKey');

      const harnessId = typeof params.harnessId === 'string' ? params.harnessId : '';

      // A HOST detach (feature 20260905-104436, T037): the record goes; the
      // OWNER stops the agent, because Edge neither supervises that process nor
      // holds its key. `not-attached` is accepted, as `not-installed` is above.
      const host = typeof params.host === 'string' ? params.host : '';
      if (host) {
        if (!deps.detachHost) return rejected(idempotencyKey, 'this daemon cannot detach from a third-party host');
        const result = deps.detachHost(host);
        if (result.outcome === 'failed') return rejected(idempotencyKey, result.detail ?? `${host} could not be detached`);
        return {
          ...accepted(idempotencyKey),
          hostAttach: {
            hostId: host,
            state: 'detached',
            ...(result.ownerStep ? { ownerStep: result.ownerStep } : {}),
            ...(result.detail ? { detail: result.detail } : {}),
          },
        };
      }

      if (harnessId !== 'claude-code') {
        return rejected(
          idempotencyKey,
          `detaching from "${harnessId || 'an unnamed harness'}" is not available yet — only claude-code can be attached`,
        );
      }
      if (!deps.detachHarness) {
        return rejected(idempotencyKey, 'this daemon cannot write harness configuration');
      }

      const result = deps.detachHarness(harnessId);
      if (result.outcome === 'failed') {
        return rejected(idempotencyKey, result.detail ?? 'the harness configuration could not be written');
      }
      return accepted(idempotencyKey);
    },
  };
}
