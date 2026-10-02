// practice-runs.service.ts: Demo sandbox (specs/20261002-124029-practice-rooms).
//
// The lifecycle of one demo run: a member starts a scenario, the product builds a
// sandbox for that run, opens a real incident room marked as a demo, starts Beacon,
// and (through `PracticeTickJob`) keeps the simulation live until the run ends.
//
// START IS ASYNCHRONOUS. `start()` inserts the run as `preparing` and returns at
// once; the page polls `status`. Building the sandbox takes seconds to a minute,
// which is too long for a request and must survive the request's connection
// closing. A run still `preparing` after two minutes is failed and cleaned up by
// the tick job, which is also what covers a process that restarted mid-start.
//
// ORDER MATTERS when the room opens, and each step is there for a reason:
//   1. the sandbox is prepared and its state stored;
//   2. the run's AWS connection is created, scoped to a PLACEHOLDER (the run id).
//      It has to exist before the incident does: credential resolution is cached
//      per process for a minute, so a room that existed for even a moment without
//      its connection could have "this incident has none" remembered;
//   3. the incident is created by the trigger core from the scenario's alert, and
//      INSIDE that same transaction the connection is re-pointed at the incident
//      and the run learns its incident id;
//   4. `demo.marked` is appended (server-only; no client can post one), so every
//      containment gate sees a synthetic incident. The seq-0 alert of step 3
//      already carries `synthetic: true`, so the egress gates hold from the
//      room's first event and not only from this one;
//   5. Beacon is launched, and the run becomes `running`.
// Any failure: the run is `failed` with a short plain reason, the sandbox is
// cleaned, the connection's credentials removed, and a room that already exists
// is marked and closed.
//
// A DEMO ROOM STAYS A DEMO ROOM. When a run that opened a room ends or fails, its
// connection row is kept as a tombstone (no secrets, not configured). The
// credential resolver's sandbox-only rule triggers on any scoped row, so nothing
// in that room (Beacon still mid-investigation, a later chat question, an agent on
// the hosted connector) ever resolves to the organization's own connections.
//
// One demo per organization: a partial unique index in migration 0069 is the
// arbiter, and this service checks first so the common case answers without an
// exception. The deployment-wide cap is counted across tenants through a
// SECURITY DEFINER function, because a bare cross-tenant read returns nothing
// under row-level security.
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { AppConfigService } from '@landfall/config';
import { AuditService } from '@landfall/observability';
import { isUndefinedFunction, orgByTenantId, Prisma, PrismaService, withTenant } from '@landfall/persistence';
import type { ConfigStore } from '@landfall/integrations';
import { practice } from '@landfall/simulation';
import type { PracticeCatalogView, PracticeRunView, PracticeStatusView } from '@landfall/contracts';
import { CONFIG_STORE } from '../integrations/config-store.token';
import { roomScopedConnectionId } from '../integrations/secrets-backend.port';
import { IntegrationsService } from '../integrations/integrations.service';
import { IncidentsService } from '../incidents/incidents.service';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';
import { isOpenStatus, isSyntheticTimeline } from '../incidents/incident-events';
import { TriggersService } from '../triggers/triggers.service';
import { normalizeAutomated } from '../triggers/normalize';
import { DiagnosisLauncher } from '../diagnosis/diagnosis-launcher';
import { errorMessage } from '../common/error-message';
import { PracticeEngineService, SANDBOX_SECRET } from './practice-engine.service';
import { engineStateOf, toRunView, type PracticeRunRow } from './practice-view';

/** The system actor on everything this feature appends to a room's timeline. */
export const PRACTICE_ACTOR = 'demo-sandbox';
/** The integration a demo's data source is: the ordinary AWS source, pointed at the sandbox. */
export const PRACTICE_INTEGRATION = 'aws';

/** A run still preparing after this long is failed and cleaned up. */
export const PREPARING_LIMIT_MS = 2 * 60_000;
/** A run nobody has touched (the sandbox or the room) for this long ends by itself. */
export const IDLE_LIMIT_MS = 30 * 60_000;
/** A run ends by itself at this age, whatever is happening in it. */
export const MAX_AGE_MS = 2 * 60 * 60_000;

