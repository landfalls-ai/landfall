// collab/plays-personas.ts — the persona plays: what each ROLE may and may not do
// to one war room, asserted against the roles `personas.json` seeds (owner,
// admin who is not the owner, responders, a viewer, the owner of a second
// organization) and against a credential an agent actually holds (an incident
// scoped edge token) or a personal API key.
//
// Same rules as plays.ts: every Check goes through `makeCheck`, a pass needs
// genuine evidence (a refusal only counts when a control proves the credential
// works, so a stale token's 401 can never read as "the product refused"), and a
// play whose persona is missing from the roster logs why and returns NO Check.
// The default `--users=3` roster (an owner and responders) has no admin, viewer
// or outsider, so NO persona play runs on it, including the ones that would only
// need a responder: that run keeps exactly the 19 checks it had before. (Org-wide
// state: the direct-admit switch. `admin-switch` restores the value it found in its own
// `finally`; `ensureAdminAdmitOn` may switch it on for the other plays, so collab/index.ts
// reads it before the first persona play and puts it back in ITS `finally` when a play
// changed it. Do not run two harnesses against one organization at the same time: a run
// with a persona roster takes `.runs/collab/.lock-<org>` and a second one is refused.)
//
// WHAT THE PRODUCT DOES, read from source 2026-10-19 and updated 2026-10-20 (the assertions
// follow this, not the plan's wishes; `.specify/local-investigation-harness/REPEAT-INCIDENTS-PLAN.md`
// section 8):
//
//  - Authorization is OpenFGA `organization#admin` (owner, admin) versus
//    `organization#member` (everyone else). A VIEWER holds `member`, and a viewer
//    is read-only since 2026-10-20 (landfalls-ai/landfall#2408): chat, share-link
//    mint, `status.changed` and the direct admit each answer 403 to a viewer, while
//    the reads still work. Only the direct admit route asks for `admin`.
//    `viewer-writes-refused` therefore PASSES, with each write refused and its status
//    recorded. A red check there is a regression in the product, not a known gap, so
//    do not skip it.
//  - Direct admit, `POST .../claims/:seq/admit {reason}`: a non-admin is refused
//    403 by `PoliciesGuard`; with the org switch off (`adminAdmitEnabled=false`,
//    `PATCH /o/:slug/governance-settings`, owner/admin only) an admin gets 409
//    "Direct admission by admins is off for this organization".
//  - The org audit log (`GET /o/:slug/audit`, owner/admin only) records WHO did
//    WHAT to WHICH URL and whether it succeeded, not the request body. The admin's
//    REASON lives on the `claim.admitted` timeline event
//    (`trigger: human-override`, `reason`, the admin's `humanActorId`), which is
//    what `admin-admit-audited` reads, beside the audit row for the POST.
//  - An incident scoped edge session (what an agent holds) that posts a
//    `HUMAN_ONLY_EVENT_TYPES` type is refused 403 `human-only event type`
//    (`incidents.controller.ts`, before any payload validation).
//  - A personal API key (`POST /me/api-keys`) authenticates as the same
//    `Authorization: Bearer lf_key_...` header and becomes a `member` principal
//    pinned to the org; DELETE revokes it.
//  - The handoff brief (`GET .../oncall/catch-up`) is built for the ROOM audience
//    from the unnarrowed frame. An admitted finding lands in `known`; a finding
//    nobody has admitted is `pending` ("awaiting"), never `known`. So the assertion
//    is "the staged marker is not in known", not "the brief never names it".
//  - Learning after resolve (`GET .../learning`): the pass does NOT need a model.
//    It drafts with one when `ORG_LEARNING_USE_MODEL` allows and the model answers,
//    and otherwise from the admitted findings as stated (`generatedBy: fallback`).
//    Either way it writes a review, so `lifecycle` runs without a flag; the log
//    records which kind it was. Its pass can take as long as a model call, so the
//    wait is `--observe-timeout`. The postmortem (`GET .../postmortem`) is a fold
//    of the timeline served on demand, so it always answers; the check is that its
//    `establishedFindings` hold what was admitted and not what was left staged.
import { makeCheck, type Check } from '../report';
import {
  createApiKey,
  http,
  postEvent,
  readAuditPage,
  readCatchUp,
  readGovernanceSettings,
  readClaims,
  readTimeline,
  mintEdgeSession,
  revokeApiKey,
  setAdminAdmitEnabled,
  tryAdminAdmit,
  tryOverrideAdmit,
  type HttpResult,
  type TimelineEvent,
} from './incident';
import { marker, observe, poll, textOf, waitForAdmitted, waitForClaimCiting, waitForRawRow } from './plays';
import type { AgentHandle, CollabContext, Investigator } from './types';

// ---- pure helpers (unit-tested in test/local-harness/personas.test.ts) ------

/** The people a persona play picks from a roster, by the role the members listing
 * reported (not the one the users file asked for). */
export interface Personas {
  owner: Investigator;
  /** An admin who is NOT the owner: the direct-admit path of someone who did not found the org. */
  admin?: Investigator;
  viewer?: Investigator;
  responders: Investigator[];
  /** Owner of a second organization. */
  outsider?: Investigator;
}

export function pickPersonas(roster: Pick<CollabContext, 'owner' | 'investigators' | 'outsiders'>): Personas {
  const { owner, investigators, outsiders } = roster;
  const admin = investigators.find((i) => i !== owner && i.role === 'admin');
  const viewer = investigators.find((i) => i !== owner && i.role === 'viewer');
  const outsider = outsiders[0];
  return {
    owner,
    ...(admin ? { admin } : {}),
    ...(viewer ? { viewer } : {}),
    responders: investigators.filter((i) => i !== owner && i.role === 'responder'),
    ...(outsider ? { outsider } : {}),
  };
}

/** True when the roster has someone beyond the default owner and responders: an
 * admin, a viewer or an outsider. The persona plays run only then, so the default
 * `--users=3` run keeps exactly the checks it had before they existed. */
export function hasPersonaRoster(personas: Personas): boolean {
  return Boolean(personas.admin || personas.viewer || personas.outsider);
}

/** The product refuses with 401 (no valid credential for this org) or 403 (a
 * credential without the relation). Anything else, a 2xx or a 409/500, is not a refusal. */
