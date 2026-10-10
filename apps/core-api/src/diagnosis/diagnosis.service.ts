// diagnosis.service.ts — runs the Diagnosis Agent (feature 004) inside core-api
// and streams its steps onto the incident timeline (feature 001). The agent is
// the ESM Strands lib, loaded via a native dynamic import; its tool ports are
// bound here to the trusted incident context. The model comes from the
// MODEL_PROVIDER port (pluggable-core): local Ollama/Qwen by default in dev.
import { ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
// specs/20261010-cost-guardrails: the guard every model call site asks before it spends.
import type { Refusal } from '@landfall/ai-guardrails';
import { AiGuardrailsService, type Reservation } from '../ai-guardrails/ai-guardrails.service';
import { isAgentBudgetStopped } from '../ai-guardrails/agent-budget-stopped';
import { withSpan, markActiveSpanError, setActiveSpanAttribute } from '@landfall/observability';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import type { IncidentLink, TimelineEvent as TimelineEventDto } from '@landfall/contracts';
import { lastRunStartedSeq, latestSteer, projectAttachments, type FrameActorRef, type FrameAttachment, type FrameEvent } from '@landfall/context-frame';
import { IncidentsService } from '../incidents/incidents.service';
// specs/20260921-101054-war-room-chat-context (FR-024, research.md R8): the
// PURE repo-mapping row reader the room roster already uses — imported as a
// function, not the service, so the same "confirmed preferred" reading holds.
import { repoRows } from '../incidents/room-context.service';
// Same feature (FR-025, research.md R9): the versioned instructions document
// replaces the bare `agentInstructions` column read this file used to make.
import { InstructionsService } from '../instructions/instructions.service';
// Same feature (FR-026, research.md R10): the alert-linked runbooks.
import { RunbookReaderService } from './runbook-reader.service';
import { SignalsService } from '../signals/signals.service';
import type { AgentWidgetSpec, RunScopeForWidgets } from '../dashboards/widget-request';
import { WidgetBuildService, type WidgetBuildOutcome } from '../dashboards/widget-build.service';
import { catalogForAgents } from '@landfall/widget-catalog';
// 20260822-beacon-core-loop-hardening (Story 2): the real outcome buildAndRenderWidget
// returns, threaded back through the widget: port so add_widget/check_widget_status
// can report the truth instead of an unconditional "created" (research.md R2/S4).
// The type now lives with the shared build service (feature 20260904-130050).
export type { WidgetBuildOutcome };
import { buildLiveDataPorts, buildLiveScope, capabilitySources } from './live-data';
import type { AgentContext, AgentPorts } from './agent-ports';
import { loadDiagnosisEngine, type RunScope } from './esm-loader';
import { STATUS_WIDGET_ID, STATUS_WIDGET_TITLE, STATUS_WIDGET_TYPE, statusWidgetLines, statusWidgetSourceSeqs, type InvestigationStatus } from './status-widget';
import { planRemediationRefresh } from './remediation-widget';
import { latestBeaconSuggestion } from './beacon-suggestions';
import { hypothesisClaimEvent } from './hypothesis-claim';
import { projectClaims, type VettingEvent } from '@landfall/vetting';
import { agentVisible, shadowExclusions, type SeqRow, type ViewerRef } from '../vetting/context-filter';
import { sanitizeHypothesisEvidence } from './hypothesis-evidence';
import { deriveOpeningNarrative, deriveLiveResources, type OpeningNarrative } from './opening-context';
import { logShadowExclusions, type ShadowBoundary } from '../vetting/shadow-report';
import { AdmissionService } from '../vetting/admission.service';
import { OrgMemoryReadService } from '../org-memory/org-memory-read.service';
import { MEMORY_STORE, isSyntheticRoom, type MemoryStore } from '@landfall/org-memory';
import { isArchitectureEntryId } from '@landfall/architecture-map';
import { withDeadline } from './run-deadline';
import { buildCodeFindingWidgetEvents } from './code-finding-widget-events';
// pluggable-core T021: the model recorded on `agent.run.started` and the config
// handed to the ESM engine both come from the MODEL_PROVIDER port. The label is
// resolved on the CJS side (resolve-model-provider.ts, the single table of
// per-provider defaults) so it is known BEFORE the ESM engine is loaded and a run
// stays observable on the timeline even when the engine cannot load at all (see
// the comment at the `agent.run.started` call site). This used to be a table
// duplicated from model.mjs; the label format `${modelId} (${provider})` is
// unchanged, because "which model said this?" is a question the timeline (and
// the postmortem compiled from it) has to answer honestly.
import { MODEL_PROVIDER, type ModelProviderPort } from './model-provider.token';
import { withTimeout } from '../common/with-timeout';

const AGENT_ACTOR = 'diagnosis-agent';


/** The minimal shape isRunActive needs from a timeline row. */
interface RunLifecycleRow {
  seq?: number;
  type?: string;
}

/**
 * True if this incident's most recent `agent.run.started` has no LATER
 * terminal event (`agent.run.concluded` / `agent.run.gaveup`) — i.e. a run
 * is genuinely still in progress.
 *
 * Pure and dependency-free on purpose (112-diagnosis-run-scope-fix, US3):
 * `startRun()` calls this INSIDE `withRunStartLock`'s advisory-lock
 * transaction, where it has to be trivially fast and side-effect-free — the
 * lock is held for as long as this + the following append take. Extracted
 * so the DECISION is unit-testable with zero mocking, independent of the
 * LOCKING that makes checking it and acting on it atomic (that half can
 * only be proven by a real concurrent-request test against real Postgres —
 * see diagnosis-run-concurrency.integration-spec.ts).
 */
export function isRunActive(timeline: readonly RunLifecycleRow[]): boolean {
  const lastStarted = [...timeline].reverse().find((e) => e.type === 'agent.run.started');
  if (!lastStarted) return false;

  const TERMINAL_TYPES = new Set(['agent.run.concluded', 'agent.run.gaveup']);
  const hasTerminatedSince = timeline.some(
    (e) => TERMINAL_TYPES.has(e.type ?? '') && (e.seq ?? -1) > (lastStarted.seq ?? -1),
  );
  return !hasTerminatedSince;
}

/** The longest `agent.step` text the timeline keeps (data-model.md: `text` <= 200). */
export const AGENT_STEP_TEXT_MAX = 200;

/**
 * specs/20260921-101054-war-room-chat-context (research.md R5): the `agent.step`
 * payload both narration ports (the full run's in this file, the directed chat
 * turn's in chat-reaction.service.ts) append when the engine narrates
 * `{ kind: 'step', text }`. `runSeq` is the seq of the run this step belongs to —
 * the `agent.run.started` row for a full investigation, the reaction's source
 * message for a chat turn — so the war room can fold steps into one live
 * progress row per run without guessing from ordering. Text is trimmed and
 * truncated, never rejected: a step is progress narration, not a claim.
 * Pure and exported so the mapping is unit-testable without the engine.
 */
export function agentStepPayload(text: unknown, runSeq: number): { text: string; runSeq: number } {
  const trimmed = String(text ?? '').trim();
  return { text: trimmed.length > AGENT_STEP_TEXT_MAX ? trimmed.slice(0, AGENT_STEP_TEXT_MAX) : trimmed, runSeq };
}

/** What a run starter may pass beyond the identity of the run (FR-027). */
export interface RunStartOptions {
  /** A person's suspicion line (`POST …/diagnose { focus }`), ≤ 500 chars. */
  focus?: string;
}

/** The focus recorded on `agent.run.started` (`AgentRunStartedAdditionsSchema`). */
export interface RunFocus {
  focus: string;
  focusedBy: FrameActorRef;
}

/** The longest focus the run records — the DTO's bound, re-applied here so a
 * non-HTTP caller (the queue) cannot exceed it. */
export const RUN_FOCUS_MAX = 500;

/**
 * specs/20260921-101054-war-room-chat-context (FR-027, research.md R14): which
 * focus this run starts under. A body focus from the starter wins and is
 * attributed to that actor; otherwise the newest `steer.recorded` appended
 * AFTER the last run started (a steer an earlier run already consumed is never
 * re-applied — `latestSteer`'s own contract); otherwise none. Pure, so the
 * decision is unit-testable without the lock or the engine.
 */
export function resolveRunFocus(
  timeline: readonly RunLifecycleRow[],
  actor: string,
  bodyFocus: string | undefined,
  displayName?: string,
): RunFocus | undefined {
  const trimmed = (bodyFocus ?? '').trim();
  if (trimmed) {
    return {
      focus: trimmed.length > RUN_FOCUS_MAX ? trimmed.slice(0, RUN_FOCUS_MAX) : trimmed,
      focusedBy: displayName ? { humanActorId: actor, displayName } : { humanActorId: actor },
    };
  }
  const events = timeline as unknown as readonly FrameEvent[];
  const steer = latestSteer(events, lastRunStartedSeq(events));
  return steer ? { focus: steer.focus, focusedBy: steer.by } : undefined;
}

/** The `incident.triggered` row's `links`, when the trigger carried any (FR-026). */
export function triggerLinks(timeline: readonly TimelineEventDto[]): IncidentLink[] {
  const triggered = timeline.find((e) => e.type === 'incident.triggered');
  const links = (triggered?.payload as { links?: unknown } | undefined)?.links;
  return Array.isArray(links) ? (links as IncidentLink[]) : [];
}

/** The lookups `scopeFromAttachments` needs; injected so the fold stays pure. */
export interface RunScopeLookups {
  /** The architecture element and its `depends_on` targets' titles; `null` when it no longer exists. */
  component: (elementId: string) => Promise<{ title: string; elementKey: string; dependencies: string[] } | null>;
  /** The GitHub connection's `repoMappings` rows for a service (`repoRows` shape). */
  reposForService: (service: string) => Promise<Array<{ owner: string; repo: string; service: string; status: 'confirmed' | 'pending-confirmation' }>>;
}

/**
 * specs/20260921-101054-war-room-chat-context (FR-024, research.md R8): fold
 * the room's live attachments into the `RunScope` the engine renders. The
 * first component that still resolves becomes THE component (its title is the
 * run's `entityHint`); a component whose element was deleted is skipped, so
 * scoping falls back exactly as the spec says a stale chip should. Repos are
 * the attached repositories plus the mapping rows for the component's service,
 * CONFIRMED rows preferred — pending ones are used only when no confirmed row
 * exists. Returns `undefined` when nothing is pinned, so the fixture/eval
 * prompt stays byte-identical. Every lookup failure degrades to "not pinned".
 */
export async function scopeFromAttachments(
  attachments: readonly FrameAttachment[],
  lookups: RunScopeLookups,
): Promise<{ scope: RunScope | undefined; componentIds: string[] }> {
  const scope: RunScope = {};
  const componentIds = attachments.filter((a) => a.kind === 'component' && a.ref['elementId']).map((a) => a.ref['elementId']!);
  for (const id of componentIds) {
    if (scope.component) break;
    const found = await lookups.component(id).catch(() => null);
    if (found) scope.component = found;
  }
  const window = attachments.find((a) => a.kind === 'window' && a.ref['since'] && a.ref['until']);
  if (window) scope.window = { since: window.ref['since']!, until: window.ref['until']! };

  const repos: NonNullable<RunScope['repos']> = [];
  const seen = new Set<string>();
  const addRepo = (r: { owner: string; repo: string; service?: string }) => {
    const key = `${r.owner}/${r.repo}`.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    repos.push(r);
  };
  for (const a of attachments) {
    if (a.kind === 'repo' && a.ref['owner'] && a.ref['repo']) addRepo({ owner: a.ref['owner'], repo: a.ref['repo'] });
  }
  if (scope.component) {
    const rows = await lookups.reposForService(scope.component.title).catch(() => []);
    const confirmed = rows.filter((r) => r.status === 'confirmed');
    for (const r of confirmed.length ? confirmed : rows) addRepo({ owner: r.owner, repo: r.repo, service: r.service });
  }
  if (repos.length) scope.repos = repos;

  const sources = attachments
    .filter((a) => a.kind === 'source' && a.ref['source'])
    .map((a) => (a.ref['connection'] ? `${a.ref['source']} (connection ${a.ref['connection']})` : a.ref['source']!));
  if (sources.length) scope.sources = sources;

  const withLabel = (id: string, label: string) => (label && label !== id ? `${label} [${id}]` : id);
  const artifacts = attachments.filter((a) => a.kind === 'artifact' && a.ref['artifactId']).map((a) => withLabel(a.ref['artifactId']!, a.label));
  if (artifacts.length) scope.artifacts = artifacts;
  const pastIncidents = attachments
    .filter((a) => a.kind === 'past_incident' && a.ref['incidentId'])
    .map((a) => withLabel(a.ref['incidentId']!, a.label));
  if (pastIncidents.length) scope.pastIncidents = pastIncidents;

  return { scope: Object.keys(scope).length ? scope : undefined, componentIds };
}

/** Room events the agent may read back via read_room_activity (022) — what other
 * investigators published. Presence plumbing/heartbeats are noise and excluded.
 * Exported (feature 20260818-202035, T006) so ChatReactionService's own
 * `room.updates` port stays byte-identical to this one rather than risking a
 * second, drifting copy of the same literal set. */
export const ROOM_ACTIVITY_TYPES = new Set([
  'edge.finding',
  'edge.hypothesis',
  'edge.query',
  'edge.action.proposed',
  'edge.widget',
  'chat.message',
]);

@Injectable()
export class DiagnosisService {
  private readonly logger = new Logger(DiagnosisService.name);
  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly signals: SignalsService,
    private readonly config: AppConfigService,
    private readonly admission: AdmissionService,
    private readonly orgMemory: OrgMemoryReadService,
    // Grandbo epic (research.md R4/R16-S5): the store port, not just the read
    // seam — citations are a write the shared OrgMemoryReadService
    // deliberately never exposes (it's the one seam every READ-only consumer
    // shares; a write belongs to whichever specific caller performs it).
    // pluggable-core T075: the backend-neutral MEMORY_STORE, never a concrete store.
    @Inject(MEMORY_STORE) private readonly orgMemoryRepo: MemoryStore,
    // Feature 20260904-130050: the one widget build path shared with the chat turn.
    private readonly widgetBuild: WidgetBuildService,
    // pluggable-core T021: the resolved model provider (label + config).
    @Inject(MODEL_PROVIDER) private readonly modelProvider: ModelProviderPort,
    // specs/20260921-101054-war-room-chat-context: the instructions document
    // (FR-025) and the alert-linked runbook reader (FR-026).
    private readonly instructions: InstructionsService,
    private readonly runbooks: RunbookReaderService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the service without it;
    // `ai-guardrails-wiring.spec.ts` proves it resolves in the real module graphs.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {}

  /**
   * Who this turn's context is being assembled FOR (feature 034, FR-015).
   *
   * The platform investigator is the SHARED agent — it has no owning human, so
   * it never sees anyone's staged claims. An edge agent bound to a member (the
   * feature 006/024 actor model) would resolve to that member's `humanActorId`
   * and would additionally see that member's own staged claims, marked `staged`.
   */
  private viewerFor(agentInstanceId: string): ViewerRef {
    return { agentInstanceId, kind: 'agent' };
  }

  /**
   * THE agent-context assembly boundary, extracted so both `room.updates`
   * (mid-run "what else has anyone published") and `loadOpeningNarrative`
   * (the opening prompt's real alert/chat framing, #1102) apply the exact
   * same two safety filters rather than one of them risking drift:
   *
   *   feature 029 (SC-001) — drop every QUARANTINED (voted-wrong) event.
   *     Applied FIRST so admission can never weaken it.
   *   feature 034 (SC-001) — drop every claim that has not earned ADMISSION,
   *     except this viewer's own staged claims.
   *
   * HIDE-NOT-DELETE: only drops rows from the in-memory list, the timeline
   * events are untouched. Rows that PASS remain UNTRUSTED DATA — this filter
   * decides membership only, never turns context into an instruction
   * (FR-007/SC-004, FR-017/SC-006). `boundary` keeps shadow-report logging
   * attributable per call site.
   */
  private async admittedTimeline(slug: string, incidentId: string, boundary: ShadowBoundary): Promise<TimelineEventDto[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const viewer = this.viewerFor(AGENT_ACTOR);
    const gate = await this.admission.effectiveGate(slug).catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean });
    const filterOpts = {
      ...('policy' in gate ? { policy: gate.policy } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
    };
    const timeline = tl as unknown as SeqRow[];
    const rows = agentVisible(timeline, viewer, filterOpts);
    // #253 — in shadow, report what an enforcing gate would have taken out of
    // THIS turn's context, and take nothing out. No-op in every other mode.
    logShadowExclusions(
      this.logger,
      { slug, incidentId, boundary, viewerKind: 'agent' },
      shadowExclusions(timeline, viewer, { ...filterOpts, shadow: 'mode' in gate && gate.mode === 'shadow' }),
    );
    return rows as unknown as TimelineEventDto[];
  }

  /**
   * #1102: the LIVE path's opening framing — derived from this incident's own
   * real `incident.triggered` alert payload or, absent one, the first human
   * chat message (see opening-context.ts for why, and for the injection-safe
   * framing this feeds into). Best-effort: on I/O failure, `null` — the caller
   * falls back to the fixture path's hardcoded sentence rather than blocking
   * the run (mirrors withTimeout's "failure looks like nothing on record").
   */
  private async loadOpeningNarrative(slug: string, incidentId: string): Promise<OpeningNarrative | null> {
    try {
      const rows = await this.admittedTimeline(slug, incidentId, 'diagnosis-opening');
      return deriveOpeningNarrative(rows.filter((r) => r.type === 'incident.triggered' || r.type === 'chat.message'));
    } catch (e) {
      this.logger.warn(`opening-narrative lookup failed, falling back: ${(e as Error).message}`);
      return null;
    }
  }

  /** Start an agent run for an incident (fire-and-forget; events land on the timeline). */
  async startRun(slug: string, incidentId: string, actor: string, opts: RunStartOptions = {}): Promise<{ status: string; incidentId: string }> {
    const { runSeq, focus, reservation } = await this.claimRunStart(slug, incidentId, actor, opts);
    // Detached on purpose — this is the pre-extraction contract every HTTP
    // caller relies on (returns in milliseconds; the body runs for up to
    // DIAGNOSIS_RUN_TIMEOUT_MS). The body never rejects (its own catch turns
    // failure into `agent.run.gaveup`), so `void` discards nothing.
    void this.runInvestigationBody(slug, incidentId, runSeq, focus, reservation);
    return { status: 'started', incidentId };
  }

  /**
   * 20260825-service-extraction-roadmap US1 (design-review F6): the AWAITABLE
   * variant, for the background worker's durable queue consumer — which must
   * ack a delivery only once the run has reached a terminal state, something
   * `startRun`'s fire-and-forget shape cannot express. Identical body,
   * identical run-claim atomicity (a ConflictException from the claim
   * propagates to the caller, exactly like startRun). Resolves after the
   * terminal event (`agent.run.concluded`/`agent.run.gaveup`) has been
   * appended and the ordered append queue has drained; never rejects for a
   * run failure, only for a failed CLAIM.
   */
  async executeRun(slug: string, incidentId: string, actor: string, opts: RunStartOptions = {}): Promise<{ status: string; incidentId: string }> {
    const { runSeq, focus, reservation } = await this.claimRunStart(slug, incidentId, actor, opts);
    await this.runInvestigationBody(slug, incidentId, runSeq, focus, reservation);
    return { status: 'finished', incidentId };
  }

  /**
   * specs/20261010-cost-guardrails: a queued run the guard refused. The queue consumer acks the job (a
   * redelivery would be refused the same way, and a daily cap that frees up hours later must not
   * resurrect a request nobody is waiting for any more) and calls this so the room is told, in words,
   * why no investigation started. `agent.run.gaveup` is the terminal event the war room already renders;
   * on its own, with no `agent.run.started` before it, it leaves `isRunActive` false. Best effort.
   */
  async recordRefusedRun(slug: string, incidentId: string, refusal: Refusal): Promise<void> {
    try {
      await this.append(slug, incidentId, 'agent.run.gaveup', { error: refusal.message, guardrail: refusal.code });
    } catch (e) {
      this.logger.warn(`could not record the refused run on incident ${incidentId}: ${(e as Error).message}`);
    }
  }

  /**
   * 20260825-service-extraction-roadmap US1 (PR #2008 review, blocking finding
   * 1): recover an ABANDONED run — a most-recent `agent.run.started` with no
   * later terminal event, older than `staleAfterMs`. This is the queue path's
   * crash-window recovery: a worker that dies mid-run leaves the incident
   * started-but-never-concluded, `isRunActive()` then refuses every later
   * claim, and nothing else in the codebase can unwedge it. Runs under the
   * SAME advisory lock as the claim, so recovery and a concurrent claim can
   * never interleave; the staleness bound means a run still inside its own
   * deadline is never recovered out from under a live worker — callers pass
   * `DIAGNOSIS_RUN_TIMEOUT_MS` plus margin. Returns true when a `gaveup`
   * terminal was appended.
   */
  async recoverAbandonedRun(slug: string, incidentId: string, staleAfterMs: number): Promise<boolean> {
    return this.withRunStartLock(incidentId, async () => {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      if (!isRunActive(timeline)) return false;
      const lastStarted = [...timeline].reverse().find((e) => e.type === 'agent.run.started');
      const startedAt = lastStarted?.occurredAt ? Date.parse(String(lastStarted.occurredAt)) : NaN;
      if (!Number.isFinite(startedAt) || Date.now() - startedAt < staleAfterMs) return false;
      await this.append(slug, incidentId, 'agent.run.gaveup', {
        error: 'abandoned: no terminal event within the run deadline (worker crash recovery)',
      });
      this.logger.warn(
        `recovered abandoned run on incident ${incidentId} (started ${String(lastStarted?.occurredAt)})`,
      );
      return true;
    });
  }

  /**
   * Returns the seq the `agent.run.started` row landed at — the run's identity
   * on the timeline, which every `agent.step` of this run carries as `runSeq`
   * (specs/20260921-101054-war-room-chat-context, research.md R5) — and the
   * focus the row recorded (R14): the starter's body focus, else the newest
   * un-consumed `steer.recorded`, decided from the SAME timeline read the
   * claim itself makes, so a steer appended between the read and the write
   * cannot be consumed by two runs.
   */
  private async claimRunStart(
    slug: string,
    incidentId: string,
    actor: string,
    opts: RunStartOptions,
  ): Promise<{ runSeq: number; focus?: RunFocus; reservation?: Reservation }> {
    // A body focus is a person's line: name them the way chat.message does
    // (the global users table; best-effort, the id alone is still correct).
    const displayName = (opts.focus ?? '').trim() ? await this.displayNameFor(actor) : undefined;
    // 112-diagnosis-run-scope-fix — review-caught race (PR #1928, US3): a
    // controller-level "read the timeline, decide, THEN call startRun()"
    // guard is a check-then-act race — two concurrent callers can both read
    // "no active run" before either has written anything, both pass, and
    // both start independent investigations against the same incident.
    // That is exactly what FR-005/SC-005 require never happens, and gets
    // EASIER to hit, not harder, once core-api runs as the multiple
    // stateless replicas Constitution Principle III requires (no in-process
    // lock narrows the window). Closed here by making the check and the
    // `agent.run.started` append ATOMIC — see withRunStartLock below.
    return this.withRunStartLock(incidentId, async () => {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      if (isRunActive(timeline)) {
        throw new ConflictException('An investigation is already in progress for this incident.');
      }
      // specs/20261010-cost-guardrails: ask the guard AFTER the "already running" check (a duplicate
      // request must not spend a reservation) and BEFORE anything is written. A refusal throws here,
      // inside the lock, so no `agent.run.started` lands and the caller sees the 429, 403 or 503. The
      // reservation is a ledger row the per-organization and per-incident caps count from now on.
      const reservation = await this.guardrails?.reserve({
        tenantId: await this.resolveTenantId(slug),
        kind: 'diagnosis',
        incidentId,
        actorId: actor,
        modelId: this.modelProvider.config.modelId,
      });
      const focus = resolveRunFocus(timeline, actor, opts.focus, displayName);
      // Awaited, not enqueued — this append must land (and the transaction
      // holding the lock must observe it) before the lock is released, or a
      // second concurrent caller blocked on the same lock could acquire it
      // and re-read the timeline before this write is visible.
      let runSeq: number;
      try {
        runSeq = await this.append(slug, incidentId, 'agent.run.started', {
          model: this.modelProvider.modelLabel(),
          ...(focus ? { focus: focus.focus, focusedBy: focus.focusedBy } : {}),
        });
      } catch (e) {
        // The run never started, so the reservation must not stand as a run that did.
        await reservation?.markFailed('claim_failed');
        throw e;
      }
      return { runSeq, ...(focus ? { focus } : {}), ...(reservation ? { reservation } : {}) };
    });
  }

  /** `users` is a global table (not tenant-scoped); a failed read names nobody. */
  private async displayNameFor(actor: string): Promise<string | undefined> {
    const user = await this.prisma.user
      .findUnique({ where: { id: actor }, select: { displayName: true, email: true } })
      .catch(() => null);
    return user?.displayName?.trim() || user?.email || undefined;
  }

  /**
   * specs/20260921-101054-war-room-chat-context (FR-024, research.md R8): the
   * lookups `scopeFromAttachments` folds with — the architecture element (and
   * its `depends_on` targets) read straight off the map's own tables under the
   * tenant's RLS scope, never through ArchitectureMapModule (a module import
   * DiagnosisModule cannot afford), and the GitHub `repoMappings` rows exactly
   * as the room roster reads them.
   */
  private runScopeLookups(tenantId: string): RunScopeLookups {
    return {
      component: (elementId) =>
        withTenant(this.prisma, tenantId, async (tx) => {
          const row = await tx.architectureElement.findFirst({
            where: { id: elementId, tenantId, status: { not: 'deleted' } },
            select: { title: true, elementKey: true },
          });
          if (!row) return null;
          const rels = await tx.architectureRelationship.findMany({
            where: { tenantId, fromElementId: elementId, relationshipType: 'depends_on', status: 'active' },
            select: { toElementId: true },
          });
          const targets = rels.length
            ? await tx.architectureElement.findMany({
                where: { tenantId, id: { in: rels.map((r) => r.toElementId) }, status: { not: 'deleted' } },
                select: { title: true },
              })
            : [];
          return { title: row.title, elementKey: row.elementKey, dependencies: targets.map((t) => t.title).sort() };
        }),
      reposForService: async (service) => {
        const row = await withTenant(this.prisma, tenantId, (tx) =>
          tx.integrationConfig.findFirst({
            where: { tenantId, integrationId: 'github', configured: true },
            orderBy: { configuredAt: 'asc' },
            select: { nonSecrets: true },
          }),
        );
        const nonSecrets = (row?.nonSecrets ?? {}) as { repoMappings?: unknown };
        return repoRows(nonSecrets.repoMappings, service);
      },
    };
  }

  /**
   * The investigation body shared by `startRun` (detached) and `executeRun`
   * (awaited). Assumes the run claim has already been made — callers go
   * through {@link claimRunStart} first. Resolves once the terminal event has
   * landed and the append queue has drained; its own catch converts any
   * failure into `agent.run.gaveup`, so it never rejects. `runSeq` is the seq
   * of this run's own `agent.run.started` row (from {@link claimRunStart}),
   * stamped on every `agent.step` the engine narrates; `focus` is what that
   * row recorded (FR-027), handed to the engine as untrusted DATA.
   */
  private async runInvestigationBody(slug: string, incidentId: string, runSeq: number, focus?: RunFocus, reservation?: Reservation): Promise<void> {
    // serialized, ordered timeline-append queue (tool callbacks enqueue; never block the model)
    let queue: Promise<void> = Promise.resolve();
    const enqueue = (type: string, payload: Record<string, unknown>) => {
      queue = queue.then(() =>
        this.append(slug, incidentId, type, payload)
          .then(() => undefined)
          .catch((e) => this.logger.warn(`append ${type}: ${(e as Error).message}`)),
      );
    };
    // 20260822-beacon-core-loop-hardening (Story 2, research.md R2's S4 correction):
    // widened from `() => void` to return the task's own real result — `queue` itself
    // still only carries `Promise<void>` (the ordering/serialization chain every
    // caller, including this one, waits on), but each individual `enqueueTask` call
    // now ALSO exposes its own outcome to whichever caller wants it (the widget:
    // port does; emitRemediation below still doesn't, and ignoring the return value
    // is exactly as valid as before — this is additive, not a behavior change for
    // existing callers).
    const enqueueTask = <T>(fn: () => Promise<T>): Promise<T | undefined> => {
      const result = queue.then(() => fn()).catch((e) => {
        this.logger.warn(`widget task: ${(e as Error).message}`);
        return undefined;
      });
      queue = result.then(() => undefined);
      return result;
    };

    // feature 024 (req 3): a single always-latest "Investigation status" widget,
    // re-emitted as the agent learns more so the canvas reflects the current state.
    // widgetId is fixed ('w-status') so each executed event UPSERTS the same card;
    // no moduleId ⇒ it's a static summary (not polled by the live-data hook).
    const status: InvestigationStatus = { phase: 'investigating', findings: 0, hypothesis: '', proposal: '' };
    // #1032: resources this run was denied access to, so a hypothesis can
    // never cite one of them as supporting evidence (see hypothesis-evidence.ts).
    const deniedResources = new Set<string>();
    // #1103: resources whose MOST RECENT query in this run came back a failure
    // (RawResult.partial+.error, or the live-data port's earlier bare-refusal
    // shape) — tracked as "most recent", not monotonic, so a resource that
    // fails once and then succeeds on retry is not permanently tainted. A
    // finding citing one of these gets flagged `toolError: true` on the
    // timeline so `remediation-widget.ts` can never treat "the query didn't
    // work" as evidence for an actionable remediation.
    const erroredResources = new Set<string>();
    let statusRequested = false;
    const emitStatus = () => {
      if (!statusRequested) {
        statusRequested = true;
        enqueue('agent.widget.requested', { widgetId: STATUS_WIDGET_ID, widgetType: STATUS_WIDGET_TYPE, title: STATUS_WIDGET_TITLE });
      }
      // shared definition (feature 026 T003): same widget id/type/lines as the chat reactor.
      // Rendered when its turn in the queue comes, not when it is queued, so
      // each card shows the status as it stands when it lands. The suggestion
      // check in the `proposal` port settles status.proposal from inside the
      // queue; a card rendered at queue time could land after it showing an
      // older phase or no suggestion.
      queue = queue.then(() =>
        this.append(slug, incidentId, 'agent.widget.executed', {
          widgetId: STATUS_WIDGET_ID,
          type: STATUS_WIDGET_TYPE,
          status: 'rendered',
          data: { lines: statusWidgetLines(status) },
          sourceSeqs: statusWidgetSourceSeqs(status),
        })
          .then(() => undefined)
          .catch((e) => this.logger.warn(`append agent.widget.executed: ${(e as Error).message}`)),
      );
    };

    // `agent.run.started` already landed above (atomically, under the
    // run-start lock — BEFORE loading the ESM engine, so the run stays
    // observable on the timeline even if the engine/model can't load in
    // this environment; it then falls through to `agent.run.gaveup`).
    // feature 027: maintain BOTH remediation tracks (fast-stabilization +
    // production-mitigation) in a single always-live w-remediation widget. Emitted
    // from the current timeline (the fixes the engine suggested, each resting on
    // an evidence-backed hypothesis); a track is only re-proposed when its content
    // changed (idempotent supersession, preserves history).
    const emitRemediation = () => enqueueTask(() => this.refreshRemediation(slug, incidentId));

    emitStatus();
    emitRemediation();

    // Hardening pass (issue #167, FR-008): wraps the REAL investigation body,
    // not `startRun` itself — `startRun` returns in milliseconds while this
    // task runs for up to `DIAGNOSIS_RUN_TIMEOUT_MS` (default 2 minutes), so a
    // span around `startRun` would measure only setup. `tenant.id` is set once
    // resolved below rather than passed up front, since it is not known until
    // this task itself runs. `markActiveSpanError` is called from the existing
    // `catch` (which swallows a failed/timed-out run into an
    // `agent.run.gaveup` timeline append rather than rethrowing) because
    // `withSpan`'s own error-recording only fires when the wrapped function
    // itself rejects — it never would here, so without this explicit call the
    // span would be long but always marked OK.
    await withSpan(
      'diagnosis.run',
      async () => {
      try {
        const tenantId = await this.resolveTenantId(slug);
        setActiveSpanAttribute('tenant.id', tenantId);
        const engine = await loadDiagnosisEngine();
        const { buildModel, runInvestigation, SCENARIO } = engine;
        // specs/20260921-101054-war-room-chat-context (FR-024/FR-026): ONE raw
        // timeline read for the room's pinned scope (`context.attached`, a
        // human-only type, so the admission filter has nothing to say about
        // it) and the trigger's runbook links. Best-effort: a failed read
        // means "nothing pinned, nothing linked", never a failed run.
        const rawTimeline = await this.incidents.getTimeline(slug, incidentId).catch((e) => {
          this.logger.warn(`room-scope read failed, running unscoped: ${(e as Error).message}`);
          return [] as TimelineEventDto[];
        });
        const { scope: runScope, componentIds } = await scopeFromAttachments(
          projectAttachments(rawTimeline as unknown as FrameEvent[]),
          this.runScopeLookups(tenantId),
        );
        // The one shared predicate for "not a real incident" (see its header).
        const syntheticRoom = isSyntheticRoom(rawTimeline);
        // Feature 20260819 (Org-Editable Agent Definitions, "Beacon"), moved
        // to the versioned instructions document (FR-025, research.md R9):
        // the current body plus a section per PINNED component. The service
        // falls back to the legacy column while no version exists; a read
        // failure degrades the same safe direction as before — the
        // unmodified default prompt — rather than blocking the run.
        const orgInstructions =
          (await this.instructions.orgInstructionsForRun(tenantId, componentIds).catch((e) => {
            this.logger.warn(`instructions read failed, using the default prompt: ${(e as Error).message}`);
            return null;
          })) ?? undefined;
        // Data port (022): 'live' routes reads through the credential-proxied
        // signals plugins (CloudWatch → LocalStack in dev/CTF); default stays
        // the deterministic recorded fixture.
        //
        // Feature 046 (FR-033): the sources reachable through these ports are
        // THIS organization's own configured connections. An unconfigured source
        // is not offered as a capability and is never queried — the gate lives
        // inside buildLiveDataPorts, so no call site here changed.
        const live =
          this.config.diagnosisDataSource === 'live'
            ? buildLiveDataPorts(this.signals, { tenantId, actorId: AGENT_ACTOR }, incidentId)
            : null;
        // Feature 051 (FR-001): on the LIVE path the run's permitted scope is
        // derived from what this organization has actually connected, so a
        // configured Datadog is reachable and an unconfigured source is refused
        // by guards.mjs BEFORE any provider call.
        //
        // The fixture path is untouched and still reads SCENARIO.ctx.scope
        // verbatim (research.md R1) — it never contacts a real provider, so there
        // is no organization-connection question to answer there, and the
        // recorded demo/eval cassette stays byte-reproducible.
        const liveScope = live ? await buildLiveScope(this.signals, { tenantId, actorId: AGENT_ACTOR }, incidentId) : null;
        const scope = liveScope
          ? {
              // 079 (FR-001/FR-002): the per-source, per-connection capability
              // catalog, descriptors verbatim — what guards.mjs now enforces
              // the source↔operation pairing against, and what the opening
              // prompt renders grouped by source (issue #1156).
              capabilities: liveScope.capabilities,
              // #1102: FULLY DYNAMIC — derived only from what THIS organization
              // has actually connected (the capability catalog's own sources,
              // themselves server-computed from SignalsService.listPlugins).
              // No per-integration special-casing (deriveLiveResources): the
              // canonical CloudFront-5xx keys are included ONLY when cloudwatch
              // is actually among this org's connected sources; every OTHER
              // configured source — Coralogix today, whatever ships next —
              // gets a generic `${source}/query` slot with zero code change
              // here when a new SourcePlugin is registered (feature 046
              // SC-010's "no bespoke wiring" precedent). Never derived from
              // alert/chat text (see opening-context.ts) — the capability
              // catalog is the only input, and it is itself already
              // server-computed, so no injected text can widen this.
              resources: deriveLiveResources(
                capabilitySources(liveScope.capabilities),
                SCENARIO.ctx.scope.resources,
              ),
            }
          : SCENARIO.ctx.scope;

        // #1102: real alert-body/chat framing on the live path; the fixture
        // path (research.md R1, byte-reproducible eval cassette) is untouched
        // — a `null` narrative is what makes runner.mjs fall back to the
        // exact original hardcoded prompt. On live, loadOpeningNarrative
        // ALWAYS resolves to a real narrative (real alert/chat text, or an
        // honest neutral sentence) except on a genuine I/O failure, so a live
        // incident is never stuck with the CloudWatch-specific fixture
        // sentence.
        const narrative = live ? await this.loadOpeningNarrative(slug, incidentId) : null;
        // pluggable-core T063 (research.md R14): both literals are typed against
        // the CJS mirror of the engine's ports.d.mts, so a port the engine
        // calls but this construction lacks (or a mistyped payload) is a
        // compile error here, not a TypeError inside a tool callback.
        // FR-024: a pinned component IS what the incident is about, so its
        // title outranks the alert-derived hint.
        const ctx: AgentContext = {
          tenantId,
          incidentId,
          entityHint: runScope?.component?.title ?? narrative?.entityHint ?? SCENARIO.ctx.entityHint,
          ...(narrative ? { narrative: narrative.narrative } : {}),
          scope,
          // Feature 20260904-130050: the widget catalog the model chooses types from
          // (add_widget's enum, describe_widget_types, the opening guidance) — the
          // same catalog every other surface reads. Injected because the ESM engine
          // cannot import a workspace TypeScript lib (research.md R11).
          widgetCatalog: catalogForAgents(),
          // Live runs only: the fixture path keeps its prompt byte-identical.
          ...(live ? { now: new Date().toISOString() } : {}),
        };
        // specs/20260921-101054-war-room-chat-context (research.md R5): a step
        // is progress narration, not a read — it lands as its own `agent.step`
        // row tagged with this run's seq. Shared by the engine's narrate port
        // below and the runbook reader, so both land under the same runSeq.
        const narrateStep = (text: unknown) => enqueue('agent.step', agentStepPayload(text, runSeq));
        const ports: AgentPorts = {
          data: {
            query: live
              ? live.query
              : async (_c: unknown, i: { resource: string }) => (SCENARIO.data as Record<string, unknown>)[i.resource] ?? { error: 'no such resource' },
          },
          ...(live ? { discover: live.discover } : {}),
          // 20260906-204144-data-source-sdk (T034): the kind-based discovery ports.
          ...(live ? { metrics: live.metrics, logs: live.logs } : {}),
          // read_room_activity (022): what other investigators published, compact
          // + attributed. Their text is untrusted DATA (the tool says so too).
          room: {
            updates: async (_c: unknown, sinceSeq: number) => {
              // Evaluated per turn → next-turn semantics in both directions; a
              // turn already in flight may have read something, every later
              // turn cannot. Rows that PASS admittedTimeline remain UNTRUSTED
              // DATA — the filter decides membership only, never turns
              // context into an instruction (FR-007/SC-004, FR-017/SC-006).
              const rows = await this.admittedTimeline(slug, incidentId, 'diagnosis');
              return rows
                .filter((e) => (e.seq ?? -1) > sinceSeq && ROOM_ACTIVITY_TYPES.has(e.type ?? ''))
                .slice(-50)
                .map((e) => {
                  const p = (e.payload ?? {}) as Record<string, unknown>;
                  return {
                    seq: e.seq,
                    type: e.type,
                    who: [p['humanActorId'], p['edgeAgentLabel']].filter(Boolean).join(' · ') || undefined,
                    text: String(p['text'] ?? p['statement'] ?? p['description'] ?? p['title'] ?? p['resource'] ?? ''),
                    // A NEUTRAL marker and nothing more (FR-017): it says "this
                    // has not been admitted", never "this is endorsed". No
                    // evidence level, contribution, or corroborator identity is
                    // ever rendered into an agent's context window.
                    ...((e as { staged?: boolean }).staged ? { staged: true } : {}),
                  };
                });
            },
          },
          // Feature 054 (Story 2, FR-007/FR-008): an ON-DEMAND, best-effort
          // lookup into this organization's own institutional memory — never a
          // mandatory step the investigation is built on top of. ANY failure
          // (timeout, missing table on a brand-new deployment, transient DB
          // error) looks identical to a genuine empty result; the agent decides
          // whether and how to use what it gets back.
          orgMemory: {
            query: async (_c: unknown, topic: string) =>
              withTimeout(
                this.orgMemory.findRelevant(tenantId, topic).then(async (entries) => {
                  // Grandbo epic (Story 4, research.md R4): record a citation
                  // for every entry this lookup matched — "cited" is
                  // operationally defined as "the diagnosis agent's
                  // query_org_memory tool call matched this entry", not a
                  // deeper parse of whether the model's final prose mentions
                  // it (no such mechanism exists in this codebase; see R4's
                  // rationale). Fire-and-forget, exactly like FR-008 already
                  // requires of the read itself: never awaited before the
                  // tool's own response, and a write failure here must never
                  // surface to the agent or degrade the investigation.
                  //
                  // specs/20260825-architecture-map (senior design review M6):
                  // an architecture-derived entry is a synthetic MemoryEntry,
                  // not a real OrgMemoryEntry row — its id is never a valid
                  // FK for org_memory_citations, so it is excluded from this
                  // fan-out entirely (isArchitectureEntryId checks the
                  // `arch:` prefix the read-time adapter always applies).
                  //
                  // specs/20261002-second-brain-learning-cycle (review round,
                  // R10): nothing is recorded for a demo or practice room. A
                  // citation is a USE of a belief, and uses mature it; a
                  // scripted investigation is not one. The entries are still
                  // returned, so the demo's Beacon behaves as a real one does.
                  if (!syntheticRoom) {
                    void Promise.allSettled(
                      entries
                        .filter((e) => !isArchitectureEntryId(e.id))
                        .map((e) => this.orgMemoryRepo.recordCitation(tenantId, e.id, incidentId).catch(() => undefined)),
                    );
                  }
                  // specs/20261002-second-brain-learning-cycle (FR-026): how much
                  // each belief can be leaned on. A lesson one incident taught
                  // (a seedling) and one three incidents support read the same
                  // as text; Beacon is told the difference, and told when an
                  // active belief disputes this one. Derived, never stored, by
                  // the same function the second brain's own page uses. Best
                  // effort like the read itself: a failure here costs the three
                  // fields, never the entries.
                  const stats = await Promise.resolve()
                    .then(() => this.orgMemory.beliefStats(tenantId, entries))
                    .catch(() => new Map<string, { maturity: string; corroborations: number; contested: boolean }>());
                  return {
                    entries: entries.map((e) => ({
                      subjectKey: e.subjectKey,
                      title: e.title,
                      summary: e.summary,
                      confidence: e.confidence,
                      sourceIncidentIds: e.sourceIncidentIds,
                      // Absent for an architecture-derived entry: it is not a belief.
                      ...(stats.has(e.id)
                        ? { maturity: stats.get(e.id)!.maturity, corroborations: stats.get(e.id)!.corroborations, contested: stats.get(e.id)!.contested }
                        : {}),
                      // specs/20260825-architecture-map (senior design review
                      // M5): additive fields, present only when the source
                      // MemoryEntry carries them (architecture-derived
                      // entries always do) — satisfies FR-019/FR-020
                      // (attribution/age reach the agent) without a second,
                      // parallel response shape. Corrects this feature's own
                      // earlier "zero call sites changed" over-claim.
                      ...(e.ageDays !== undefined ? { ageDays: e.ageDays } : {}),
                      ...(e.sourceDocumentTitles !== undefined ? { sourceDocumentTitles: e.sourceDocumentTitles } : {}),
                    })),
                  };
                }),
                this.config.orgMemoryQueryTimeoutMs,
                {
                  entries: [] as Array<{
                    subjectKey: string;
                    title: string;
                    summary: string;
                    confidence: string;
                    sourceIncidentIds: string[];
                    maturity?: string;
                    corroborations?: number;
                    contested?: boolean;
                    ageDays?: number;
                    sourceDocumentTitles?: string[];
                  }>,
                },
              ),
          },
          narrate: (e: { kind: string; source?: string; operation?: string; resource?: string; error?: string; text?: string }) => {
            // A step touches none of the per-resource error/denial tracking
            // the read kinds below maintain (see narrateStep above).
            if (e.kind === 'step') {
              narrateStep(e.text);
              return;
            }
            if (e.kind === 'query') {
              // A resource that previously failed and now succeeds is no
              // longer tainted (#1103) — "most recent", not monotonic.
              if (e.resource) erroredResources.delete(e.resource);
              enqueue('agent.query', { source: e.source, operation: e.operation, resource: e.resource });
            }
            if (e.kind === 'query-failed') {
              if (e.resource) erroredResources.add(e.resource);
              enqueue('agent.query', { source: e.source, operation: e.operation, resource: e.resource, failed: true, error: e.error });
            }
            if (e.kind === 'denied') {
              if (e.resource) deniedResources.add(e.resource);
              // 079 (FR-005, issue #1156): persist the FULL attempted triple.
              // The narration always carried source + operation; only resource
              // was persisted, which left denials undiagnosable from the
              // timeline — the exact gap that forced #1156's live-log hunt.
              enqueue('agent.query', {
                denied: true,
                source: e.source,
                operation: e.operation,
                resource: e.resource,
              });
            }
          },
          finding: (f: Record<string, unknown>) => {
            status.findings += 1;
            // #1103: a finding citing a resource whose last query failed is
            // NOT thrown away (a human should still see what the model
            // reported) — it is flagged so it can never stand in as evidence
            // for a remediation proposal (remediation-widget.ts's
            // findingSignals). Mirrors #1032's evidenceDenied: kept, not
            // discarded, marked rather than silently dropped.
            const resource = typeof f.resource === 'string' ? f.resource : undefined;
            const payload = resource && erroredResources.has(resource) ? { ...f, toolError: true } : f;
            // Feature 20260819 follow-up (closes research.md D4's documented
            // gap): a codeRef+snippet finding also produces a dedicated
            // codeFinding canvas widget. Needs the finding's OWN landed seq
            // (for the widget's data.findingSeq + a stable widgetId), so
            // this chains directly onto `queue` — the same pattern the
            // hypothesis port below uses to capture its own seq — instead of
            // the simpler enqueue() helper above, which discards the
            // append's result.
            queue = queue
              .then(() => this.append(slug, incidentId, 'agent.finding', payload))
              .then((findingSeq) => {
                const codeRef = payload['codeRef'] as Record<string, unknown> | undefined;
                const snippet = payload['snippet'] as Record<string, unknown> | undefined;
                if (!codeRef || !snippet) return undefined;
                const evs = buildCodeFindingWidgetEvents(findingSeq, codeRef, snippet);
                if (!evs) return undefined;
                return this.append(slug, incidentId, 'agent.widget.requested', evs.requested).then(() =>
                  this.append(slug, incidentId, 'agent.widget.executed', evs.executed),
                );
              })
              .then(() => undefined)
              .catch((e) => this.logger.warn(`append agent.finding/codeFinding-widget: ${(e as Error).message}`));
            emitStatus();
          },
          // feature 005: realize the widget through the engine (codegen → validate →
          // sign → sandbox-execute against the credential-proxied data), event-sourced.
          widget: (w: AgentWidgetSpec) => enqueueTask(() => this.buildAndRenderWidget(slug, incidentId, tenantId, ctx.scope, w)),
          hypothesis: (h: Record<string, unknown>) => {
            // #1032: never let a denied query stand as this hypothesis's
            // supporting evidence, regardless of what the model cited.
            const sanitized = sanitizeHypothesisEvidence(h, deniedResources);
            // Feature 20260920-132909 (US1): the same #1103 flag findings
            // above already carry, applied one step further down the same
            // pipeline — a hypothesis whose own cited evidence overlaps this
            // run's erroredResources is flagged so the admission gate can
            // never let it stand as evidence for a staged claim, regardless
            // of how confident the model's language reads.
            const evidenceHadToolError =
              Array.isArray(sanitized.evidence) &&
              (sanitized.evidence as unknown[]).some((e) => typeof e === 'string' && erroredResources.has(e));
            const payload = evidenceHadToolError ? { ...sanitized, toolError: true } : sanitized;
            status.hypothesis = String(payload.statement ?? payload.text ?? '');
            // #1033: capture the seq this hypothesis actually lands at (chained
            // onto the same serialized queue enqueue() uses) so the NEXT
            // emitStatus() below tags w-status with it — a human flagging this
            // exact hypothesis wrong later can be reflected on the widget.
            queue = queue
              .then(() => this.append(slug, incidentId, 'agent.hypothesis.raised', payload))
              .then((seq) => {
                status.hypothesisSeq = seq;
              })
              .catch((e) => this.logger.warn(`append agent.hypothesis.raised: ${(e as Error).message}`));
            emitStatus();
          },
          proposal: (p: Record<string, unknown>) => {
            enqueue('agent.remediation.proposed', p);
            // 2026-09-29: the status card names a fix only when the lanes
            // would carry it: Beacon's latest suggestion that rests on a
            // hypothesis citing evidence Beacon read (beacon-suggestions.ts).
            // It used to show every description the engine passed here, so a
            // fix resting on a failed read, a refused one or none at all read
            // as Beacon's suggested fix. Judged once the suggestion, and every
            // read and hypothesis queued before it, have landed.
            void enqueueTask(async () => {
              const latest = latestBeaconSuggestion(await this.incidents.getTimeline(slug, incidentId), AGENT_ACTOR);
              status.proposal = latest?.description ?? '';
              status.proposalHypothesisSeq = latest?.hypothesis.seq;
              emitStatus();
            });
          },
        };
        // #1035: bounded — an engine that keeps repeating the same queries
        // without ever calling hypothesis() must not leave the incident
        // stuck showing "investigating" indefinitely. Rejects (rather than
        // degrading to a fallback, unlike withTimeout above) so it lands in
        // the catch block below exactly like a genuine engine error would.
        //
        // 112-diagnosis-run-scope-fix (R1): the timeout used to only make
        // THIS await give up — the engine itself kept running regardless,
        // still calling providers and still writing to the timeline
        // (observed live: 13+ minutes after `agent.run.gaveup` was already
        // logged). `runDeadlineController` is threaded into
        // `runInvestigation`'s own `cancelSignal` option AND into
        // `withDeadline`, which now aborts it at the exact moment the
        // deadline fires — real cooperative cancellation, not just an
        // abandoned wait.
        // FR-026: read the alert-linked runbooks BEFORE the model starts, each
        // narrated as a step of this run ("Read the runbook linked in the
        // alert: …" / "Could not read …"). Never throws; an unreadable page
        // is skipped, and the run proceeds with whatever was read.
        const runbooks = await this.runbooks.read(triggerLinks(rawTimeline), (e) => narrateStep(e.text));
        const runDeadlineController = new AbortController();
        await withDeadline(
          runInvestigation(ctx, ports, {
            model: buildModel(this.modelProvider.config),
            cancelSignal: runDeadlineController.signal,
            orgInstructions,
            // FR-027 / FR-024 / FR-026: rendered by the engine as fenced DATA.
            ...(focus ? { focus: focus.focus } : {}),
            ...(runScope ? { scope: runScope } : {}),
            ...(runbooks.length ? { runbooks } : {}),
            // specs/20261010-cost-guardrails: the run's ceiling (model calls, tool calls, per-call input
            // size), the fair share of the Bedrock quota, and the ledger settle when it ends.
            ...(reservation && this.guardrails ? { budget: this.guardrails.buildBudget(reservation, tenantId, this.config.diagnosisRunTimeoutMs) } : {}),
          }),
          this.config.diagnosisRunTimeoutMs,
          runDeadlineController,
        );
        status.phase = 'concluded';
        enqueue('agent.run.concluded', { ok: true });
        emitStatus();
        emitRemediation(); // re-derive both tracks from the suggestions and hypotheses just produced
      } catch (e) {
        if (isAgentBudgetStopped(e)) {
          // The budget cut the run short (finding 10): the engine THROWS this rather than returning, so a
          // stopped run can never be reported as concluded. Whatever it found is already on the timeline,
          // and the room is told plainly why it ended. The engine's `finally` already settled the ledger
          // row as `stopped`, so it is not marked failed, and a limit working as designed is not an error.
          this.logger.warn(`diagnosis run stopped by its budget (${e.stopped.code}) on incident ${incidentId}`);
          status.phase = 'gave up';
          enqueue('agent.run.gaveup', { error: e.stopped.message, guardrail: e.stopped.code });
          emitStatus();
          emitRemediation();
        } else {
          // The engine's own `finally` has already settled the ledger row as ok or stopped; a failed run
          // overrides that without touching the token counts it recorded.
          await reservation?.markFailed();
          this.logger.error(`diagnosis run failed: ${(e as Error).message}`);
          status.phase = 'gave up';
          enqueue('agent.run.gaveup', { error: (e as Error).message });
          emitStatus();
          // See the docblock above `withSpan(` — this must run before the
          // error is swallowed, or the span reports success on a failed run.
          markActiveSpanError(e);
        }
      }
      // Drain the queue, including what queued tasks add to it while it
      // drains (the suggestion check re-renders the status card), so nothing
      // this run writes lands after the run has returned.
      for (let tail = queue; ; tail = queue) {
        await tail;
        if (tail === queue) break;
      }
      },
      { 'incident.id': incidentId },
    );
  }

  /**
   * Feature 20260904-130050: the widget build path moved to the shared
   * `WidgetBuildService` so the directed chat turn (`chat-reaction.service.ts`)
   * builds widgets through the SAME codegen → validate → sign → sandbox-execute
   * pipeline instead of appending an honest but empty `no-data` card.
   */
  private buildAndRenderWidget(
    slug: string,
    incidentId: string,
    tenantId: string,
    runScope: RunScopeForWidgets | undefined,
    spec: AgentWidgetSpec,
  ): Promise<WidgetBuildOutcome> {
    return this.widgetBuild.buildAndRender(tenantId, runScope, spec, (type, payload) => this.append(slug, incidentId, type, payload), AGENT_ACTOR, incidentId);
  }

  /**
   * feature 027: (re)emit both remediation tracks + refresh the w-remediation
   * widget from the current timeline. Proposals are event-sourced `remediation.proposed`
   * events carrying a `track` tag; only a changed track is re-proposed
   * (idempotent supersession). A lane carries a fix only when Beacon's engine
   * suggested one resting on an evidence-backed hypothesis (remediation-widget.ts);
   * otherwise it says there is nothing to suggest yet. Suggest-only: nothing
   * executes here.
   */
  private async refreshRemediation(slug: string, incidentId: string): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const plan = planRemediationRefresh(tl, incidentId);

    // Feature 20260812-010632 (US2, T023): STRUCTURAL claim staging. Incident
    // #27's real failure was that a causal hypothesis rode straight into an
    // approved production-mitigation proposal with zero claim.* events ever
    // appended — nothing in the flow required a second opinion to exist first.
    // This is a code-level side effect of proposal construction, not a prompt
    // instruction the agent can forget (research.md D5): every real-action
    // production-mitigation proposal citing a hypothesis has that hypothesis
    // staged as a claim BEFORE its proposal reaches the timeline, and the
    // proposal's own provenance is redirected to cite the claim's seq (not the
    // raw hypothesis seq) — matching what `RemediationService.approve()`'s gate
    // and `libs/incident-sim`'s A1 assertion both read.
    for (const p of plan.proposals) {
      if (p.payload['track'] !== 'production-mitigation' || p.payload['kind'] !== 'action') continue;
      const provenance = (p.payload['provenance'] as Array<{ sourceType?: string; sourceSeq?: number; quote?: string }> | undefined) ?? [];
      const hypRef = provenance.find((r) => r.sourceType === 'hypothesis' && typeof r.sourceSeq === 'number');
      if (!hypRef?.sourceSeq) continue;
      const claimSeq = await this.stageClaimForHypothesis(slug, incidentId, hypRef.sourceSeq, hypRef.quote ?? '');
      p.payload['provenance'] = [{ sourceType: 'hypothesis', sourceSeq: claimSeq, quote: hypRef.quote ?? '' }];
    }

    for (const ev of plan.proposals) await this.append(slug, incidentId, ev.type, ev.payload);
    if (plan.widgetRequested) await this.append(slug, incidentId, plan.widgetRequested.type, plan.widgetRequested.payload);
    if (plan.widgetExecuted) await this.append(slug, incidentId, plan.widgetExecuted.type, plan.widgetExecuted.payload);
  }

  /**
   * Stage a `claim.staged` citing this hypothesis, idempotently (a re-proposal
   * on an unchanged hypothesis reuses the already-staged claim rather than
   * duplicating it). Built by `hypothesisClaimEvent()` over `stagedEvent()` — the same pure
   * builder `AdmissionService.stage()` uses — rather than through that
   * service's HTTP-shaped `stage()` call, because `ParticipantActorService`
   * deliberately requires an `agentInstanceId` to be verified against a real
   * edge-participant grant (#249) before it can be attributed as an agent, and
   * the built-in diagnosis agent — a platform-internal actor, not an edge
   * agent that joined via a magic link — has no such grant. It is attributed
   * exactly as every other event this service appends already is: system
   * actor `'diagnosis-agent'`, via the same `append()`/`appendSystemEvent`
   * path used throughout this file.
   */
  private async stageClaimForHypothesis(slug: string, incidentId: string, hypothesisSeq: number, quote: string): Promise<number> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const events = tl as unknown as VettingEvent[];
    // Force real enforcement (`gateEnabled: true`) regardless of this tenant's
    // 034 context-filter rollout flag: THIS read decides whether a claim
    // already exists to reuse, which must be evaluated the same way
    // `RemediationService.approve()`'s gate evaluates it (see that file's own
    // note on why the two are deliberately decoupled from the rollout flag).
    const existing = projectClaims(events, { gateEnabled: true }).claims.find((c) =>
      c.provenance.some((r) => r.sourceType === 'hypothesis' && r.sourceSeq === hypothesisSeq),
    );
    if (existing) return existing.seq;

    // The hypothesis in its own words; the link to it is the provenance ref
    // (hypothesis-claim.ts has why the old `Hypothesis (seq N):` prefix went).
    const ev = hypothesisClaimEvent(tl, hypothesisSeq, quote, new Date().toISOString());
    return this.append(slug, incidentId, ev.type, ev.payload);
  }

  /** Returns the seq the event landed at (#1033: the hypothesis callback needs
   * it to tag the status widget's sourceSeqs — every other caller just awaits
   * completion and discards it, same as before). */
  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<number> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, 'diagnosis-agent');
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException(`could not append ${type} after retries`);
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }

  /**
   * Run `fn` while holding a transaction-scoped Postgres advisory lock keyed
   * on `incidentId`, so two concurrent `startRun()` calls for the SAME
   * incident are serialized — by Postgres itself, not an in-process lock,
   * which would serialize nothing once core-api runs as the multiple
   * stateless replicas Constitution Principle III requires. Same shape as
   * `join-before-create.resolver.ts`'s `withDeclarationLocks` and
   * `selfmon.service.ts`'s alarm-key lock: a LOCK-ONLY transaction that does
   * no work itself. `fn`'s own write (`append()`, via
   * `IncidentsService.appendSystemEvent`) commits on ITS OWN transaction/
   * connection — Prisma will not nest `$transaction` — so the lock has to be
   * held OUTSIDE that write, not inside it, or it would release before the
   * write lands and serialize nothing.
   *
   * `pg_advisory_xact_lock` releases automatically on commit or rollback —
   * no table, no Redis, no cleanup path, no leaked lock if the process dies
   * mid-request.
   *
   * Degrades rather than refuses if the lock itself is unavailable (pool
   * exhausted, `maxWait` elapsed): that is a rare infra condition, not the
   * common "two people clicked at once" case this exists to close, and
   * failing every run start because of it would be a worse regression than
   * running that one call unserialized.
   */
  private async withRunStartLock<T>(incidentId: string, fn: () => Promise<T>): Promise<T> {
    let started = false;
    let completed = false;
    let result!: T;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`diagnosis-run:${incidentId}`}))`;
        started = true;
        result = await fn();
        completed = true;
      });
      return result;
    } catch (err) {
      if (completed) {
        this.logger.warn(
          `run-start lock transaction ended abnormally after the work committed (${incidentId}): ${(err as Error).message}`,
        );
        return result;
      }
      if (started) throw err; // the guard/append itself failed (e.g. ConflictException) — report it
      this.logger.warn(`run-start lock unavailable, proceeding unserialized (${incidentId}): ${(err as Error).message}`);
      return fn();
    }
  }
}