/** Why a run ended: a member ended it, nobody touched it, it grew too old, or the feature was switched off. */
export type EndReason = 'member' | 'idle' | 'age' | 'disabled';

const ACTIVE_STATES = ['preparing', 'running'];

/** Reasons a person can read. The real error goes to the log, never to the page. */
const FAILURES = {
  sandbox: 'The sandbox could not be built. Try again in a minute.',
  connection: 'The room could not be connected to the sandbox. Try again in a minute.',
  room: 'The room could not be opened. Try again in a minute.',
  slow: 'Building the sandbox took too long. Try again in a minute.',
} as const;

@Injectable()
export class PracticeRunsService {
  private readonly logger = new Logger(PracticeRunsService.name);

  /** Starts still in flight in THIS process, so a test (or a shutdown) can wait for one. Emptied as each settles. */
  private readonly opening = new Map<string, Promise<void>>();
  /** Sandbox cleanups a member's End left running in THIS process. Emptied as each settles. */
  private readonly cleaning = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly incidents: IncidentsService,
    private readonly triggers: TriggersService,
    private readonly integrations: IntegrationsService,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    private readonly diagnosis: DiagnosisLauncher,
    private readonly engine: PracticeEngineService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  // ── Reads ──────────────────────────────────────────────────────────────────

  enabledFor(slug: string): boolean {
    return this.config.practiceEnabledFor(slug);
  }

  /** `GET status`: 200 either way, so the Incidents page can ask without a console error when the feature is off. */
  async status(slug: string, tenantId: string): Promise<PracticeStatusView> {
    if (!this.enabledFor(slug)) return { enabled: false };
    const current = await this.activeRun(tenantId);
    return { enabled: true, current: current ? await this.view(slug, current) : null };
  }

  catalog(): PracticeCatalogView {
    return {
      explanation: [...practice.GENERAL_EXPLANATION],
      scenarios: practice.CATALOG.map((card) => ({ ...card, exercises: [...card.exercises] })),
    };
  }

  async get(slug: string, tenantId: string, runId: string): Promise<PracticeRunView> {
    return this.view(slug, await this.mustFind(tenantId, runId));
  }

  /** The run a room belongs to, ended runs included: the room's guide card reads this. */
  async byIncident(slug: string, tenantId: string, incidentId: string): Promise<PracticeRunView> {
    const run = isUuid(incidentId)
      ? await withTenant(this.prisma, tenantId, (tx) =>
          tx.practiceRun.findFirst({ where: { tenantId, incidentId }, orderBy: { startedAt: 'desc' } }),
        )
      : null;
    if (!run) throw new NotFoundException('This room is not a demo.');
    return this.view(slug, run);
  }

  /** The organization's run in progress, if any. */
  activeRun(tenantId: string): Promise<PracticeRunRow | null> {
    return withTenant(this.prisma, tenantId, (tx) =>
      tx.practiceRun.findFirst({ where: { tenantId, state: { in: ACTIVE_STATES } }, orderBy: { startedAt: 'desc' } }),
    );
  }

  /** Every run in progress for one organization (the tick job's read). */
  activeRuns(tenantId: string): Promise<PracticeRunRow[]> {
    return withTenant(this.prisma, tenantId, (tx) =>
      tx.practiceRun.findMany({ where: { tenantId, state: { in: ACTIVE_STATES } }, orderBy: { startedAt: 'asc' } }),
    );
  }

  private async mustFind(tenantId: string, runId: string): Promise<PracticeRunRow> {
    const run = isUuid(runId)
      ? await withTenant(this.prisma, tenantId, (tx) => tx.practiceRun.findFirst({ where: { id: runId, tenantId } }))
      : null;
    if (!run) throw new NotFoundException('Demo not found.');
    return run;
  }