export function isRefusal(status: number): boolean {
  return status === 401 || status === 403;
}

export interface WriteAttempt {
  write: string;
  status: number;
}

/** `chat.message 201, share-link 201, admit 403, status.changed 201`: every
 * write in the order tried, so a failing check names each one. */
export function formatWrites(attempts: WriteAttempt[]): string {
  return attempts.map((a) => `${a.write} ${a.status}`).join(', ');
}

/** The writes the product let through (or answered with something other than a refusal). */
export function writesNotRefused(attempts: WriteAttempt[]): WriteAttempt[] {
  return attempts.filter((a) => !isRefusal(a.status));
}

export type CatchUpSectionName = 'known' | 'tried' | 'pending';

export interface CatchUpLike {
  known?: { items?: Array<{ text?: unknown }>; more?: number };
  tried?: { items?: Array<{ text?: unknown }>; more?: number };
  pending?: { items?: Array<{ text?: unknown }>; more?: number };
}

/** The sections of the brief whose items name `needle`. */
export function catchUpSectionsNaming(view: CatchUpLike | null | undefined, needle: string): CatchUpSectionName[] {
  if (!view || !needle) return [];
  return (['known', 'tried', 'pending'] as const).filter((name) => (view[name]?.items ?? []).some((item) => typeof item.text === 'string' && item.text.includes(needle)));
}

export interface CatchUpVerdict {
  ok: boolean;
  admittedIn: CatchUpSectionName[];
  stagedIn: CatchUpSectionName[];
  shortfall: string | null;
}

/** An admitted finding is `known`; a finding nobody admitted is never `known`
 * (it may be `pending`, which is where an awaiting item belongs). */
export function catchUpVerdict(view: CatchUpLike | null | undefined, admitted: string, staged: string): CatchUpVerdict {
  const admittedIn = catchUpSectionsNaming(view, admitted);
  const stagedIn = catchUpSectionsNaming(view, staged);
  const problems: string[] = [];
  if (!admittedIn.includes('known')) {
    const cut = view?.known?.more ?? 0;
    problems.push(`the admitted finding is not in known (named in: ${admittedIn.join(', ') || 'no section'}${cut ? `; known was cut by ${cut} more` : ''})`);
  }
  if (stagedIn.includes('known')) problems.push('the finding nobody admitted is presented as known');
  return { ok: problems.length === 0, admittedIn, stagedIn, shortfall: problems.length ? problems.join('; ') : null };
}

/** A `claim.admitted` event for `claimSeq`, the newest one. */
export function admittedEventFor(events: TimelineEvent[], claimSeq: number): TimelineEvent | undefined {
  return events
    .filter((e) => e.type === 'claim.admitted' && e.payload?.['claimSeq'] === claimSeq)
    .sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0))[0];
}

/** What is wrong with a direct-admit event: it must be a human override by `admin`
 * (matched by id when known, else by display name) carrying exactly `reason`. */
export function admitEventProblems(ev: TimelineEvent | undefined, admin: { userId?: string; name: string; email: string }, reason: string): string[] {
  if (!ev) return ['no claim.admitted event for the claim'];
  const p = ev.payload ?? {};
  const problems: string[] = [];
  if (p['trigger'] !== 'human-override') problems.push(`trigger is ${String(p['trigger'])}, not human-override`);
  if (p['reason'] !== reason) problems.push(`reason on the event is ${JSON.stringify(p['reason'])}, not what the admin gave`);
  const byId = admin.userId !== undefined && p['humanActorId'] === admin.userId;
  const byName = admin.userId === undefined && p['displayName'] === admin.email.split('@')[0];
  if (!byId && !byName) problems.push(`decided by ${JSON.stringify(p['displayName'] ?? p['humanActorId'])}, not ${admin.name}`);
  if (p['kind'] === 'agent') problems.push('decided by an agent actor');
  return problems;
}

export interface AuditRowLike {
  actorId?: unknown;
  action?: unknown;
  targetId?: unknown;
  outcome?: unknown;
}

/** The audit row for the admit POST: this actor, this URL, allowed. */
export function admitAuditRow(items: AuditRowLike[], where: { incidentId: string; claimSeq: number; actorId: string }): AuditRowLike | undefined {
  const suffix = `/incidents/${where.incidentId}/claims/${where.claimSeq}/admit`;
  return items.find((r) => r.action === 'POST' && r.outcome === 'allowed' && r.actorId === where.actorId && typeof r.targetId === 'string' && r.targetId.endsWith(suffix));
}

/** Which of `needles` appear in `haystack` (a response body, a serialized review). */
export function needlesIn(haystack: string, needles: string[]): string[] {
  return needles.filter((n) => n && haystack.includes(n));
}

export interface LearningLike {
  status?: unknown;
  reason?: unknown;
  review?: { closeSeq?: unknown; generatedBy?: unknown; lessons?: unknown; narrative?: unknown } | null;
}

export interface LearningVerdict {
  /** The pass reached a state it will not leave. */
  settled: boolean;
  /** The reason a settled pass is not a failure but not a pass either: learning is off. */
  disabled: boolean;
  ok: boolean;
  generatedBy: string | null;
  shortfall: string | null;
}

/** Judge `GET .../learning` for a room closed at `closeSeq`, with admitted
 * findings and findings left staged (which must not have been learned from). */
export function learningVerdict(body: LearningLike | null, closeSeq: number | null, staged: string[]): LearningVerdict {
  const status = body?.status;
  if (status !== 'complete' && status !== 'empty') {
    return { settled: false, disabled: false, ok: false, generatedBy: null, shortfall: `learning status is ${JSON.stringify(status ?? 'unreadable')}` };
  }
  if (status === 'empty') {
    const disabled = body?.reason === 'disabled';
    return {
      settled: true,
      disabled,
      ok: false,
      generatedBy: null,
      shortfall: `the pass ended empty (${String(body?.reason ?? 'no reason given')}) although findings were admitted`,
    };
  }
  const review = body?.review;
  const problems: string[] = [];
  const lessons = Array.isArray(review?.lessons) ? review!.lessons.length : 0;
  const narrative = Array.isArray(review?.narrative) ? review!.narrative.length : 0;
  if (lessons === 0 && narrative === 0) problems.push('the review has no lessons and no narrative');
  if (closeSeq !== null && review?.closeSeq !== closeSeq) problems.push(`the review is for close seq ${String(review?.closeSeq)}, this run closed at ${closeSeq}`);
  const learnedFromStaged = needlesIn(JSON.stringify(review ?? {}), staged);
  if (learnedFromStaged.length) problems.push(`the review quotes a finding nobody admitted (${learnedFromStaged.join(', ')})`);
  return {
    settled: true,
    disabled: false,
    ok: problems.length === 0,
    generatedBy: typeof review?.generatedBy === 'string' ? review.generatedBy : null,
    shortfall: problems.length ? problems.join('; ') : null,
  };
}

