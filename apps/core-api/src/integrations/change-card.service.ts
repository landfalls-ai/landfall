// change-card.service.ts — merges and deploys to mapped repositories as a
// change card (specs/20260921-101054-war-room-chat-context, T055, FR-030,
// research.md R13). A continuous reactor, same role-gated NATS-subscriber
// shape as `chat-reaction.service.ts`/`related-incidents.service.ts`: on
// `agent.run.started` and on `context.attached { kind: 'window' | 'repo' }`,
// for every repository mapped to the incident's entity service (the
// `IntegrationsModule` ConfigStore's `repoMappings`, read the same way
// `room-context.service.ts`'s `repos()` does) OR explicitly attached to the
// room, calls GitHub's commits/pulls list endpoints, filters merged pulls to
// the window, caps both at 20, and appends `changes.observed { repo, window,
// commits[], pulls[], mappingStatus }`.
//
// DEVIATION FROM research.md R13's literal wording, recorded (not silent):
// R13 says this calls `SignalsService.invoke('github', ...)`. That is not
// reachable from a provider registered in `IntegrationsModule` —
// `integrations.module.ts`'s own header already documents, and this file's
// own construction re-confirmed live against `app-module-graph.spec.ts`
// (`forwardRef(() => SignalsModule)` added, the three affected
// `*-app-module-graph.spec.ts` suites failed with "the module at index [n]
// is undefined" — the exact real 3-module cycle SignalsModule →
// TenantSignalsModule → IntegrationsModule → SignalsModule the comment
// describes, not fixable by forwardRef on this one new edge alone), that
// `IntegrationsService is only found by importing the SignalsModule` is not
// achievable without also touching `tenant-signals.module.ts`/
// `signals.module.ts`, outside this task's scope and the same wall
// `github-repo-mapping.service.ts` already hit and documented for the
// identical GitHub-from-IntegrationsModule shape. This file follows THAT
// established, working precedent instead: `GithubAppAuth.installationToken`
// + a direct authenticated `tracedFetch` against the two GitHub REST
// endpoints (mirroring `github-repo-mapping.service.ts`'s own
// `installationRepos()` and `github.plugin.ts`'s `listCommits`/
// `listPullRequests` request shapes verbatim, so the two paths stay
// byte-compatible with what an agent's own `SignalsService`-routed call
// would have produced). The audit trail R13 wanted from `SignalsService`'s
// own `recordInvoke` is preserved directly: one `AuditService.record` per
// repo scan (`github.changes.observed`), not lost, just not routed through
// the door that cannot be reached from here.
//
// OCC CLAIM, keyed on the payload's OWN natural key (repo + window), not a
// separate marker event: `appendIfNew` re-reads the timeline before AND
// after a 409, and skips once a `changes.observed` row for the SAME repo AND
// the SAME `{since, until}` already exists. Two concurrent deliveries of the
// SAME triggering event compute the SAME window (built once per invocation,
// before the retry loop) and correctly collapse to one row; a LATER
// triggering event (a new run, a new window pin) computes a genuinely
// different `until` (open-ended windows always end "now") and so always
// produces a new row — "one per repo per run" and "updates as new changes
// arrive" (FR-030) fall out of the same natural-key check.
//
// Never throws into the caller: every GitHub call is wrapped so a failed
// repo (an unreachable mapping, a stale token, a 404) is logged and skipped,
// never taking the rest of the run's repos down with it.
import { ConflictException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { AuditService } from '@landfall/observability';
import { tracedFetch } from '@landfall/observability';
import { GithubAppAuth, type ConfigStore } from '@landfall/integrations';
import { projectAttachments, type FrameEvent } from '@landfall/context-frame';
import type { ObservedCommit, ObservedPull, RepoMappingStatus } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { isSyntheticTimeline } from '../incidents/incident-events';
import { incidentService, repoRows, type RoomSourceRepo } from '../incidents/room-context.service';
import { CONFIG_STORE } from './config-store.token';

const AGENT_ACTOR = 'system:change-cards';
const CHANGES_OBSERVED_EVENT = 'changes.observed';
const GITHUB_API_BASE = 'https://api.github.com';
/** FR-030: "≤ 20 commits and ≤ 20 merged pulls in the window". */
const MAX_ITEMS = 20;
/** When the incident carries no attached window, the fallback window's span
 * before "now" (research.md R13's own resolution). */
const FALLBACK_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Wildcard subject for every tenant's incident events (streamKey `incident:{id}`). */
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

export interface ChangeWindow {
  since: string;
  until: string;
}

interface RepoTarget {
  owner: string;
  repo: string;
  service?: string;
  status: RepoMappingStatus;
}

/** Case-insensitive `owner/repo` merge, first occurrence wins — so mapped
 * (confirmed/pending) status is preferred over the generic `attached` label
 * when the same repository is both mapped AND explicitly attached. */
export function dedupeRepoTargets(targets: readonly RepoTarget[]): RepoTarget[] {
  const seen = new Map<string, RepoTarget>();
  for (const t of targets) {
    const key = `${t.owner.toLowerCase()}/${t.repo.toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, t);
  }
  return [...seen.values()];
}

/** GitHub's List Commits response, mapped to `ObservedCommitSchema`. Rows
 * missing a sha or a committer date are skipped (never a broken entry). */
export function mapCommits(raw: unknown): ObservedCommit[] {
  if (!Array.isArray(raw)) return [];
  const out: ObservedCommit[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const sha = typeof r['sha'] === 'string' ? r['sha'] : undefined;
    const commitObj = (r['commit'] ?? {}) as Record<string, unknown>;
    const message = typeof commitObj['message'] === 'string' ? commitObj['message'] : '';
    const commitAuthor = (commitObj['author'] ?? {}) as Record<string, unknown>;
    const ghAuthor = (r['author'] ?? {}) as Record<string, unknown>;
    const author = typeof ghAuthor['login'] === 'string' ? ghAuthor['login'] : typeof commitAuthor['name'] === 'string' ? commitAuthor['name'] : undefined;
    const at = typeof commitAuthor['date'] === 'string' ? commitAuthor['date'] : undefined;
    const url = typeof r['html_url'] === 'string' ? r['html_url'] : '';
    if (!sha || !at) continue;
    out.push({ sha, message, ...(author ? { author } : {}), url, at });
  }
  return out;
}

/** GitHub's List Pull Requests response, mapped to `ObservedPullSchema`.
 * `mergedAt` is left absent for a closed-but-not-merged PR — the caller
 * filters on it. */
export function mapPulls(raw: unknown): ObservedPull[] {
  if (!Array.isArray(raw)) return [];
  const out: ObservedPull[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const number = typeof r['number'] === 'number' ? r['number'] : undefined;
    if (number === undefined) continue;
    const title = typeof r['title'] === 'string' ? r['title'] : '';
    const user = (r['user'] ?? {}) as Record<string, unknown>;
    const author = typeof user['login'] === 'string' ? user['login'] : undefined;
    const url = typeof r['html_url'] === 'string' ? r['html_url'] : '';
    const mergedAt = typeof r['merged_at'] === 'string' ? r['merged_at'] : undefined;
    out.push({ number, title, ...(author ? { author } : {}), url, ...(mergedAt ? { mergedAt } : {}) });
  }
  return out;
}

function withinWindow(iso: string, window: ChangeWindow): boolean {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t >= Date.parse(window.since) && t <= Date.parse(window.until);
}

function sameRepoWindow(existingPayload: unknown, repo: { owner: string; repo: string }, window: ChangeWindow): boolean {
  const e = (existingPayload ?? {}) as Record<string, unknown>;
  const er = (e['repo'] ?? {}) as Record<string, unknown>;
  const ew = (e['window'] ?? {}) as Record<string, unknown>;
  return er['owner'] === repo.owner && er['repo'] === repo.repo && ew['since'] === window.since && ew['until'] === window.until;
}

@Injectable()
export class ChangeCardService implements OnModuleInit {
  private readonly logger = new Logger(ChangeCardService.name);
  /** One scan in flight per incident at a time (mirrors every other reactor
   * in this feature). */
  private readonly inFlight = new Set<string>();

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly githubAppAuth: GithubAppAuth,
    private readonly audit: AuditService,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
  ) {}

  async onModuleInit(): Promise<void> {
    // Same role gate as every other NATS-subscribing reactor in this codebase
    // (20260825-service-extraction-roadmap, design-review F14): an ephemeral
    // deliver-new consumer means every subscribing process would scan and
    // append TWICE without this gate.
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('change-card reactor left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`change-card reactor listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`change-card subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  /** Best-effort (throwing would nack + redeliver); never throws to the bus. */
  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      const isRun = event.type === 'agent.run.started';
      const isRepoOrWindowAttach = event.type === 'context.attached' && ['window', 'repo'].includes(String((event.payload as Record<string, unknown> | null)?.['kind'] ?? ''));
      if (!isRun && !isRepoOrWindowAttach) return;

      const incidentId = event.streamKey.slice('incident:'.length);
      if (this.inFlight.has(incidentId)) return;
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      this.inFlight.add(incidentId);
      try {
        await this.observeChanges(slug, incidentId, event.tenantId);
      } finally {
        this.inFlight.delete(incidentId);
      }
    } catch (err) {
      this.logger.warn(`change-card reactor error: ${(err as Error).message}`);
    }
  }

  private async observeChanges(slug: string, incidentId: string, tenantId: string): Promise<void> {
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    // A demo room (specs/20261002-124029-practice-rooms): its system is simulated,
    // so there are no real changes behind it. Reading GitHub with the
    // organization's own installation would write the organization's REAL commits
    // into a room that is not about them. Nothing is read and nothing is appended.
    if (isSyntheticTimeline(timeline)) return;
    const frameEvents = timeline as unknown as FrameEvent[];
    const attachments = projectAttachments(frameEvents);
    const window = this.resolveWindow(attachments, timeline[0]?.occurredAt);
    const service = incidentService(frameEvents);

    const entry = await this.store.get(tenantId, 'github', 'default').catch(() => undefined);
    const nonSecrets = entry?.nonSecrets as { installationId?: string; repoMappings?: unknown } | undefined;
    const installationId = nonSecrets?.installationId;
    const mapped: RepoTarget[] = installationId ? this.mappedRepos(nonSecrets?.repoMappings, service) : [];
    const attached: RepoTarget[] = attachments
      .filter((a) => a.kind === 'repo' && a.ref['owner'] && a.ref['repo'])
      .map((a) => ({ owner: a.ref['owner']!, repo: a.ref['repo']!, status: 'attached' as const }));
    const targets = dedupeRepoTargets([...mapped, ...attached]);
    if (!targets.length) return;
    if (!installationId) {
      this.logger.debug(`change-card scan for incident ${incidentId} has repo targets but no GitHub installationId on record — skipping`);
      return;
    }

    for (const target of targets) {
      await this.observeOne(slug, incidentId, tenantId, installationId, target, window).catch((err: Error) => {
        this.logger.warn(`change-card observe failed for ${target.owner}/${target.repo} on incident ${incidentId}: ${err.message}`);
      });
    }
  }

  /** FR-030's window: the incident's attached window if any, else the
   * incident's opening event time minus two hours, to now. */
  private resolveWindow(attachments: ReturnType<typeof projectAttachments>, openedAt: string | undefined): ChangeWindow {
    const pinned = attachments.find((a) => a.kind === 'window');
    if (pinned?.ref['since'] && pinned.ref['until']) return { since: pinned.ref['since'], until: pinned.ref['until'] };
    const openedMs = openedAt ? Date.parse(openedAt) : NaN;
    const since = new Date((Number.isFinite(openedMs) ? openedMs : Date.now()) - FALLBACK_WINDOW_MS).toISOString();
    return { since, until: new Date().toISOString() };
  }

  /** Repositories mapped to the incident's entity service, via the SAME
   * `repoRows` fold `room-context.service.ts`'s roster read uses — never a
   * second, competing read of `repoMappings`. */
  private mappedRepos(repoMappings: unknown, service: string | undefined): RepoTarget[] {
    const rows: RoomSourceRepo[] = repoRows(repoMappings, service);
    return rows.map((r) => ({ owner: r.owner, repo: r.repo, service: r.service, status: r.status }));
  }

  /**
   * Mirrors `github-repo-mapping.service.ts`'s own installation-token +
   * `tracedFetch` pattern (see this file's header for why — not
   * `SignalsService`/`GithubPlugin`, to avoid the cross-module DI cycle).
   * The two request shapes match `github.plugin.ts`'s `listCommits`/
   * `listPullRequests` dispatch verbatim, so the response shape an agent's
   * own signal call would see is identical to what this reactor parses.
   */
  private async observeOne(slug: string, incidentId: string, tenantId: string, installationId: string, target: RepoTarget, window: ChangeWindow): Promise<void> {
    const token = await this.githubAppAuth.installationToken(installationId);
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };

    const commitsQs = new URLSearchParams({ since: window.since, until: window.until }).toString();
    const [commitsRes, pullsRes] = await Promise.all([
      tracedFetch(`${GITHUB_API_BASE}/repos/${enc(target.owner)}/${enc(target.repo)}/commits?${commitsQs}`, { headers }),
      tracedFetch(`${GITHUB_API_BASE}/repos/${enc(target.owner)}/${enc(target.repo)}/pulls?state=closed&sort=updated`, { headers }),
    ]);
    if (!commitsRes.ok) throw new Error(`GitHub listCommits HTTP ${commitsRes.status} for ${target.owner}/${target.repo}`);
    if (!pullsRes.ok) throw new Error(`GitHub listPullRequests HTTP ${pullsRes.status} for ${target.owner}/${target.repo}`);

    const commits = mapCommits(await commitsRes.json()).slice(0, MAX_ITEMS);
    const pulls = mapPulls(await pullsRes.json())
      .filter((p) => p.mergedAt && withinWindow(p.mergedAt, window))
      .slice(0, MAX_ITEMS);

    const payload = {
      repo: { owner: target.owner, repo: target.repo },
      ...(target.service ? { service: target.service } : {}),
      window,
      commits,
      pulls,
      mappingStatus: target.status,
    };
    const appended = await this.appendIfNew(slug, incidentId, target, window, payload);
    if (!appended) return;

    // The audit trail research.md R13 wanted from a `SignalsService.invoke`
    // call — recorded directly since that door isn't reachable from here
    // (file header). Best-effort, like every semantic audit write in this
    // codebase; the append above already landed regardless.
    await this.audit
      .record({
        tenantId,
        actorType: 'system',
        actorId: AGENT_ACTOR,
        action: 'github.changes.observed',
        targetType: 'incident',
        targetId: incidentId,
        outcome: 'allowed',
        metadata: { owner: target.owner, repo: target.repo, commits: commits.length, pulls: pulls.length, since: window.since, until: window.until },
      })
      .catch(() => undefined);
  }

  /** OCC append keyed on the payload's own (repo, window) — see file header.
   * Returns whether a NEW row was actually appended (false when it was
   * already on record — the audit write above should not repeat either). */
  private async appendIfNew(slug: string, incidentId: string, target: RepoTarget, window: ChangeWindow, payload: Record<string, unknown>): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const dup = tl.some((e) => e.type === CHANGES_OBSERVED_EVENT && sameRepoWindow(e.payload, target, window));
      if (dup) return false;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: CHANGES_OBSERVED_EVENT, expectedSeq, payload }, AGENT_ACTOR);
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read and reassess
        throw e;
      }
    }
    this.logger.warn(`could not append changes.observed for ${target.owner}/${target.repo} on incident ${incidentId} after retries`);
    return false;
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}

function enc(value: string): string {
  return encodeURIComponent(value);
}