  private async view(slug: string, run: PracticeRunRow): Promise<PracticeRunView> {
    const [startedByName, incidentDisplayId] = await Promise.all([this.nameOf(run.startedBy), this.displayIdOf(run)]);
    return toRunView(run, {
      slug,
      webBaseUrl: this.config.webBaseUrl,
      startedByName,
      incidentDisplayId,
      access: this.engine.publicAccess(run.sandboxAccountId),
      now: Date.now(),
    });
  }

  /** `users` is a global table; a failed read names nobody rather than failing the view. */
  private async nameOf(userId: string): Promise<string> {
    const user = await this.prisma.user
      .findUnique({ where: { id: userId }, select: { displayName: true, email: true } })
      .catch(() => null);
    return user?.displayName?.trim() || user?.email?.split('@')[0] || 'A member';
  }

  private async displayIdOf(run: PracticeRunRow): Promise<string | null> {
    const incidentId = run.incidentId;
    if (!incidentId) return null;
    try {
      const { incident, org } = await withTenant(this.prisma, run.tenantId, async (tx) => ({
        incident: await tx.incident.findFirst({ where: { id: incidentId, tenantId: run.tenantId }, select: { number: true } }),
        org: await tx.organization.findUnique({ where: { id: run.tenantId }, select: { name: true } }),
      }));
      return incident && org ? formatIncidentDisplayId(org.name, incident.number) : null;
    } catch {
      return null;
    }
  }

  // ── Start ──────────────────────────────────────────────────────────────────

  /**
   * Start a scenario. Returns the run as `preparing`; the sandbox, the room and
   * Beacon follow without the caller waiting. 400 for an unknown or coming-soon
   * scenario, 409 (with the run in progress) when the organization already has a
   * demo, 503 at the deployment's cap.
   */
  async start(slug: string, tenantId: string, userId: string, scenarioKey: string): Promise<PracticeRunView> {
    const scenario = practice.scenarioByKey(scenarioKey);
    const card = practice.cardByKey(scenarioKey);
    if (!card) throw new BadRequestException('Unknown scenario.');
    if (!card.available || !scenario) throw new BadRequestException('This scenario is coming soon and cannot be started yet.');

    const existing = await this.activeRun(tenantId);
    if (existing) throw await this.alreadyRunning(slug, existing);

    if ((await this.countActiveEverywhere()) >= this.config.practiceMaxConcurrent) throw atCapacity();

    const accountId = practice.sandboxAccountId();
    const row = {
      id: randomUUID(),
      tenantId,
      scenarioKey,
      state: 'preparing',
      sandboxAccountId: accountId,
      // Unguessable, and unique to the run: bucket names are global on the sandbox.
      bucket: `demo-${randomBytes(6).toString('hex')}-config`,
      connectionId: roomScopedConnectionId(accountId),
      startedBy: userId,
    };
    let run: PracticeRunRow;
    try {
      run = await withTenant(this.prisma, tenantId, (tx) => tx.practiceRun.create({ data: row }));
    } catch (error) {
      // Two starts raced: the partial unique index let one through.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.activeRun(tenantId);
        if (winner) throw await this.alreadyRunning(slug, winner);
      }
      throw error;
    }

    // The cap is counted, not locked: two organizations can pass the check above in
    // the same instant. Counting again after the insert closes that. A tie costs
    // both their start, which errs on the side the sandbox can carry.
    if ((await this.countActiveEverywhere()) > this.config.practiceMaxConcurrent) {
      await withTenant(this.prisma, tenantId, (tx) => tx.practiceRun.deleteMany({ where: { id: run.id, tenantId, state: 'preparing' } }));
      throw atCapacity();
    }

    await this.record(tenantId, userId, 'practice.run.started', run.id, { scenario: scenarioKey });

    // Not awaited: see the header. `open()` catches everything itself; the `.catch`
    // here is the second line of defence, because nothing else holds this promise
    // and an unhandled rejection would take the process down.
    const opening = this.open(slug, run, scenario)
      .catch((error) => this.logger.error(`demo ${run.id}: its start ended unexpectedly: ${errorMessage(error)}`))
      .finally(() => this.opening.delete(run.id));
    this.opening.set(run.id, opening);