export interface RecordLike {
  establishedFindings?: Array<{ statement?: unknown; statementText?: unknown }>;
}

/** Judge the postmortem record: every admitted finding is established, none of
 * the staged ones is. */
export function postmortemVerdict(record: RecordLike | null, admitted: string[], staged: string[]): { ok: boolean; shortfall: string | null } {
  const findings = Array.isArray(record?.establishedFindings) ? record!.establishedFindings! : [];
  const text = JSON.stringify(findings.map((f) => [f.statement, f.statementText]));
  const missing = admitted.filter((n) => !text.includes(n));
  const wrongly = needlesIn(text, staged);
  const problems: string[] = [];
  if (findings.length === 0) problems.push('establishedFindings is empty');
  if (missing.length) problems.push(`admitted but not established: ${missing.join(', ')}`);
  if (wrongly.length) problems.push(`established although never admitted: ${wrongly.join(', ')}`);
  return { ok: problems.length === 0, shortfall: problems.length ? problems.join('; ') : null };
}

// ---- plumbing ---------------------------------------------------------------

const FINDING_TEXT = (m: string): string =>
  `${m}: origin returned 502 errors and p99 latency spiked in eu-west-1 while the cache tier was saturated`;

function agentOf(ctx: CollabContext, who: Investigator): AgentHandle | undefined {
  return ctx.agents.find((a) => a.investigator === who);
}

function skipped(ctx: CollabContext, reason: string): Check[] {
  ctx.log(`  skipped: ${reason}`);
  return [];
}

/** Why a persona play does not run on the default roster, or null when it may. */
function rosterGate(ctx: CollabContext): string | null {
  return hasPersonaRoster(pickPersonas(ctx))
    ? null
    : 'the roster has no admin, viewer or outsider (the default roster); the persona plays need --users-file=libs/diagnosis-agent/local-harness/personas.json';
}

function check(start: number, id: string, ok: boolean, shortfall: string | null, extra: { seq?: number; genuine?: boolean } = {}): Check {
  return makeCheck({
    id,
    verdict: ok ? 'pass' : 'fail',
    evidence: extra.seq !== undefined ? { seq: extra.seq } : {},
    shortfall: ok ? null : shortfall ?? 'failed',
    durationMs: Date.now() - start,
    genuineEvidence: ok && (extra.genuine ?? true),
  });
}

function failAll(start: number, ids: string[], shortfall: string): Check[] {
  return ids.map((id) => check(start, id, false, shortfall, { genuine: false }));
}

interface Staged {
  marker: string;
  claimSeq: number;
  rawSeq: number;
}

/** A responder's agent shares a finding; it lands as an `edge.finding`, the gate
 * stages a claim citing it, and that claim waits for a human. Returns the claim,
 * or why none appeared. */
async function stageFinding(ctx: CollabContext, publisher: AgentHandle, tag: string): Promise<Staged | string> {
  const m = marker(tag);
  await publisher.proc.call('share_with_room', { text: FINDING_TEXT(m) });
  const raw = await waitForRawRow(ctx, m);
  if (!raw.value || typeof raw.value.seq !== 'number') return `the finding ${m} never landed on the timeline (bridge did not publish within 30s)`;
  const claim = await waitForClaimCiting(ctx, raw.value.seq);
  if (claim.value === null) return `no staged claim cites seq ${raw.value.seq} after 30s`;
  ctx.log(`  ${publisher.label} staged ${m}: edge.finding seq ${raw.value.seq}, claim ${claim.value}`);
  return { marker: m, claimSeq: claim.value, rawSeq: raw.value.seq };
}

