// publisher.ts — draining the outbound spool to the control plane (Landfall Edge
// T070; FR-010, SC-011).
//
// ⚠️ EXACTLY-ONCE HERE IS AT-LEAST-ONCE DELIVERY PLUS SERVER-SIDE DEDUPE, and
// saying so precisely matters because the two halves live in different repos'
// worth of code. This side guarantees: the claim is taken BEFORE the POST, a
// failed POST returns the entry to `queued` rather than losing it, and the
// CLIENT-SUPPLIED `idempotencyKey` is the same on every retry of the same entry.
// The server side guarantees the rest — `ContextAppendIdempotency`
// (`schema.prisma:971`, `@@unique([incidentId, idempotencyKey])`) plus the
// advisory-lock replay-returns-original path in
// `postgres-context-driver.ts:235-300`, finally wired to a client key by T035.
// Neither half is sufficient alone, which is why quickstart §4 insists the check
// runs against an endpoint that RECORDS keys: against one that ignores them, a
// duplicate is assumed absent rather than detected.
//
// ⚠️ AN ENTRY FOUND IN `publishing` AFTER A RESTART IS "OUTCOME UNKNOWN", NEVER
// "NOT SENT". `Spool.recover()` returns them and this class REPUBLISHES them
// under their original key — which is safe precisely because the key is the
// client's and the server dedupes on it. Resetting them to `queued` without the
// key would be the duplicate the whole state machine exists to avoid.
//
// ⚠️ NOTHING HERE RUNS ON THE INVESTIGATOR'S PATH. The drain is entirely
// background: it is woken by a reconnect and by new work, and a control plane
// that is down simply means the queue grows until FR-014's window or the spool's
// bound closes over it — both of which report what they dropped (T072, T062).
import type { ControlPlaneClient } from '../control-plane/client';
import { ControlPlaneHttpError } from '../control-plane/client';
import type { SpoolEntry } from './entry';
import type { Spool } from './spool';

export interface SpoolPublisherOptions {
  spool: Spool;
  client: ControlPlaneClient;
  slug: string;
  incidentId: string;
  /**
   * The server-issued agent instance id for this daemon's session.
   *
   * A function, and NOT frozen into the spooled body, deliberately: the id is
   * issued at join and a re-join after a session expiry issues a new one. An
   * entry queued yesterday must publish under the identity the daemon holds
   * TODAY, or it is attributed to an instance the server no longer knows.
   */
  agentInstanceId: () => string;
  log?: (message: string, error?: unknown) => void;
  /** Cap on entries drained per pass, so a 20,000-entry backlog after a long
   * partition does not monopolize the daemon in one burst. */
  batchSize?: number;
}

export interface DrainResult {
  published: number;
  failed: number;
  /** True when the drain stopped because the control plane is unreachable, as
   * opposed to having emptied the queue. The caller uses it to avoid hammering
   * a down endpoint. */
  offline: boolean;
}

export const DEFAULT_DRAIN_BATCH = 50;

export class SpoolPublisher {
  /**
   * The in-flight pass, if any.
   *
   * ⚠️ A PROMISE, NOT A BOOLEAN, AND THE DIFFERENCE IS A REAL BUG RATHER THAN A
   * refinement. An earlier draft held a `running` flag and had a concurrent
   * caller return `{ published: 0 }` immediately — which reads as "there was
   * nothing to publish" when it actually means "somebody else is publishing".
   * The daemon has three callers that can overlap by design (a capture landing,
   * a reconnect, and an explicit drain at attach), so this happens constantly,
   * and T060 caught it exactly the way it would surface in production: an
   * awaited drain returned before anything had been sent. Sharing the promise
   * makes every caller wait for the pass that is actually doing the work.
   */
  private inFlight?: Promise<DrainResult>;
  private readonly batchSize: number;

  constructor(private readonly options: SpoolPublisherOptions) {
    this.batchSize = options.batchSize ?? DEFAULT_DRAIN_BATCH;
  }

  /**
   * Reconcile entries left mid-publish by a previous process.
   *
   * Called once at attach. Republishing under the original idempotency key is
   * the correct move for all three possible truths (it never landed / it landed
   * and we never heard / it landed twice is impossible), which is exactly what
   * a client-supplied key buys.
   */
  recover(): SpoolEntry[] {
    const unknown = this.options.spool.recover(this.options.incidentId);
    for (const entry of unknown) {
      // Back to `queued` so the normal drain picks it up. Safe ONLY because the
      // key travels with the entry; see this file's header.
      this.options.spool.fail(this.options.incidentId, entry.id, {
        message: 'outcome unknown after restart; republishing under the original idempotency key',
      });
    }
    if (unknown.length > 0) {
      this.options.log?.(
        `spool: ${unknown.length} entries had an unknown outcome after a restart; republishing under their original keys`,
      );
    }
    return unknown;
  }

