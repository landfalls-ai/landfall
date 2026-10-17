// follow-ups.service.ts: incident follow-ups and the Jira ticket trace
// (specs/20261017-120818-jira-follow-ups, research R1 to R4 and the binding
// senior design review table).
//
// TRUTH is the incident timeline: every change is a `followup.*` event, folded
// by `projectFollowUps` (@landfall/follow-ups). Those types are server-only, so
// this service is their only writer. A human change is appended through
// `IncidentsService.appendEvent` as the session member, with the member's
// display name resolved HERE and written into the payload (review finding 7):
// `appendEvent` stamps names only on human-only types.
//
// `incident_follow_ups` is a projection for the reads that cross incidents (the
// status sweep, the related-incident card). After every append the incident's
// rows are upserted from the re-folded timeline, advancing only (`last_seq`,
// review finding 6); `rebuildFollowUpProjection` recomputes them. Never truth.
//
// THE JIRA PUSH (research R4, review findings 1, 2, 4, 5, 11): a comms message
// to `jira:create:<PROJECT>:<followUpId>`, drafted at most once per attempt
// (`followup:<id>:jira:<attempt>`), APPROVED BY THE MEMBER WHO CLICKED and sent
// through the one comms gate. No rule or standing approval can open a Jira
// channel (`isHumanOnlyChannel`), and nothing here pushes on its own: the sweep
// only ever reads, and reconciles what a member's push already did.
// At most one issue per follow-up:
//  - concurrent clicks race on the draft key; the loser reports in-progress;
//  - a draft that never settled is recorded as interrupted after the grace, so
//    the attempt counter moves on deterministically;
//  - every issue carries the label `landfall-fu-<id>`, and any attempt after the
//    first searches for it before creating, so a crash after Jira's POST links
//    the issue it made instead of making another;
//  - a link is written only from a real (not simulated) send whose key has
//    Jira's shape, and its URL is always `<configured site>/browse/<key>`.
import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import { AppConfigService } from '@landfall/config';
import { sanitizeDisplayName } from '@landfall/edge-consolidation';
import { encodeJiraTarget, formatJiraIssueBody, reduceMessage } from '@landfall/comms';
import {
  candidateDismissedEvent,
  createdEvent,
  deriveCandidates,
  externalStatusEvent,
  externalUnavailableEvent,
  FOLLOW_UP_PROJECTION_DESCRIPTION_MAX,
  FOLLOW_UP_SYNC_ACTOR,
  followUpLabel,
  isCandidateKey,
  JIRA_ISSUE_KEY_RE,
  jiraPushKey,
  jiraPushKeyPrefix,
  linkedEvent,
  projectFollowUps,
  sanitizeDescription,
  updatedEvent,
  type BuiltFollowUpEvent,
  type ExternalStatusCategory,
  type ExternalUnavailableReason,
  type FollowUpEvent,
  type FollowUpStatus,
  type FollowUpView,
} from '@landfall/follow-ups';
import type {
  CreateFollowUp,
  FollowUpCandidateDto,
  FollowUpList,
  FollowUpPushBlockedReason,
  FollowUpPushResult,
  FollowUpViewDto,
  TimelineEvent,
  UpdateFollowUp,
} from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { isSyntheticTimeline } from '../incidents/incident-events';
import { CommsService } from '../comms/comms.service';
import { IN_FLIGHT_GRACE_MS, nextSeqOf, toCommsEvents } from '../comms/draft-once';
import { IntegrationsService } from '../integrations/integrations.service';

/** A push that cannot proceed: 409 with a reason the UI can show. */
export class FollowUpPushConflict extends HttpException {
  constructor(reason: 'already-linked' | 'push-not-allowed', detail?: string) {
    super({ reason, ...(detail ? { detail } : {}) }, HttpStatus.CONFLICT);
  }
}