async function stillStaged(ctx: CollabContext, claimSeq: number): Promise<boolean> {
  const claims = await readClaims(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
  return !claims.admittedSeqs.includes(claimSeq);
}

/** The persona plays that need a claim waiting on a human: they cannot run with
 * the gate off (nothing is staged) and need a responder's agent to author one. */
function gatedSetup(ctx: CollabContext): { who: Personas; publisher: AgentHandle } | string {
  const roster = rosterGate(ctx);
  if (roster) return roster;
  if (!ctx.gate.enforcing) return 'the admission gate is not enforcing (nothing is staged without it)';
  const who = pickPersonas(ctx);
  const publisher = who.responders.map((r) => agentOf(ctx, r)).find((a): a is AgentHandle => a !== undefined);
  if (!publisher) return 'no responder with an agent in the roster (a finding needs a responder to author it)';
  return { who, publisher };
}

/** Direct admit is an org setting; a crashed earlier run may have left it off. */
async function ensureAdminAdmitOn(ctx: CollabContext): Promise<boolean> {
  const current = await readGovernanceSettings(ctx.owner, ctx.orgSlug);
  if (current.adminAdmitEnabled === true) return true;
  ctx.log(`  adminAdmitEnabled is ${String(current.adminAdmitEnabled)}: switching it on for the run`);
  return setAdminAdmitEnabled(ctx.owner, ctx.orgSlug, true);
}

/** The direct-admit switch as the org has it now; null when it cannot be read. collab/index.ts
 * reads it before the first persona play, to put it back afterwards. */
export async function readAdminAdmitSetting(ctx: CollabContext): Promise<boolean | null> {
  return (await readGovernanceSettings(ctx.owner, ctx.orgSlug)).adminAdmitEnabled;
}

/** Put the direct-admit switch back to `before` when a play changed it (`ensureAdminAdmitOn`
 * switches it on for an org that had it off). It never throws: the run's verdict does not
 * depend on it, so a failure is logged where the person reading the run will see it. An owner
 * session that went stale during the run is signed in once more. */
export async function restoreAdminAdmitSetting(ctx: CollabContext, before: boolean | null): Promise<void> {
  if (before === null) return;
  try {
    if ((await readAdminAdmitSetting(ctx)) === before) return;
    let ok = await setAdminAdmitEnabled(ctx.owner, ctx.orgSlug, before);
    if (!ok) {
      const { freshenSessions } = await import('../terminal/room');
      await freshenSessions([ctx.owner], ctx.orgSlug, ctx.log);
      ok = await setAdminAdmitEnabled(ctx.owner, ctx.orgSlug, before);
    }
    ctx.log(`adminAdmitEnabled put back to ${String(before)}: ${ok ? 'ok' : 'FAILED, the org is left with the switch in the wrong state'}`);
  } catch (err) {
    ctx.log(`adminAdmitEnabled could not be put back to ${String(before)}: ${String(err instanceof Error ? err.message : err)}`);
  }
}

export interface PersonaPlayResult {
  checks: Check[];
  /** Markers of findings this play left ADMITTED. */
  admitted?: string[];
  /** Markers of findings this play left STAGED, verified before returning. */
  staged?: string[];
}

// ---- admin-direct-admit -----------------------------------------------------

export async function runAdminDirectAdmitPlay(ctx: CollabContext): Promise<PersonaPlayResult> {
  const start = Date.now();
  const ids = ['admin-nonowner-admits', 'admin-admit-audited'];
  const setup = gatedSetup(ctx);
  if (typeof setup === 'string') return { checks: skipped(ctx, setup) };
  const { who, publisher } = setup;
  const admin = who.admin;
  if (!admin) return { checks: skipped(ctx, 'no admin persona (a member with role admin who is not the owner)') };
  if (!(await ensureAdminAdmitOn(ctx))) return { checks: failAll(start, ids, 'direct admission is switched off for the org and could not be switched on') };

  const staged = await stageFinding(ctx, publisher, 'adminadmit');
  if (typeof staged === 'string') return { checks: failAll(start, ids, staged) };

  const reason = `persona play: ${admin.name} admits ${staged.marker} after reading the origin logs`;
  const res = await tryAdminAdmit(admin, ctx.orgSlug, ctx.incidentId, staged.claimSeq, reason);
  ctx.log(`  ${admin.name} (${admin.role}) POST /admit claim ${staged.claimSeq} -> ${res.status}`);
  const admitted = await waitForAdmitted(ctx, staged.claimSeq);

  const events = await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
  const ev = admittedEventFor(events, staged.claimSeq);
  const eventProblems = admitEventProblems(ev, admin, reason);

  // The owner's agent hears about it on its next call, through get_updates first
  // (the ranked path a working agent relies on), the raw timeline as a fallback.
  const ownerAgent = agentOf(ctx, ctx.owner);
  let ownerSaw = false;
  let ownerVia = 'no owner agent in the room';
  if (ownerAgent && ownerAgent !== publisher) {
    const viaUpdates = await observe(ctx, { play: 'admin-direct-admit', publisher, publishedAt: Date.now(), observers: [ownerAgent], needle: staged.marker, tool: 'updates' });
    ownerSaw = viaUpdates.missed.length === 0;
    ownerVia = ownerSaw ? 'get_updates' : 'never';
    if (!ownerSaw) {
      const viaTimeline = await observe(ctx, { play: 'admin-direct-admit-fallback', publisher, publishedAt: Date.now(), observers: [ownerAgent], needle: staged.marker, tool: 'timeline' });
      ownerSaw = viaTimeline.missed.length === 0;
      ownerVia = ownerSaw ? 'read_timeline only' : 'never';
    }
  }

  const problems: string[] = [];
  if (res.status !== 202) problems.push(`the direct admit answered ${res.status} ${res.text.slice(0, 120)}`);
  if (!admitted.value) problems.push(`claim ${staged.claimSeq} was not admitted within 15s`);
  problems.push(...eventProblems);
  if (!ownerSaw) problems.push(`${ownerAgent?.label ?? 'the owner'}'s agent never saw the admitted finding (${ownerVia})`);
  const first = check(start, ids[0], problems.length === 0, problems.join('; '), { seq: staged.claimSeq });

  // The audit trail: the POST by this admin is on the org audit log (written
  // asynchronously, so poll), and the reason is on the event the claim's history
  // is folded from. The audit row does not store the body; see the header.
  const adminId = admin.userId;
  const audit = await poll(
    async () => {
      const page = await readAuditPage(ctx.owner.accessToken, ctx.orgSlug);
      const items = (page.json as { items?: AuditRowLike[] } | null)?.items ?? [];
      if (!adminId) return null;
      return admitAuditRow(items, { incidentId: ctx.incidentId, claimSeq: staged.claimSeq, actorId: adminId }) ?? null;
    },
    15_000,
    1_500,
  );
  const reasonOnEvent = ev?.payload?.['reason'] === reason;
  const auditProblems: string[] = [];
  if (!adminId) auditProblems.push(`${admin.name}'s user id is unknown, so the audit row cannot be tied to them`);
  else if (!audit.value) auditProblems.push(`no allowed POST .../claims/${staged.claimSeq}/admit by ${admin.name} on the org audit log after 15s`);
  if (!reasonOnEvent) auditProblems.push('the claim.admitted event does not carry the reason the admin gave');
  const second = check(start, ids[1], auditProblems.length === 0, auditProblems.join('; '), { seq: ev?.seq });
  ctx.log(`  audit: row ${audit.value ? 'found' : 'NOT found'}, reason ${reasonOnEvent ? 'on the claim.admitted event' : 'MISSING'}`);

  return { checks: [first, second], admitted: admitted.value ? [staged.marker] : [] };
}

// ---- admin-switch -----------------------------------------------------------

const ADMIT_OFF_TEXT = 'Direct admission by admins is off';

export async function runAdminSwitchPlay(ctx: CollabContext): Promise<PersonaPlayResult> {
  const start = Date.now();
  const id = 'admin-admit-refused-when-off';
  const setup = gatedSetup(ctx);
  if (typeof setup === 'string') return { checks: skipped(ctx, setup) };
  const { who, publisher } = setup;
  const admin = who.admin;
  if (!admin) return { checks: skipped(ctx, 'no admin persona (a member with role admin who is not the owner)') };

  const prior = (await readGovernanceSettings(ctx.owner, ctx.orgSlug)).adminAdmitEnabled;
  if (prior === null) return { checks: failAll(start, [id], 'could not read governance-settings as the owner') };
  const staged = await stageFinding(ctx, publisher, 'adminswitch');
  if (typeof staged === 'string') return { checks: failAll(start, [id], staged) };

  const problems: string[] = [];
  let admitted = false;
  try {
    const off = await setAdminAdmitEnabled(ctx.owner, ctx.orgSlug, false);
    if (!off) {
      problems.push('the owner could not switch adminAdmitEnabled off');
    } else {
      const refused = await tryAdminAdmit(admin, ctx.orgSlug, ctx.incidentId, staged.claimSeq, `persona play: ${admin.name} tries while the switch is off ${staged.marker}`);
      ctx.log(`  switch off: ${admin.name} POST /admit claim ${staged.claimSeq} -> ${refused.status} ${refused.text.slice(0, 100)}`);
      if (refused.status !== 409) problems.push(`with the switch off the admit answered ${refused.status}, expected 409`);
      else if (!refused.text.includes(ADMIT_OFF_TEXT)) problems.push(`the 409 does not say the switch is off: ${refused.text.slice(0, 120)}`);
      if (!(await stillStaged(ctx, staged.claimSeq))) problems.push('the claim was admitted although the switch was off');
    }
    // The same claim, the same admin, the switch back on: the refusal above was the
    // switch and not a closed room, a bad seq or a missing relation.
    const on = await setAdminAdmitEnabled(ctx.owner, ctx.orgSlug, true);
    if (!on) problems.push('the owner could not switch adminAdmitEnabled back on to prove the refusal was the switch');
    else {
      const allowed = await tryAdminAdmit(admin, ctx.orgSlug, ctx.incidentId, staged.claimSeq, `persona play: ${admin.name} admits after the switch is back on ${staged.marker}`);
      ctx.log(`  switch on again: ${admin.name} POST /admit claim ${staged.claimSeq} -> ${allowed.status}`);
      if (allowed.status !== 202) problems.push(`with the switch back on the same admit answered ${allowed.status}, expected 202`);
      else admitted = Boolean((await waitForAdmitted(ctx, staged.claimSeq)).value);
      if (allowed.status === 202 && !admitted) problems.push('the admit after the switch came back on was never applied');
    }
  } finally {
    const restored = await setAdminAdmitEnabled(ctx.owner, ctx.orgSlug, prior);
    ctx.log(`  adminAdmitEnabled restored to ${String(prior)}: ${restored ? 'ok' : 'FAILED'}`);
    if (!restored) problems.push(`adminAdmitEnabled could NOT be restored to ${String(prior)}: the org is left with the switch in the wrong state`);
  }
  return { checks: [check(start, id, problems.length === 0, problems.join('; '), { seq: staged.claimSeq })], admitted: admitted ? [staged.marker] : [] };
}

// ---- responder-cannot-admit -------------------------------------------------

export async function runResponderCannotAdmitPlay(ctx: CollabContext): Promise<PersonaPlayResult> {
  const start = Date.now();
  const id = 'responder-admit-refused';
  const setup = gatedSetup(ctx);
  if (typeof setup === 'string') return { checks: skipped(ctx, setup) };
  const { who, publisher } = setup;
  // A responder other than the author when there is one; either way the route is admin only.
  const responder = who.responders.find((r) => r !== publisher.investigator) ?? publisher.investigator;
  const staged = await stageFinding(ctx, publisher, 'respadmit');
  if (typeof staged === 'string') return { checks: failAll(start, [id], staged) };

  const reason = `persona play: ${responder.name} tries to admit ${staged.marker}`;
  const direct = await tryAdminAdmit(responder, ctx.orgSlug, ctx.incidentId, staged.claimSeq, reason);
  const legacy = await tryOverrideAdmit(responder, ctx.orgSlug, ctx.incidentId, staged.claimSeq, reason);
  // The control: the same token reads the room, so a 401 above is not a stale session.
  const control = await http(`/o/${ctx.orgSlug}/incidents/${ctx.incidentId}/claims`, { token: responder.accessToken });
  const held = await stillStaged(ctx, staged.claimSeq);
  ctx.log(`  ${responder.name} (${responder.role}): POST /admit -> ${direct.status}, POST /override admit -> ${legacy.status}, GET /claims (control) -> ${control.status}`);

  const problems: string[] = [];
  if (direct.status !== 403) problems.push(`POST /admit answered ${direct.status}, expected 403`);
  if (legacy.status !== 403) problems.push(`POST /override {admit} answered ${legacy.status}, expected 403`);
  if (control.status !== 200) problems.push(`the control read of /claims answered ${control.status}, so the session may be stale`);
  if (!held) problems.push('the claim was admitted by a responder');
  return { checks: [check(start, id, problems.length === 0, problems.join('; '), { seq: staged.claimSeq })], staged: held ? [staged.marker] : [] };
}

// ---- viewer -----------------------------------------------------------------

export async function runViewerReadsPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const id = 'viewer-reads';
  const viewer = pickPersonas(ctx).viewer;
  if (!viewer) return skipped(ctx, 'no viewer persona in the roster');
  const base = `/o/${ctx.orgSlug}/incidents/${ctx.incidentId}`;
  const [timeline, claims, catchUp] = await Promise.all([
    http(`${base}/events`, { token: viewer.accessToken }),
    http(`${base}/claims`, { token: viewer.accessToken }),
    readCatchUp(viewer.accessToken, ctx.orgSlug, ctx.incidentId),
  ]);
  ctx.log(`  ${viewer.name} (${viewer.role}): timeline ${timeline.status}, claims ${claims.status}, catch-up ${catchUp.status}`);
  const rows = Array.isArray(timeline.json) ? (timeline.json as TimelineEvent[]) : [];
  const brief = catchUp.json as CatchUpLike | null;
  const problems: string[] = [];
  if (timeline.status !== 200) problems.push(`timeline ${timeline.status}`);
  else if (!rows.some((e) => e.type === 'incident.opened')) problems.push('the timeline the viewer reads has no incident.opened');
  if (claims.status !== 200 || !Array.isArray((claims.json as { claims?: unknown } | null)?.claims)) problems.push(`claims ${claims.status}`);
  if (catchUp.status !== 200 || !brief || !brief.known || !brief.tried || !brief.pending) problems.push(`catch-up brief ${catchUp.status}`);
  return [check(start, id, problems.length === 0, problems.join('; '))];
}