    return this.view(slug, run);
  }

  /**
   * Resolves once nothing this process started for the run is still in flight: its
   * start (opened or failed) and a sandbox cleanup left running by End. Immediately
   * when there is neither.
   */
  async settled(runId: string): Promise<void> {
    await this.opening.get(runId);
    await this.cleaning.get(runId);
  }

  private async alreadyRunning(slug: string, run: PracticeRunRow): Promise<ConflictException> {
    return new ConflictException({ code: 'already-running', current: await this.view(slug, run) });
  }

  /** Runs in progress across every organization. */
  private async countActiveEverywhere(): Promise<number> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ count: number | bigint }>>`
        SELECT landfall_count_active_practice_runs() AS count`;
      return Number(rows[0]?.count ?? 0);
    } catch (error) {
      if (!isUndefinedFunction(error)) throw error;
      // A `db push` schema (local, CI): the migration's function was never created,
      // and there the connection is not under row-level security, so a direct count
      // sees every tenant. Never assumed of a real deployment.
      return this.prisma.practiceRun.count({ where: { state: { in: ACTIVE_STATES } } });
    }
  }

  /** Steps 1 to 5 of the header. Never rejects: every failure ends in `fail()`. */
  private async open(slug: string, run: PracticeRunRow, scenario: practice.AnyPracticeScenario): Promise<void> {
    const tenantId = run.tenantId;
    let step: keyof typeof FAILURES = 'sandbox';
    try {
      // 1. The sandbox.
      const engineState = await this.engine.prepare(scenario, run, Date.now(), randomInt(1, 2 ** 31 - 1));
      if (!(await this.advance(run, { engineState: engineState as unknown as Prisma.InputJsonValue }))) {
        return await this.abandon(slug, { ...run, engineState }, 'the run was ended while its sandbox was being built');
      }

      // 2. The connection, before the incident, scoped to a placeholder.
      step = 'connection';
      const access = this.engine.publicAccess(run.sandboxAccountId);
      await this.integrations.configure(
        slug,
        PRACTICE_INTEGRATION,
        {
          authMode: 'keys',
          region: access.region,
          endpoint: access.endpoint,
          accessKeyId: access.accessKeyId,
          secretAccessKey: SANDBOX_SECRET,
          // Presentational only, like the guided demo's `starter-sandbox`: nothing reads it to resolve credentials.
          provenance: 'demo-sandbox',
        },
        { connectionId: run.connectionId, label: 'Demo sandbox', seededByPlatform: true, scopeIncidentId: run.id },
      );

      // 3. The room, from the scenario's own alert through the real normalizer.
      step = 'room';
      const alert = scenario.alert(engineState, access);
      const normalized = normalizeAutomated(alert.payload);
      const marker = { synthetic: true, scenario: run.scenarioKey, practice: { runId: run.id } };
      const opened = await this.triggers.ingestPractice(
        normalized,
        { id: tenantId, slug },
        async (incidentId, tx) => {
          // The run learns its room ONLY while it is still preparing, and this is
          // the incident's own creation transaction: a run that was ended or
          // reaped in the meantime throws here, the transaction rolls back, and no
          // incident exists. A start can therefore never leave an open room behind
          // a run that is already over.
          const claimed = await tx.practiceRun.updateMany({ where: { id: run.id, tenantId, state: 'preparing' }, data: { incidentId } });
          if (claimed.count !== 1) throw new RunNoLongerPreparing(run.id);
          await tx.integrationConfig.updateMany({
            where: { tenantId, integrationId: PRACTICE_INTEGRATION, connectionId: run.connectionId },
            data: { scopeIncidentId: incidentId },
          });
        },
        // On the seq-0 alert too: the room is a demo from its first event, so
        // nothing woken by that event can send outside the product before step 4.
        marker,
      );
      const incidentId = opened.incidentId;
      const withRoom = { ...run, engineState, incidentId };

      // 4. Marked as a demo, by the server: the marker of record every reader folds.
      await this.appendServerEvent(slug, tenantId, incidentId, 'demo.marked', marker);

      // 5. Running, then Beacon. A demo whose investigation could not be launched is
      // still a demo: people can start one from the room.
      if (!(await this.advance(run, { state: 'running', lastActivityAt: new Date() }))) {
        return await this.abandon(slug, withRoom, 'the run was ended while its room was being opened');
      }
      void this.diagnosis
        .launch(slug, incidentId, run.startedBy, tenantId)
        .catch((e) => this.logger.warn(`demo ${run.id}: Beacon could not be started: ${errorMessage(e)}`));
      this.logger.log(`demo ${run.id} (${run.scenarioKey}) is running in incident ${incidentId}`);
    } catch (error) {
      this.logger.warn(`demo ${run.id} (${run.scenarioKey}) failed while opening (${step}): ${errorMessage(error)}`);
      // Nothing may escape from here: this promise is not awaited by any request,
      // and an unhandled rejection would take the process down.
      try {
        const failed = await this.fail(slug, run.tenantId, run.id, FAILURES[step]);
        // Already over (ended by a member, or reaped as stale) when this start
        // failed: whoever ended it tore down what existed THEN. Undo what this
        // start built since, such as a connection configured after the reaper ran.
        if (!failed) await this.abandon(slug, run, 'the run was already over when its start failed');
      } catch (e) {
        this.logger.warn(`demo ${run.id}: could not clean up after the failed start: ${errorMessage(e)}`);
      }
    }
  }

  /** Move a run that is still `preparing` forward. False when it is no longer preparing (somebody ended it). */
  private async advance(run: PracticeRunRow, data: Prisma.PracticeRunUpdateManyMutationInput): Promise<boolean> {
    const { count } = await withTenant(this.prisma, run.tenantId, (tx) =>
      tx.practiceRun.updateMany({ where: { id: run.id, tenantId: run.tenantId, state: 'preparing' }, data }),
    );
    return count === 1;
  }

  /** The run was ended (or failed) from elsewhere while it was opening: undo what this start built since. */
  private async abandon(slug: string, run: PracticeRunRow, why: string): Promise<void> {
    this.logger.log(`demo ${run.id}: ${why}`);
    const current = await withTenant(this.prisma, run.tenantId, (tx) => tx.practiceRun.findFirst({ where: { id: run.id, tenantId: run.tenantId } }));
    await this.teardown(
      slug,
      {
        ...run,
        ...(current ?? {}),
        // What this start knows that the row may not: the state it prepared, the room it opened.
        engineState: run.engineState ?? current?.engineState ?? null,
        incidentId: run.incidentId ?? current?.incidentId ?? null,
      },
      current?.state === 'failed' ? 'failed' : 'ended',
    );
  }

  // ── Hints ──────────────────────────────────────────────────────────────────

  /** Open the next hint for everyone in the demo. A run with every hint open, or one that is over, is returned as it is. */
  async nextHint(slug: string, tenantId: string, runId: string, userId: string): Promise<PracticeRunView> {
    const run = await this.mustFind(tenantId, runId);
    const total = practice.scenarioByKey(run.scenarioKey)?.hints.length ?? 0;
    if (run.state === 'running' && run.hintsOpened < total) {
      // Guarded on the count it read, so two people asking at once open one hint, not two.
      const { count } = await withTenant(this.prisma, tenantId, (tx) =>
        tx.practiceRun.updateMany({
          where: { id: run.id, tenantId, state: 'running', hintsOpened: run.hintsOpened },
          data: { hintsOpened: run.hintsOpened + 1, lastActivityAt: new Date() },
        }),
      );
      if (count === 1) await this.record(tenantId, userId, 'practice.hint.opened', run.id, { hint: run.hintsOpened + 1, of: total });
    }
    return this.get(slug, tenantId, runId);
  }

  // ── End ────────────────────────────────────────────────────────────────────

  /**
   * A member ends the demo. Ending one that is already over does nothing. The
   * request answers once the run is ended, its connection removed and its room
   * closed; emptying the sandbox (which can take several seconds) goes on behind it.
   */
  async end(slug: string, tenantId: string, runId: string, userId: string): Promise<void> {
    const run = await this.mustFind(tenantId, runId);
    if (await this.endRun(slug, run, 'member', { waitForSandbox: false })) {
      await this.record(tenantId, userId, 'practice.run.ended', run.id, { reason: 'member' });
    }
  }

  /**
   * End a run: the row first (so the organization can start another at once), then
   * the connection, the room and the sandbox. Returns false when the run was
   * already over. The engine state is kept: the debrief is read from it.
   */
  async endRun(slug: string, run: PracticeRunRow, reason: EndReason, opts: { waitForSandbox: boolean } = { waitForSandbox: true }): Promise<boolean> {
    const endedAt = new Date();
    const { count } = await withTenant(this.prisma, run.tenantId, (tx) =>
      tx.practiceRun.updateMany({
        where: { id: run.id, tenantId: run.tenantId, state: { in: ACTIVE_STATES } },
        data: { state: 'ended', endedAt, endReason: reason },
      }),
    );
    if (count !== 1) return false;
    // Read AFTER the state change, for the same reason `fail` does: a start that
    // claimed its room a moment before this run was ended is seen here, so the
    // room is closed and its connection kept as a tombstone. The caller's copy
    // of the engine state wins when it is newer (the tick passes the state it
    // just computed).
    const stored = await withTenant(this.prisma, run.tenantId, (tx) => tx.practiceRun.findFirst({ where: { id: run.id, tenantId: run.tenantId } }));
    await this.teardown(slug, { ...run, incidentId: run.incidentId ?? stored?.incidentId ?? null, engineState: run.engineState ?? stored?.engineState ?? null }, 'ended', opts);
    this.logger.log(`demo ${run.id} ended (${reason})`);
    return true;
  }

  /**
   * Fail a run that is still in progress, with a reason a person can read, and
   * release what it holds (a room it had already opened is marked and closed).
   * False when the run was already over, in which case nothing is touched.
   */
  async fail(slug: string, tenantId: string, runId: string, failure: string): Promise<boolean> {
    const { count } = await withTenant(this.prisma, tenantId, (tx) =>
      tx.practiceRun.updateMany({
        where: { id: runId, tenantId, state: { in: ACTIVE_STATES } },
        data: { state: 'failed', failure, endedAt: new Date(), endReason: 'failed' },
      }),
    );
    if (count !== 1) return false;
    // Read AFTER the state change: the row can no longer gain a room (the room is
    // claimed only while preparing), so what is read here is everything there is.
    const run = await withTenant(this.prisma, tenantId, (tx) => tx.practiceRun.findFirst({ where: { id: runId, tenantId } }));
    if (run) await this.teardown(slug, run, 'failed');
    return true;
  }

  /** A run stuck in `preparing` (a slow sandbox, or a process that restarted mid-start). */
  async failStalePreparing(slug: string, run: PracticeRunRow): Promise<void> {
    await this.fail(slug, run.tenantId, run.id, FAILURES.slow);
  }

  /**
   * Release everything a run holds: its connection's credentials (the row stays as
   * a tombstone when the run had a room, see `releaseConnection`), its room
   * (closed, kept as a record), and the
   * sandbox itself. Each step is best effort and independent, so one that fails
   * does not strand the others; all three are safe to repeat. The sandbox is last
   * because it is the slow one and the only one nobody is waiting to see; a
   * member's End does not wait for it at all.
   */
  private async teardown(slug: string, run: PracticeRunRow, outcome: 'ended' | 'failed', opts: { waitForSandbox: boolean } = { waitForSandbox: true }): Promise<void> {
    try {
      await this.releaseConnection(run);
    } catch (error) {
      this.logger.warn(`demo ${run.id}: its sandbox connection could not be released: ${errorMessage(error)}`);
    }
    if (run.incidentId) {
      await this.closeRoom(slug, run, outcome).catch((error) =>
        this.logger.warn(`demo ${run.id}: its room could not be closed: ${errorMessage(error)}`),
      );
    }
    // `engine.cleanup` never rejects: it logs what it could not remove.
    const cleaning = this.engine.cleanup(practice.scenarioByKey(run.scenarioKey), run, engineStateOf(run));
    if (opts.waitForSandbox) {
      await cleaning;
      return;
    }
    const tracked = cleaning.catch(() => undefined).finally(() => {
      if (this.cleaning.get(run.id) === tracked) this.cleaning.delete(run.id);
    });
    this.cleaning.set(run.id, tracked);
  }

  /**
   * Take the credentials away from the run's connection.
   *
   * A run that opened a room keeps its row as a TOMBSTONE: no secrets, not
   * configured, still scoped to the incident. The resolver's sandbox-only rule
   * triggers on any scoped row, so the room keeps reading nothing but its (now
   * gone) sandbox: Beacon still investigating when a member clicks End, a chat
   * reaction, an agent on the hosted connector, none of them falls through to the
   * organization's own account. Deleting the row is what would let them.
   *
   * A run that never opened a room has nothing to protect, and its row (scoped to
   * the placeholder) is simply removed. Both go through the store, so the secret
   * is deleted with it and this process forgets the connection at once.
   */
  private async releaseConnection(run: PracticeRunRow): Promise<void> {
    if (!run.incidentId) {
      await this.store.remove(run.tenantId, PRACTICE_INTEGRATION, run.connectionId);
      return;
    }
    await this.store.save(run.tenantId, {
      integrationId: PRACTICE_INTEGRATION,
      connectionId: run.connectionId,
      label: 'Demo sandbox (ended)',
      configured: false,
      nonSecrets: { provenance: 'demo-sandbox' },
      secretKeys: [],
      secrets: {},
      configuredAt: new Date().toISOString(),
      scopeIncidentId: run.incidentId,
    });
  }

  /**
   * Close the room and keep it as a record marked demo. It is ARCHIVED, the same
   * generic `status.changed` the guided demo and the provisional sweep use, and not
   * resolved: resolving is a person's statement that an incident was fixed, and it
   * sets off what follows a real resolution. A room people already resolved or
   * closed is left as they left it. A room that somehow exists unmarked (a start
   * that died between opening it and marking it) is marked first.
   */
  private async closeRoom(slug: string, run: PracticeRunRow, outcome: 'ended' | 'failed'): Promise<void> {
    const incidentId = run.incidentId;
    if (!incidentId) return;
    const { incident, markers } = await withTenant(this.prisma, run.tenantId, async (tx) => ({
      incident: await tx.incident.findFirst({ where: { id: incidentId, tenantId: run.tenantId }, select: { status: true } }),
      markers: await tx.timelineEvent.findMany({
        where: { tenantId: run.tenantId, incidentId, type: 'demo.marked' },
        select: { type: true, payload: true },
      }),
    }));
    if (!incident) return;
    if (!isSyntheticTimeline(markers)) {
      await this.appendServerEvent(slug, run.tenantId, incidentId, 'demo.marked', {
        synthetic: true,
        scenario: run.scenarioKey,
        practice: { runId: run.id },
      });
    }
    const status = (incident.status ?? 'open').toLowerCase();
    if (!isOpenStatus(status) || status === 'archived') return;
    await this.appendServerEvent(slug, run.tenantId, incidentId, 'status.changed', {
      status: 'archived',
      reason: outcome === 'failed' ? 'demo-failed' : 'demo-ended',
    });
  }

  /** Append a system event at the head of a room's timeline, retrying when another writer took the seq. */
  private async appendServerEvent(slug: string, tenantId: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const head = await withTenant(this.prisma, tenantId, (tx) =>
        tx.timelineEvent.findFirst({ where: { tenantId, incidentId }, orderBy: { seq: 'desc' }, select: { seq: true } }),
      );
      const expectedSeq = head ? Number(head.seq) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, PRACTICE_ACTOR);
        return;
      } catch (error) {
        if (error instanceof ConflictException) continue;
        throw error;
      }
    }
    throw new ConflictException(`could not append ${type} after retries`);
  }

  // ── Tick ───────────────────────────────────────────────────────────────────

  /**
   * One tick of one running demo (called by `PracticeTickJob`): end it when it is
   * too old, advance the simulation, note whether anybody is still working on it,
   * end it when nobody has for the idle limit. A sandbox that cannot be reached
   * skips the simulation step and loses nothing: the next tick catches up.
   */
  async tickRun(slug: string, run: PracticeRunRow, now: number): Promise<'ticked' | 'ended' | 'skipped'> {
    if (run.state !== 'running') return 'skipped';
    if (now - run.startedAt.getTime() >= MAX_AGE_MS) {
      await this.endRun(slug, run, 'age');
      return 'ended';
    }

    const scenario = practice.scenarioByKey(run.scenarioKey);
    const state = engineStateOf(run);
    let next = state;
    let changed = false;
    if (scenario && state) {
      try {
        next = await this.engine.tick(scenario, run, state, now);
        changed = scenario.changes(next) > scenario.changes(state);
      } catch (error) {
        next = state;
        this.logger.warn(`demo ${run.id}: tick skipped, the sandbox did not answer: ${errorMessage(error)}`);
      }
    }

    // Somebody is still here when the sandbox changed under this tick, or when a
    // person or an agent wrote to the room since the last time anyone was seen.
    const roomActivity = run.incidentId ? await this.lastRoomActivity(run.tenantId, run.incidentId) : null;
    const lastActivityAt = new Date(Math.max(run.lastActivityAt.getTime(), changed ? now : 0, roomActivity?.getTime() ?? 0));

    if (now - lastActivityAt.getTime() >= IDLE_LIMIT_MS) {
      await this.endRun(slug, { ...run, engineState: next }, 'idle');
      return 'ended';
    }

    const solvedAt = run.solvedAt ?? (next?.solvedAt !== undefined ? new Date(next.solvedAt) : null);
    // Guarded on `running`: a run ended while this tick was in flight is not written over.
    await withTenant(this.prisma, run.tenantId, (tx) =>
      tx.practiceRun.updateMany({
        where: { id: run.id, tenantId: run.tenantId, state: 'running' },
        data: {
          ...(next && next !== state ? { engineState: next as unknown as Prisma.InputJsonValue } : {}),
          lastActivityAt,
          ...(solvedAt ? { solvedAt } : {}),
        },
      }),
    );
    return 'ticked';
  }

  /** When a person or an agent last wrote to the room (system events, this feature's own included, do not count). */
  private async lastRoomActivity(tenantId: string, incidentId: string): Promise<Date | null> {
    const last = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.findFirst({
        where: { tenantId, incidentId, actorType: { not: 'system' } },
        orderBy: { seq: 'desc' },
        select: { occurredAt: true },
      }),
    );
    return last?.occurredAt ?? null;
  }

  /** The slug the tick job needs for a tenant it found by id. */
  async slugOf(tenantId: string): Promise<string | null> {
    return (await orgByTenantId(this.prisma, tenantId, { slug: true }))?.slug ?? null;
  }

  // ── Audit ──────────────────────────────────────────────────────────────────

  /** Who started, hinted or ended a demo. Best effort: an audit failure never fails the action. */
  private async record(tenantId: string, userId: string, action: string, runId: string, metadata: Prisma.InputJsonObject): Promise<void> {
    try {
      await this.audit?.record({
        tenantId,
        actorType: 'human',
        actorId: userId,
        action,
        targetType: 'practice_run',
        targetId: runId,
        outcome: 'allowed',
        metadata,
      });
    } catch (error) {
      this.logger.warn(`Failed to audit ${action}: ${errorMessage(error)}`);
    }
  }
}

/** Thrown inside the incident's creation transaction to roll it back: the run it was for is already over. */
class RunNoLongerPreparing extends Error {
  constructor(runId: string) {
    super(`demo ${runId} is no longer preparing`);
  }
}

function atCapacity(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: 'at-capacity' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A malformed id is a 404, never a database error about an invalid uuid. */
function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