/** Jira refused or failed: 502 with the reason. */
export class FollowUpPushFailed extends HttpException {
  constructor(reason: string) {
    super({ reason }, HttpStatus.BAD_GATEWAY);
  }
}

interface JiraAttempt {
  attempt: number;
  draft: TimelineEvent;
  messageId: string;
  state: 'sent' | 'failed' | 'unsettled';
  simulated?: boolean;
  output?: string;
  reason?: string;
}

const MAX_APPEND_ATTEMPTS = 6;

function toFollowUpEvents(tl: readonly TimelineEvent[]): FollowUpEvent[] {
  return tl.map((e) => ({
    seq: e.seq,
    type: e.type ?? '',
    actorType: e.actorType ?? undefined,
    actorId: e.actorId ?? undefined,
    occurredAt: e.occurredAt ?? undefined,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  }));
}

/** Every Jira push attempt of one follow-up, oldest first, with what its message came to. */
export function jiraAttempts(tl: readonly TimelineEvent[], followUpId: string): JiraAttempt[] {
  const prefix = jiraPushKeyPrefix(followUpId);
  const comms = toCommsEvents(tl);
  const out: JiraAttempt[] = [];
  for (const e of tl) {
    if (e.type !== 'comms.message.drafted') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const key = typeof p['idempotencyKey'] === 'string' ? p['idempotencyKey'] : '';
    if (!key.startsWith(prefix)) continue;
    const attempt = Number(key.slice(prefix.length));
    if (!Number.isInteger(attempt) || attempt < 1) continue;
    const messageId = String(p['messageId'] ?? '');
    const m = reduceMessage(messageId, comms);
    out.push({
      attempt,
      draft: e,
      messageId,
      state: m?.status === 'sent' ? 'sent' : m?.status === 'failed' ? 'failed' : 'unsettled',
      ...(m?.status === 'sent' ? { simulated: Boolean(m.simulated), output: m.result?.output } : {}),
      ...(m?.status === 'failed' ? { reason: m.result?.error ?? 'failed' } : {}),
    });
  }
  return out.sort((a, b) => a.attempt - b.attempt);
}

/** The issue key a send created, only from a REAL send with a Jira-shaped key (review finding 2). */
export function linkableKey(a: Pick<JiraAttempt, 'state' | 'simulated' | 'output'>): string | undefined {
  if (a.state !== 'sent' || a.simulated !== false || !a.output) return undefined;
  try {
    const parsed = JSON.parse(a.output) as { key?: unknown };
    return typeof parsed.key === 'string' && JIRA_ISSUE_KEY_RE.test(parsed.key) ? parsed.key : undefined;
  } catch {
    return undefined;
  }
}