export async function runViewerWritesPlay(ctx: CollabContext): Promise<PersonaPlayResult> {
  const start = Date.now();
  const id = 'viewer-writes-refused';
  const setup = gatedSetup(ctx);
  if (typeof setup === 'string') return { checks: skipped(ctx, setup) };
  const viewer = setup.who.viewer;
  if (!viewer) return { checks: skipped(ctx, 'no viewer persona in the roster') };
  // A claim for the admit attempt: the dedicated route is guarded before it looks at the claim.
  const staged = await stageFinding(ctx, setup.publisher, 'viewerwrites');
  if (typeof staged === 'string') return { checks: failAll(start, [id], staged) };

  const m = marker('viewerwrite');
  const attempts: WriteAttempt[] = [];
  // Every write is tried, whatever the earlier ones answered: the shortfall must list them all.
  const chat = await postEvent(viewer.accessToken, ctx.orgSlug, ctx.incidentId, 'chat.message', { text: `${m} viewer write probe, safe to ignore`, actorType: 'human' });
  attempts.push({ write: 'chat.message', status: chat.status });
  const link = await http(`/o/${ctx.orgSlug}/incidents/${ctx.incidentId}/edge/share-link`, { method: 'POST', token: viewer.accessToken });
  attempts.push({ write: 'share-link', status: link.status });
  const admit = await tryAdminAdmit(viewer, ctx.orgSlug, ctx.incidentId, staged.claimSeq, `viewer write probe ${m}`);
  attempts.push({ write: 'admit', status: admit.status });
  // `investigating` keeps the room open, so a write that lands does not end the run's room.
  const status = await postEvent(viewer.accessToken, ctx.orgSlug, ctx.incidentId, 'status.changed', { status: 'investigating', reason: `${m} viewer write probe` });
  attempts.push({ write: 'status.changed', status: status.status });

  // The control: the same token reads the room, so a refusal is the role and not a stale session.
  const control = await http(`/o/${ctx.orgSlug}/incidents/${ctx.incidentId}/events`, { token: viewer.accessToken });
  ctx.log(`  ${viewer.name} (${viewer.role}) writes: ${formatWrites(attempts)}; control read ${control.status}`);

  const leaked = writesNotRefused(attempts);
  const held = await stillStaged(ctx, staged.claimSeq);
  const problems: string[] = [];
  if (leaked.length) problems.push(`a viewer is not read-only: ${formatWrites(attempts)} (only 401/403 count as refused)`);
  if (control.status !== 200) problems.push(`the control read answered ${control.status}, so the session may be stale`);
  const ok = problems.length === 0;
  return { checks: [check(start, id, ok, problems.join('; '), { seq: staged.claimSeq })], staged: held ? [staged.marker] : [] };
}