  /**
   * Publish what is queued, oldest first.
   *
   * Re-entrant-safe: a second call while a pass is in flight JOINS it rather
   * than starting a second one (the claim and the POST are not atomic with
   * respect to each other, so two passes would double-claim) and rather than
   * returning early (see {@link inFlight}).
   */
  drain(): Promise<DrainResult> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.runDrain().finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  }

  /**
   * Send ONE entry to the endpoint its kind names (Landfall Edge T112).
   *
   * ⚠️ A CLOSED SWITCH OVER `SpoolPayloadKind`, NOT A PATH STORED ON THE ENTRY.
   * The entry on disk was written by an earlier process and possibly an earlier
   * VERSION of this app, so a stored URL is a URL this build never agreed to.
   * A kind it does not recognize therefore throws — loudly, into the ordinary
   * failure path, where the entry stays queued and a human can be told — rather
   * than being silently skipped or POSTed somewhere plausible.
   *
   * ⚠️ AND `agentInstanceId` IS ATTACHED ONLY TO CONTRIBUTIONS. A contribution is
   * something an agent produced and is attributed to it; a vote, a proposal and
   * a line claim are the HUMAN's, resolved server-side from the session subject.
   * Attaching the instance id to a vote would ask the server to resolve it as an
   * agent, and `assertHumanDecision` would correctly refuse the human's own
   * vote — which is the shape of the bug this split exists to make impossible.
   */
  private async publish(entry: SpoolEntry): Promise<void> {
    const { client, slug, incidentId } = this.options;
    const body = { ...entry.body, idempotencyKey: entry.idempotencyKey };

    switch (entry.kind) {
      case 'capture':
      case 'finding':
      case 'note':
      case 'action':
        await client.contribute(slug, incidentId, {
          ...body,
          agentInstanceId: this.options.agentInstanceId(),
        });
        return;
      case 'proposal-open':
        await client.openProposal(slug, incidentId, body);
        return;
      case 'proposal-withdraw':
        await client.withdrawProposal(slug, incidentId, requireTarget(entry), body);
        return;
      case 'vote':
        await client.voteOnProposal(slug, incidentId, requireTarget(entry), body);
        return;
      case 'line-claim':
        await client.claimLine(slug, incidentId, body);
        return;
      case 'line-release':
        await client.releaseLine(slug, incidentId, requireTarget(entry), body);
        return;
      case 'action-decision':
        // ⚠️ `agentInstanceId` IS ATTACHED HERE, UNLIKE THE VOTE AND CLAIM
        // KINDS ABOVE. A guardrail decision is about an AGENT's tool call —
        // the route checks a live grant on the exact `(tenant, incident,
        // human, agentInstance)` tuple before recording anything, and an
        // entry that omitted the instance id would be refused as
        // `out-of-scope` rather than attributed to the human. It is read at
        // PUBLISH time (see this option's own comment) so an entry queued
        // before a re-join publishes under the identity the server knows now.
        await client.recordActionDecision(slug, incidentId, {
          ...body,
          agentInstanceId: this.options.agentInstanceId(),
        });
        return;
      default: {
        // Exhaustiveness, enforced by the compiler. Adding a kind without
        // adding its endpoint is a build error rather than an entry that
        // silently never publishes.
        const unreachable: never = entry.kind;
        throw new Error(`spool: no endpoint for entry kind ${String(unreachable)}`);
      }
    }
  }

  private async runDrain(): Promise<DrainResult> {
    const result: DrainResult = { published: 0, failed: 0, offline: false };
    try {
      for (let i = 0; i < this.batchSize; i += 1) {
        const entry = this.options.spool.next(this.options.incidentId);
        if (!entry) break;

        // THE CLAIM, BEFORE THE NETWORK CALL.
        this.options.spool.claim(this.options.incidentId, entry.id);

        try {
          await this.publish(entry);
          this.options.spool.ack(this.options.incidentId, entry.id);
          result.published += 1;
        } catch (error) {
          result.failed += 1;
          this.options.spool.fail(this.options.incidentId, entry.id, error);
          if (isPermanent(error)) {
            // A 4xx that retrying cannot fix — a malformed body, a revoked
            // session. Abandoning is a decision the participant must be told
            // about (FR-012), so it is logged and left `queued`: the retention
            // purge (T072) is what eventually removes it, and it reports what it
            // removed. Silently abandoning here would be the quiet failure.
            this.options.log?.(
              `spool: entry ${entry.id} was rejected permanently (${describeStatus(error)}); it stays queued until the retention window closes`,
            );
            break;
          }
          // Transient. Stop the pass rather than marching the whole backlog
          // into `attempts += 1` against a control plane that is down.
          result.offline = true;
          break;
        }
      }
      // Compaction is cheap and keeps the file proportional to OUTSTANDING work
      // rather than to lifetime volume — which is what makes the byte bound in
      // `spool.ts` a bound on a backlog rather than on an incident's history.
      if (result.published > 0) this.options.spool.compact(this.options.incidentId);
    } catch (error) {
      // A drain must never take the daemon down (FR-040). A failure here is a
      // failure to publish, which the spool already models: the entries stay
      // queued and the next pass retries them.
      this.options.log?.('spool: drain pass failed', error);
      result.offline = true;
    }
    return result;
  }
}

/** The path segment a targeted write needs. Missing means the entry was written
 * wrong, which is a permanent condition — so it throws rather than guessing a
 * path, and the entry stays queued where the retention purge will report it. */
function requireTarget(entry: SpoolEntry): string {
  if (!entry.target) throw new Error(`spool: entry ${entry.id} of kind ${entry.kind} has no target`);
  return entry.target;
}

function isPermanent(error: unknown): boolean {
  return (
    error instanceof ControlPlaneHttpError && error.status >= 400 && error.status < 500 &&
    // 408/429 are 4xx that retrying DOES fix.
    error.status !== 408 &&
    error.status !== 429
  );
}

function describeStatus(error: unknown): string {
  return error instanceof ControlPlaneHttpError ? `HTTP ${error.status}` : 'unknown error';
}