@Injectable()
export class FollowUpsService {
  private readonly logger = new Logger(FollowUpsService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly comms: CommsService,
    private readonly integrations: IntegrationsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  // ---- reads ----

  /** The postmortem section's read. Writes nothing (review finding 11). */
  async list(slug: string, incidentId: string): Promise<FollowUpList> {
    const tenantId = await this.tenantOf(slug, incidentId);
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const events = toFollowUpEvents(tl);
    const views = projectFollowUps(events);
    const [improvements, jira, members, checked] = await Promise.all([
      this.improvementsFor(tenantId, incidentId),
      this.integrations.jiraStatus(tenantId),
      this.activeMemberIds(tenantId, views.map((v) => v.ownerUserId).filter((id): id is string => Boolean(id))),
      this.projectionCheckedAt(tenantId, incidentId),
    ]);
    const synthetic = isSyntheticTimeline(tl);
    const pushBlockedReason: FollowUpPushBlockedReason | undefined = synthetic
      ? 'practice-room'
      : !jira.connected
        ? 'not-connected'
        : !jira.writeEnabled
          ? 'write-disabled'
          : undefined;
    return {
      followUps: views.map((v) => this.toDto(v, tl, members, checked.get(v.followUpId))),
      candidates: deriveCandidates(events, improvements) as FollowUpCandidateDto[],
      jira,
      pushAllowed: !pushBlockedReason,
      ...(pushBlockedReason ? { pushBlockedReason } : {}),
    };
  }

  private toDto(v: FollowUpView, tl: readonly TimelineEvent[], members: Set<string>, projectionCheckedAt?: Date | null): FollowUpViewDto {
    const { lastSeq: _lastSeq, ...rest } = v;
    let external = v.external;
    // The sweep refreshes the projection's checked time on a read that changed
    // nothing (no event for an unchanged status); show the newer of the two.
    if (external && projectionCheckedAt && projectionCheckedAt.getTime() > Date.parse(external.checkedAt || '')) {
      external = { ...external, checkedAt: projectionCheckedAt.toISOString() };
    }
    let push: FollowUpViewDto['push'];
    if (!v.link) {
      const latest = jiraAttempts(tl, v.followUpId).pop();
      if (latest?.state === 'unsettled' || (latest && linkableKey(latest))) push = { state: 'in-progress' };
      else if (latest?.state === 'failed') push = { state: 'failed', reason: latest.reason };
    }
    return {
      ...rest,
      ...(external ? { external } : {}),
      ...(v.ownerUserId ? { ownerIsMember: members.has(v.ownerUserId) } : {}),
      ...(push ? { push } : {}),
    } as FollowUpViewDto;
  }

  // ---- human writes ----

  async create(slug: string, incidentId: string, userId: string, body: CreateFollowUp): Promise<FollowUpViewDto> {
    const description = sanitizeDescription(body.description);
    if (!description) throw new BadRequestException('description must be 1 to 2000 characters');
    const tenantId = await this.tenantOf(slug, incidentId);
    const owner = body.ownerUserId ? await this.resolveOwner(tenantId, body.ownerUserId) : undefined;
    const source = body.source ?? { kind: 'manual' as const };
    if (source.kind !== 'manual') {
      // Accepting a candidate: it must be one this incident offers right now.
      const ref = source.ref ?? '';
      if (!isCandidateKey(ref) || !ref.startsWith(`${source.kind}:`)) throw new BadRequestException('source.ref must name a candidate of this incident');
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const offered = deriveCandidates(toFollowUpEvents(tl), await this.improvementsFor(tenantId, incidentId));
      if (!offered.some((c) => c.candidateKey === ref)) throw new ConflictException({ reason: 'candidate-not-offered' });
    }
    const followUpId = randomUUID();
    const displayName = await this.displayNameOf(userId);
    await this.appendHuman(slug, incidentId, userId, () =>
      createdEvent({
        followUpId,
        description,
        ...(owner ? { ownerUserId: owner.userId, ownerName: owner.name } : {}),
        source: source.kind === 'manual' ? { kind: 'manual' } : { kind: source.kind, ref: source.ref },
        displayName,
      }),
    );
    return this.viewAfterWrite(slug, incidentId, tenantId, followUpId);
  }

  async update(slug: string, incidentId: string, userId: string, followUpId: string, body: UpdateFollowUp): Promise<FollowUpViewDto> {
    const tenantId = await this.tenantOf(slug, incidentId);
    const tl = await this.incidents.getTimeline(slug, incidentId);
    if (!projectFollowUps(toFollowUpEvents(tl)).some((f) => f.followUpId === followUpId)) throw new NotFoundException('follow-up not found');
    let description: string | undefined;
    if (body.description !== undefined) {
      description = sanitizeDescription(body.description);
      if (!description) throw new BadRequestException('description must be 1 to 2000 characters');
    }
    let owner: { ownerUserId: string | null; ownerName: string | null } | undefined;
    if (body.ownerUserId === null) owner = { ownerUserId: null, ownerName: null };
    else if (body.ownerUserId !== undefined) {
      const o = await this.resolveOwner(tenantId, body.ownerUserId);
      owner = { ownerUserId: o.userId, ownerName: o.name };
    }
    const displayName = await this.displayNameOf(userId);
    await this.appendHuman(slug, incidentId, userId, () =>
      updatedEvent(followUpId, { ...(description ? { description } : {}), ...(owner ?? {}), ...(body.status ? { status: body.status as FollowUpStatus } : {}) }, displayName),
    );
    return this.viewAfterWrite(slug, incidentId, tenantId, followUpId);
  }

  async dismissCandidate(slug: string, incidentId: string, userId: string, candidateKey: string): Promise<void> {
    if (!isCandidateKey(candidateKey)) throw new NotFoundException('candidate not found');
    const tenantId = await this.tenantOf(slug, incidentId);
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const offered = deriveCandidates(toFollowUpEvents(tl), await this.improvementsFor(tenantId, incidentId));
    if (!offered.some((c) => c.candidateKey === candidateKey)) throw new NotFoundException('candidate not found');
    const displayName = await this.displayNameOf(userId);
    await this.appendHuman(slug, incidentId, userId, () => candidateDismissedEvent(candidateKey, displayName));
  }

  // ---- the Jira push ----

  async pushToJira(slug: string, incidentId: string, followUpId: string, userId: string): Promise<FollowUpPushResult> {
    const tenantId = await this.tenantOf(slug, incidentId);
    const now = new Date();
    let searched = false;
    for (let round = 0; round < 4; round++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (isSyntheticTimeline(tl)) throw new FollowUpPushConflict('push-not-allowed', 'practice-room');
      const fu = projectFollowUps(toFollowUpEvents(tl)).find((f) => f.followUpId === followUpId);
      if (!fu) throw new NotFoundException('follow-up not found');
      if (fu.link) {
        if (round === 0) throw new FollowUpPushConflict('already-linked');
        return { status: 'linked', issueKey: fu.link.issueKey, issueUrl: fu.link.issueUrl };
      }
      const access = await this.integrations.jiraWriteAccessFor(tenantId);
      if (!access.ok) throw new FollowUpPushConflict('push-not-allowed', access.reason);

      // A previous attempt that created an issue but never linked it (a crash
      // between the send and the link): link that one.
      const attempts = jiraAttempts(tl, followUpId);
      const sentEarlier = attempts.find((a) => linkableKey(a));
      if (sentEarlier) {
        const link = await this.link(slug, incidentId, tenantId, followUpId, linkableKey(sentEarlier)!, access.siteUrl, sentEarlier.messageId, { type: 'human', id: userId });
        return { status: 'linked', ...link };
      }

      const latest = attempts[attempts.length - 1];
      const attempt = !latest ? 1 : latest.state === 'unsettled' ? latest.attempt : latest.attempt + 1;

      // Any attempt after the first may follow one that reached Jira and was
      // lost before its result was recorded: find it by its label first
      // (review finding 5). A search that fails stops the push: creating
      // blind could duplicate.
      if (attempt > 1 && !searched) {
        searched = true;
        const conn = await this.integrations.jiraConnectionFor(tenantId);
        if (!conn.ok) throw new FollowUpPushConflict('push-not-allowed', 'not-configured');
        const found = await conn.client.searchByLabel(followUpLabel(followUpId));
        if (!found.ok) throw new FollowUpPushFailed(`could not check Jira for an existing issue: ${found.error}`);
        if (found.issues.length) {
          const link = await this.link(slug, incidentId, tenantId, followUpId, found.issues[0].key, access.siteUrl, latest?.messageId, { type: 'human', id: userId });
          return { status: 'linked', ...link };
        }
      }

      const body = formatJiraIssueBody({
        description: fu.description,
        ...(fu.ownerName ? { ownerName: fu.ownerName } : {}),
        incidentLabel: await this.incidents.getDisplayId(slug, incidentId),
        incidentUrl: this.incidentUrl(slug, incidentId),
      });
      const drafted = await this.comms.draftOnce(slug, incidentId, {
        idempotencyKey: jiraPushKey(followUpId, attempt),
        channel: encodeJiraTarget({ action: 'create', projectKey: access.projectKey, followUpId }),
        body,
        kind: 'jira-create',
        extra: { followUpId },
        actor: { type: 'human', id: userId },
        now,
        inFlightGraceMs: IN_FLIGHT_GRACE_MS,
      });
      if (drafted.status === 'existing') {
        // Another click holds this attempt, or it settled meanwhile: re-read.
        if (drafted.state === 'in-flight' || drafted.state === 'pending') return { status: 'in-progress' };
        continue;
      }
      await this.syncProjection(slug, incidentId, tenantId);

      // The member's OWN approval: a real human click, under their identity.
      await this.comms.approve(slug, incidentId, userId, drafted.messageId, drafted.version);
      const sent = await this.comms.send(slug, incidentId, userId, drafted.messageId);
      if (sent.status !== 'sent') {
        await this.syncProjection(slug, incidentId, tenantId);
        throw new FollowUpPushFailed(sent.reason ?? sent.status);
      }
      const key = linkableKey({ state: 'sent', simulated: sent.simulated, output: sent.output });
      if (!key) {
        await this.syncProjection(slug, incidentId, tenantId);
        throw new FollowUpPushFailed(sent.simulated ? 'the send was simulated; nothing was created in Jira' : 'Jira returned no usable issue key');
      }
      const link = await this.link(slug, incidentId, tenantId, followUpId, key, access.siteUrl, drafted.messageId, { type: 'human', id: userId });
      return { status: 'linked', ...link };
    }
    return { status: 'in-progress' };
  }

  /**
   * The sweep's reconciliation of a push that never settled (task T016): link
   * an issue a real send created, or record a draft past its grace as
   * interrupted. Runs as the sweep's system actor; it never creates anything.
   */
  async reconcilePendingPush(slug: string, incidentId: string, followUpId: string, now: Date = new Date()): Promise<void> {
    const tenantId = await this.tenantOf(slug, incidentId);
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const fu = projectFollowUps(toFollowUpEvents(tl)).find((f) => f.followUpId === followUpId);
    if (fu && !fu.link) {
      const attempts = jiraAttempts(tl, followUpId);
      const sent = attempts.find((a) => linkableKey(a));
      if (sent) {
        const conn = await this.integrations.jiraConnectionFor(tenantId);
        if (conn.ok) await this.link(slug, incidentId, tenantId, followUpId, linkableKey(sent)!, conn.siteUrl, sent.messageId, { type: 'system', id: FOLLOW_UP_SYNC_ACTOR });
        return;
      }
      const latest = attempts[attempts.length - 1];
      if (latest?.state === 'unsettled') {
        const draftedAt = Date.parse(latest.draft.occurredAt ?? '');
        if (Number.isFinite(draftedAt) && now.getTime() - draftedAt >= IN_FLIGHT_GRACE_MS) {
          await this.appendInterrupted(slug, incidentId, latest.messageId, now);
        }
      }
    }
    await this.syncProjection(slug, incidentId, tenantId);
  }

  private async appendInterrupted(slug: string, incidentId: string, messageId: string, now: Date): Promise<void> {
    for (let i = 0; i < MAX_APPEND_ATTEMPTS; i++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const m = reduceMessage(messageId, toCommsEvents(tl));
      if (!m || m.status === 'sent' || m.status === 'failed') return;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: 'comms.message.failed', expectedSeq: nextSeqOf(tl), payload: { messageId, version: m.version, reason: 'interrupted', sentBy: FOLLOW_UP_SYNC_ACTOR, at: now.toISOString() } },
          FOLLOW_UP_SYNC_ACTOR,
        );
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
  }