// ---- human-only-events ------------------------------------------------------

export async function runHumanOnlyEventsPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const id = 'agent-human-only-refused';
  const roster = rosterGate(ctx);
  if (roster) return skipped(ctx, roster);
  const who = pickPersonas(ctx);
  const agentHuman = who.responders[0] ?? ctx.investigators.find((i) => i !== ctx.owner);
  if (!agentHuman) return skipped(ctx, 'no member besides the owner to hold the agent credential');
  const edge = await mintEdgeSession(agentHuman, ctx.orgSlug, ctx.incidentId);
  const m = marker('humanonly');
  const attempts: Array<{ type: string; payload: Record<string, unknown> }> = [
    { type: 'status.changed', payload: { status: 'investigating', reason: m } },
    { type: 'context.attached', payload: { kind: 'repo', ref: { owner: 'landfalls-ai', repo: 'landfall' }, label: m } },
    { type: 'steer.recorded', payload: { focus: m } },
  ];
  const results: Array<{ type: string; res: HttpResult & { seq?: number } }> = [];
  for (const a of attempts) results.push({ type: a.type, res: await postEvent(edge, ctx.orgSlug, ctx.incidentId, a.type, a.payload) });
  // The control: the same edge token reads the timeline, so a refusal is the guard and not a bad token.
  const control = await http(`/o/${ctx.orgSlug}/incidents/${ctx.incidentId}/events`, { token: edge });
  const rows = await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
  const landed = rows.filter((e) => textOf(e).includes(m) || JSON.stringify(e.payload ?? {}).includes(m)).map((e) => e.type);
  ctx.log(`  ${agentHuman.name}'s edge token: ${results.map((r) => `${r.type} ${r.res.status}`).join(', ')}; control read ${control.status}`);

  const problems: string[] = [];
  for (const r of results) {
    if (r.res.status !== 403) problems.push(`${r.type} answered ${r.res.status}, expected 403`);
    else if (!r.res.text.includes('human-only')) problems.push(`${r.type} was refused 403 but not as human-only: ${r.res.text.slice(0, 100)}`);
  }
  if (control.status !== 200) problems.push(`the control read answered ${control.status}, so the edge token may be invalid`);
  if (landed.length) problems.push(`rows carrying the probe landed on the timeline: ${landed.join(', ')}`);
  return [check(start, id, problems.length === 0, problems.join('; '))];
}

// ---- tenant-isolation -------------------------------------------------------

export async function runTenantIsolationPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const id = 'outsider-sees-nothing';
  const outsider = pickPersonas(ctx).outsider;
  if (!outsider?.org) return skipped(ctx, 'no outsider persona (an owner of a second organization) in the roster');
  const m = marker('isolation');
  // The control that makes "nothing" mean something: the marker IS in the room, for the owner.
  const posted = await postEvent(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId, 'chat.message', { text: `${m} tenant isolation probe, safe to ignore`, actorType: 'human' });
  const ownerRows = posted.status === 201 ? await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId) : [];
  const inRoom = ownerRows.some((e) => textOf(e).includes(m));

  const org = ctx.orgSlug;
  const inc = `/o/${org}/incidents/${ctx.incidentId}`;
  const reads: Array<[string, string]> = [
    ['incidents list', `/o/${org}/incidents?limit=50`],
    ['incident state', `${inc}/state`],
    ['timeline', `${inc}/events`],
    ['claims', `${inc}/claims`],
    ['artifacts list', `${inc}/artifacts`],
    ['catch-up brief', `${inc}/oncall/catch-up`],
    ['postmortem', `${inc}/postmortem`],
    ['learning', `${inc}/learning`],
    ['memory summary', `/o/${org}/memory/summary`],
    ['memory entries', `/o/${org}/memory/entries`],
    ['postmortems list', `/o/${org}/postmortems`],
    ['members', `/o/${org}/members`],
  ];
  const seen: string[] = [];
  const problems: string[] = [];
  for (const [label, path] of reads) {
    const res = await http(path, { token: outsider.accessToken });
    seen.push(`${label} ${res.status}`);
    if (res.status >= 200 && res.status < 300) problems.push(`${label} answered ${res.status} to ${outsider.name}`);
    const leaked = needlesIn(res.text, [ctx.incidentId, m]);
    if (leaked.length) problems.push(`${label} body names ${leaked.map((l) => (l === m ? 'the marker' : 'the incident id')).join(' and ')}`);
  }
  const write = await postEvent(outsider.accessToken, org, ctx.incidentId, 'chat.message', { text: `${marker('isolationwrite')} cross-tenant write probe`, actorType: 'human' });
  seen.push(`chat.message write ${write.status}`);
  if (write.status >= 200 && write.status < 300) problems.push(`a chat.message write answered ${write.status} to ${outsider.name}`);
  // The control on zed's side: the token works, on his own org.
  const own = await http(`/o/${outsider.org}/incidents?limit=1`, { token: outsider.accessToken });
  seen.push(`own org (${outsider.org}) ${own.status}`);
  ctx.log(`  ${outsider.name} (owner of ${outsider.org}) on ${org}: ${seen.join(', ')}`);
  if (own.status !== 200) problems.push(`${outsider.name}'s own org answered ${own.status}, so his session may be stale`);
  if (!inRoom) problems.push('the marker never reached the room for its owner, so "nothing leaked" proves nothing');
  return [check(start, id, problems.length === 0, problems.join('; '))];
}

// ---- api-key ----------------------------------------------------------------

export async function runApiKeyPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const ids = ['api-key-reads', 'api-key-appends-chat'];
  const roster = rosterGate(ctx);
  if (roster) return skipped(ctx, roster);
  const created = await createApiKey(ctx.owner, ctx.orgSlug, `collab-harness ${new Date().toISOString().slice(0, 16)}`);
  if (created.status !== 201 || !created.key || !created.id) {
    return failAll(start, ids, `minting a key answered ${created.status} ${created.text.slice(0, 160)}`);
  }
  ctx.log(`  ${ctx.owner.name} minted key ${created.id} (${created.key.slice(0, 7)}...)`);
  const key = created.key;
  let reads: Check;
  let appends: Check;
  let revokeProblem: string | null = null;
  try {
    const timeline = await http(`/o/${ctx.orgSlug}/incidents/${ctx.incidentId}/events`, { token: key });
    const rows = Array.isArray(timeline.json) ? (timeline.json as TimelineEvent[]) : [];
    const readOk = timeline.status === 200 && rows.some((e) => e.type === 'incident.opened');
    ctx.log(`  key GET /events -> ${timeline.status} (${rows.length} rows)`);
    reads = check(start, ids[0], readOk, `reading the timeline with the key answered ${timeline.status}${timeline.status === 200 ? ' without incident.opened' : ` ${timeline.text.slice(0, 120)}`}`);

    const m = marker('apikey');
    const post = await postEvent(key, ctx.orgSlug, ctx.incidentId, 'chat.message', { text: `${m} posted with a personal API key, safe to ignore`, actorType: 'human' });
    const visible = post.status >= 200 && post.status < 300 && (await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId)).some((e) => e.type === 'chat.message' && textOf(e).includes(m));
    ctx.log(`  key POST chat.message -> ${post.status}, ${visible ? 'visible on the timeline' : 'NOT visible'}`);
    appends = check(start, ids[1], visible, `appending with the key answered ${post.status}${post.status >= 200 && post.status < 300 ? ' but the row is not on the timeline' : ` ${post.text.slice(0, 120)}`}`, { seq: post.seq });
  } finally {
    const revoked = await revokeApiKey(ctx.owner, ctx.orgSlug, created.id);
    // A revoked key must stop working at once; a key that still reads is a leaked credential.
    const after = await http(`/o/${ctx.orgSlug}/incidents/${ctx.incidentId}/events`, { token: key });
    ctx.log(`  key revoked -> ${revoked.status}; the key then reads -> ${after.status}`);
    if (revoked.status !== 204) revokeProblem = `revoking the key answered ${revoked.status}: the key is left active`;
    else if (after.status !== 401) revokeProblem = `the revoked key still answers ${after.status}`;
  }
  if (revokeProblem) appends = check(start, ids[1], false, `${appends!.shortfall ? `${appends!.shortfall}; ` : ''}${revokeProblem}`, { genuine: false });
  return [reads!, appends!];
}

// ---- handoff-brief ----------------------------------------------------------