  /** Append `followup.linked` unless the follow-up is linked already (re-checked
   * inside the conflict loop); returns the link that holds. */
  private async link(
    slug: string,
    incidentId: string,
    tenantId: string,
    followUpId: string,
    issueKey: string,
    siteUrl: string,
    messageId: string | undefined,
    actor: { type: 'human' | 'system'; id: string },
  ): Promise<{ issueKey: string; issueUrl: string }> {
    if (!JIRA_ISSUE_KEY_RE.test(issueKey)) throw new FollowUpPushFailed('Jira returned no usable issue key');
    const issueUrl = `${siteUrl.replace(/\/+$/, '')}/browse/${issueKey}`;
    const displayName = actor.type === 'human' ? await this.displayNameOf(actor.id) : undefined;
    for (let i = 0; i < MAX_APPEND_ATTEMPTS; i++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const fu = projectFollowUps(toFollowUpEvents(tl)).find((f) => f.followUpId === followUpId);
      if (fu?.link) {
        await this.syncProjection(slug, incidentId, tenantId);
        return { issueKey: fu.link.issueKey, issueUrl: fu.link.issueUrl };
      }
      const ev = linkedEvent({ followUpId, issueKey, issueUrl, ...(messageId ? { messageId } : {}), ...(displayName ? { displayName } : {}) });
      try {
        const dto = { type: ev.type, expectedSeq: nextSeqOf(tl), payload: ev.payload };
        if (actor.type === 'human') await this.incidents.appendEvent(slug, incidentId, dto, actor.id);
        else await this.incidents.appendSystemEvent(slug, incidentId, dto, actor.id);
        await this.syncProjection(slug, incidentId, tenantId);
        return { issueKey, issueUrl };
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not record the Jira link after retries');
  }

  // ---- the status read-back (the sweep's writes) ----

  /** Append `followup.external_status` only when it differs from the last one
   * on the timeline (research R6), re-checked inside the conflict loop. */
  async recordExternalStatus(
    slug: string,
    incidentId: string,
    followUpId: string,
    status: { issueKey: string; statusName: string; statusCategory: ExternalStatusCategory; checkedAt: string },
  ): Promise<boolean> {
    return this.appendSystemIf(
      slug,
      incidentId,
      followUpId,
      (fu) => !fu.external || fu.external.unavailable !== undefined || fu.external.statusName !== status.statusName || fu.external.statusCategory !== status.statusCategory,
      () => externalStatusEvent({ followUpId, ...status }),
    );
  }

  /** Append `followup.external_unavailable` once per transition into a reason. */
  async recordExternalUnavailable(
    slug: string,
    incidentId: string,
    followUpId: string,
    u: { issueKey: string; reason: ExternalUnavailableReason; checkedAt: string },
  ): Promise<boolean> {
    return this.appendSystemIf(slug, incidentId, followUpId, (fu) => fu.external?.unavailable !== u.reason, () => externalUnavailableEvent({ followUpId, ...u }));
  }

  private async appendSystemIf(
    slug: string,
    incidentId: string,
    followUpId: string,
    changed: (fu: FollowUpView) => boolean,
    build: () => BuiltFollowUpEvent,
  ): Promise<boolean> {
    const tenantId = await this.tenantOf(slug, incidentId);
    for (let i = 0; i < MAX_APPEND_ATTEMPTS; i++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const fu = projectFollowUps(toFollowUpEvents(tl)).find((f) => f.followUpId === followUpId);
      if (!fu || !fu.link || !changed(fu)) {
        await this.syncProjection(slug, incidentId, tenantId);
        return false;
      }
      const ev = build();
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq: nextSeqOf(tl), payload: ev.payload }, FOLLOW_UP_SYNC_ACTOR);
        await this.syncProjection(slug, incidentId, tenantId);
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not record the Jira status after retries');
  }

  /** The sweep read a status that changed nothing: refresh only the
   * projection's checked time (no event for an unchanged status). */
  async touchCheckedAt(tenantId: string, followUpId: string, at: Date): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.incidentFollowUp.updateMany({ where: { tenantId, followUpId }, data: { externalCheckedAt: at } }),
    );
  }

  // ---- the projection ----

  /** Recompute an incident's rows from its timeline, deleting any the fold no
   * longer has (review finding 6). */
  async rebuildFollowUpProjection(slug: string, incidentId: string): Promise<void> {
    const tenantId = await this.tenantOf(slug, incidentId);
    const ids = await this.syncProjection(slug, incidentId, tenantId);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.incidentFollowUp.deleteMany({ where: { tenantId, incidentId, ...(ids.length ? { followUpId: { notIn: ids } } : {}) } }),
    );
  }

  /** Upsert every follow-up of the incident from the re-folded timeline. Only
   * ever advances a row: the update applies when the stored `last_seq` is older. */
  async syncProjection(slug: string, incidentId: string, tenantId: string): Promise<string[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const views = projectFollowUps(toFollowUpEvents(tl));
    if (!views.length) return [];
    const lastSeq = BigInt(Math.max(0, nextSeqOf(tl) - 1));
    await withTenant(this.prisma, tenantId, async (tx) => {
      for (const v of views) {
        const pending = this.pendingSince(tl, v);
        const checkedAt = v.external?.checkedAt && Number.isFinite(Date.parse(v.external.checkedAt)) ? new Date(v.external.checkedAt) : null;
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO "incident_follow_ups" (
            "tenant_id", "incident_id", "follow_up_id", "description", "owner_name", "status",
            "issue_key", "issue_url", "external_category", "external_status_name", "external_checked_at",
            "external_unavailable", "push_pending_since", "last_seq", "updated_at"
          ) VALUES (
            ${tenantId}::uuid, ${incidentId}::uuid, ${v.followUpId}::uuid,
            ${v.description.slice(0, FOLLOW_UP_PROJECTION_DESCRIPTION_MAX)}, ${v.ownerName ?? null}, ${v.status},
            ${v.link?.issueKey ?? null}, ${v.link?.issueUrl ?? null}, ${v.external?.statusCategory ?? null},
            ${v.external?.statusName ?? null}, ${checkedAt}, ${v.external?.unavailable ?? null}, ${pending}, ${lastSeq}, now()
          )
          ON CONFLICT ("tenant_id", "follow_up_id") DO UPDATE SET
            "description" = EXCLUDED."description",
            "owner_name" = EXCLUDED."owner_name",
            "status" = EXCLUDED."status",
            "issue_key" = EXCLUDED."issue_key",
            "issue_url" = EXCLUDED."issue_url",
            "external_category" = EXCLUDED."external_category",
            "external_status_name" = EXCLUDED."external_status_name",
            "external_checked_at" = GREATEST("incident_follow_ups"."external_checked_at", EXCLUDED."external_checked_at"),
            "external_unavailable" = EXCLUDED."external_unavailable",
            "push_pending_since" = EXCLUDED."push_pending_since",
            "last_seq" = EXCLUDED."last_seq",
            "updated_at" = now()
          WHERE "incident_follow_ups"."last_seq" < EXCLUDED."last_seq"`);
      }
    });
    return views.map((v) => v.followUpId);
  }

  /** When an unlinked follow-up's push was drafted and has not settled, or
   * settled into an issue not yet linked: what the sweep reconciles. */
  private pendingSince(tl: readonly TimelineEvent[], v: FollowUpView): Date | null {
    if (v.link) return null;
    const attempts = jiraAttempts(tl, v.followUpId);
    const open = attempts.find((a) => a.state === 'unsettled' || linkableKey(a));
    if (!open) return null;
    const at = Date.parse(open.draft.occurredAt ?? '');
    return Number.isFinite(at) ? new Date(at) : new Date();
  }

  // ---- helpers ----

  /**
   * The organization's tenant id, after checking THIS incident is one of its
   * own with an explicit tenant filter (FR-017). RLS already says so on the
   * application role; this holds on any connection, so another organization's
   * incident is a 404 here whatever binds the session.
   */
  private async tenantOf(slug: string, incidentId: string): Promise<string> {
    const tenantId = await this.incidents.resolveTenantId(slug);
    const incident = await withTenant(this.prisma, tenantId, (tx) => tx.incident.findFirst({ where: { id: incidentId, tenantId }, select: { id: true } }));
    if (!incident) throw new NotFoundException(`Incident not found: ${incidentId}`);
    return tenantId;
  }

  private async viewAfterWrite(slug: string, incidentId: string, tenantId: string, followUpId: string): Promise<FollowUpViewDto> {
    await this.syncProjection(slug, incidentId, tenantId);
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const v = projectFollowUps(toFollowUpEvents(tl)).find((f) => f.followUpId === followUpId);
    if (!v) throw new NotFoundException('follow-up not found');
    const members = await this.activeMemberIds(tenantId, v.ownerUserId ? [v.ownerUserId] : []);
    return this.toDto(v, tl, members);
  }

  /** Append a human-authored follow-up event as `userId`, with OCC retry. */
  private async appendHuman(slug: string, incidentId: string, userId: string, build: () => BuiltFollowUpEvent): Promise<void> {
    for (let i = 0; i < MAX_APPEND_ATTEMPTS; i++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const ev = build();
      try {
        await this.incidents.appendEvent(slug, incidentId, { type: ev.type, expectedSeq: nextSeqOf(tl), payload: ev.payload }, userId);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not record the follow-up after retries');
  }

  /** An owner must be an active member of the organization (contracts/http.md: 400 otherwise). */
  private async resolveOwner(tenantId: string, userId: string): Promise<{ userId: string; name: string }> {
    const membership = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findUnique({ where: { tenantId_userId: { tenantId, userId } }, select: { status: true } }),
    ).catch(() => null);
    if (!membership || membership.status !== 'active') throw new BadRequestException('owner must be a member of this organization');
    return { userId, name: (await this.displayNameOf(userId)) ?? 'A member' };
  }

  /** The member's display name, the `CommsService.approverName` lookup. */
  private async displayNameOf(userId: string): Promise<string | undefined> {
    try {
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { displayName: true, email: true } });
      if (!user) return undefined;
      return sanitizeDisplayName(user.displayName) || user.email.split('@')[0] || undefined;
    } catch {
      return undefined;
    }
  }

  private async activeMemberIds(tenantId: string, userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findMany({ where: { tenantId, userId: { in: [...new Set(userIds)] }, status: 'active' }, select: { userId: true } }),
    ).catch(() => [] as Array<{ userId: string }>);
    return new Set(rows.map((r) => r.userId));
  }

  private async improvementsFor(tenantId: string, incidentId: string): Promise<Array<{ id: string; title: string; status: string }>> {
    return withTenant(this.prisma, tenantId, (tx) =>
      tx.improvement.findMany({ where: { tenantId, sourceIncidentId: incidentId }, select: { id: true, title: true, status: true }, orderBy: { createdAt: 'asc' } }),
    ).catch((err: Error) => {
      this.logger.warn(`follow-up candidates: improvements read failed for ${incidentId}: ${err.message}`);
      return [];
    });
  }

  private async projectionCheckedAt(tenantId: string, incidentId: string): Promise<Map<string, Date | null>> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incidentFollowUp.findMany({ where: { tenantId, incidentId }, select: { followUpId: true, externalCheckedAt: true } }),
    ).catch(() => [] as Array<{ followUpId: string; externalCheckedAt: Date | null }>);
    return new Map(rows.map((r) => [r.followUpId, r.externalCheckedAt]));
  }

  private incidentUrl(slug: string, incidentId: string): string {
    return `${this.config.webBaseUrl.replace(/\/$/, '')}/o/${slug}/incidents/${incidentId}`;
  }
}