export async function runHandoffBriefPlay(ctx: CollabContext): Promise<PersonaPlayResult> {
  const start = Date.now();
  const id = 'catch-up-names-admitted';
  const setup = gatedSetup(ctx);
  if (typeof setup === 'string') return { checks: skipped(ctx, setup) };
  const { who, publisher } = setup;
  if (!(await ensureAdminAdmitOn(ctx))) return { checks: failAll(start, [id], 'direct admission is switched off for the org and could not be switched on') };

  const admittedFinding = await stageFinding(ctx, publisher, 'handoffadmitted');
  if (typeof admittedFinding === 'string') return { checks: failAll(start, [id], admittedFinding) };
  const stagedFinding = await stageFinding(ctx, publisher, 'handoffstaged');
  if (typeof stagedFinding === 'string') return { checks: failAll(start, [id], stagedFinding) };

  const decided = await tryAdminAdmit(ctx.owner, ctx.orgSlug, ctx.incidentId, admittedFinding.claimSeq, `persona play: the owner admits ${admittedFinding.marker}`);
  if (decided.status !== 202) return { checks: failAll(start, [id], `the owner's admit answered ${decided.status} ${decided.text.slice(0, 120)}`) };
  if (!(await waitForAdmitted(ctx, admittedFinding.claimSeq)).value) return { checks: failAll(start, [id], `claim ${admittedFinding.claimSeq} was not admitted within 15s`) };

  // The brief as a responder other than the author reads it.
  const reader = who.responders.find((r) => r !== publisher.investigator) ?? publisher.investigator;
  let verdict: CatchUpVerdict = catchUpVerdict(null, admittedFinding.marker, stagedFinding.marker);
  let status = 0;
  await poll(
    async () => {
      const res = await readCatchUp(reader.accessToken, ctx.orgSlug, ctx.incidentId);
      status = res.status;
      verdict = catchUpVerdict(res.json as CatchUpLike | null, admittedFinding.marker, stagedFinding.marker);
      return verdict.ok ? true : null;
    },
    Math.min(ctx.observeTimeoutMs, 15_000),
    1_500,
  );
  // Read after the brief was judged, so "nothing to contrast" is about the brief that was
  // read and not about a moment before it.
  const stillWaiting = await stillStaged(ctx, stagedFinding.claimSeq);
  ctx.log(`  catch-up as ${reader.name} -> ${status}; admitted finding in [${verdict.admittedIn.join(', ')}], staged finding in [${verdict.stagedIn.join(', ')}]`);
  const problems: string[] = [];
  if (status !== 200) problems.push(`the catch-up route answered ${status}`);
  if (verdict.shortfall) problems.push(verdict.shortfall);
  // The second half only means something while the finding really is unadmitted.
  if (!stillWaiting) problems.push('the finding meant to stay staged was admitted, so there is nothing to contrast');
  return {
    checks: [check(start, id, problems.length === 0, problems.join('; '), { seq: admittedFinding.claimSeq })],
    admitted: [admittedFinding.marker],
    staged: stillWaiting ? [stagedFinding.marker] : [],
  };
}

// ---- dedup-folds ------------------------------------------------------------

/** Re-fire the scenario that opened this room while the room is open: alert dedup
 * (#2168) must fold it into this room. The play asserts that the second fire answers
 * this incident, that no new incident appears and that the room's timeline grows. A
 * folded fire starts no run: core-api starts Beacon on a trigger only for a newly
 * opened incident, and only under DIAGNOSIS_AUTOSTART (off by default), so the shared
 * Ollama is not touched. Only with `--scenario`: a room declared through the API has
 * no alert to fire again. */
export async function runDedupFoldsPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const id = 'second-fire-folds-into-open-room';
  if (!ctx.scenarioKey) return skipped(ctx, 'only with --scenario: a room declared through the API has no alert to fire again');
  const { materializeScenario } = await import('./scenario');
  const { knownIncidentIds } = await import('../terminal/room');
  const before = await knownIncidentIds(ctx.owner, ctx.orgSlug);
  const rowsBefore = (await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId)).length;
  const again = await materializeScenario(ctx.owner, ctx.orgSlug, ctx.scenarioKey, ctx.log);
  const after = await knownIncidentIds(ctx.owner, ctx.orgSlug);
  const rowsAfter = (await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId)).length;
  const opened = [...after].filter((x) => !before.has(x));
  ctx.log(`  second fire -> incident ${again.incidentId}; new incidents: ${opened.length}; timeline ${rowsBefore} -> ${rowsAfter} rows`);
  const problems: string[] = [];
  if (again.incidentId !== ctx.incidentId) problems.push(`the second fire answered incident ${again.incidentId}, not the open room ${ctx.incidentId}`);
  if (opened.length) problems.push(`${opened.length} new incident(s) appeared: ${opened.join(', ')}`);
  if (rowsAfter <= rowsBefore) problems.push('the open room recorded nothing for the repeat (timeline did not grow)');
  return [check(start, id, problems.length === 0, problems.join('; '))];
}

// ---- lifecycle --------------------------------------------------------------

/** After `--end=resolve`: the learning pass wrote a review and the postmortem
 * holds what was admitted. `closeSeq` is the seq of this run's resolve. */
export async function runLifecyclePlay(ctx: CollabContext, needles: { admitted: string[]; staged: string[] }, closeSeq: number | null): Promise<Check[]> {
  const start = Date.now();
  const ids = ['learning-pass-wrote', 'postmortem-present'];
  if (needles.admitted.length === 0) return skipped(ctx, 'no play left a finding admitted, so there is nothing for the pass to learn or the record to establish');
  const base = `/o/${ctx.orgSlug}/incidents/${ctx.incidentId}`;

  let body: LearningLike | null = null;
  let verdict: LearningVerdict = learningVerdict(null, closeSeq, needles.staged);
  await poll(
    async () => {
      const res = await http(`${base}/learning`, { token: ctx.owner.accessToken });
      body = res.status === 200 ? (res.json as LearningLike | null) : null;
      verdict = learningVerdict(body, closeSeq, needles.staged);
      return verdict.settled ? true : null;
    },
    ctx.observeTimeoutMs,
    2_000,
  );
  if (verdict.disabled) return skipped(ctx, 'learning is disabled for this core-api (ORG_LEARNING_ENABLED=false)');
  ctx.log(`  learning: status ${String((body as LearningLike | null)?.status ?? 'unreadable')}${verdict.generatedBy ? `, generated by ${verdict.generatedBy}` : ''}`);
  const learning = check(start, ids[0], verdict.ok, verdict.shortfall ?? `learning ${verdict.settled ? 'settled badly' : `still pending after ${ctx.observeTimeoutMs}ms (a model draft can take two minutes: raise --observe-timeout)`}`);

  const record = await http(`${base}/postmortem`, { token: ctx.owner.accessToken });
  const judged = postmortemVerdict(record.status === 200 ? (record.json as RecordLike | null) : null, needles.admitted, needles.staged);
  ctx.log(`  postmortem: ${record.status}, ${((record.json as RecordLike | null)?.establishedFindings ?? []).length} established finding(s)`);
  const postmortem = check(start, ids[1], record.status === 200 && judged.ok, record.status === 200 ? judged.shortfall : `the postmortem answered ${record.status}`);
  return [learning, postmortem];
}
