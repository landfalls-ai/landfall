#!/usr/bin/env node
// collab/index.ts — the multi-investigator collaboration harness.
//
//   pnpm nx run diagnosis-agent:collab-harness -- --users=3 --agents-per-user=1
//
// One organization, N real members, N×M real `landfall serve` agents joined to
// ONE war room, each attributed to its own human, driven through choreographed
// plays that assert what crosses between them and measure how fast. No model
// anywhere in the fleet: a run takes about a minute, needs no Ollama, and is
// safe to repeat. `--keep` leaves the fleet joined afterwards so the same room
// can be opened in the browser and poked by hand.
//
// Flags:
//   --users=N             members in the org (default 3; the starter plan has no member limit).
//                         With --users-file and no --users, every entry of the file is used;
//                         --users=N takes its first N entries
//   --agents-per-user=M   agents per member (default 1)
//   --org=<slug>          organization slug (default collab-harness)
//   --users-file=<path>   JSON [{email, name?, password?, role?, org?}]. `role` is owner|admin|
//                         responder|viewer|billing_admin (default responder; the first entry
//                         must be owner or admin and defaults to owner). `org` is the slug of a
//                         SECOND organization that user owns: they are not invited into the
//                         harness org, get no agent, and are handed to the plays as `outsiders`.
//                         `password` may be left out (a committed file holds no secret): the
//                         local harness password is derived and the user registered when the
//                         login fails; give it for users that already exist elsewhere, which is
//                         required against a remote deployment (invites need MailHog).
//                         See personas.json for the owner / admin / responders / viewer / outsider set
//   --incident=<id>       join an existing incident instead of creating one
//   --title=<text>        title for a created incident
//   --scenario=<key>      create the incident from a @landfall/simulation scenario
//                         through the real ingest trigger (LocalStack) instead
//   --join=link|token     how agents join: a share link minted by their human
//                         (default, the product flow) or the member's session token
//   --observe-timeout=ms  wait budget per observer per play (default 60000)
//   --keep                keep the fleet joined after the plays; Ctrl+C to stop
//   --end=resolve|archive|keep
//                         what the owner does to the room once the plays (and the --keep wait)
//                         are over. archive (default) closes it without feeding the postmortem or
//                         the second brain; resolve closes it and does; keep leaves it open.
//                         An open room folds the next alert of the same scenario into itself, so
//                         a repeated run needs one of the first two. Joining an existing room with
//                         --incident defaults to keep: that room is not the harness's to close
//   --skip=<a,b>          skip plays by id: brief,note,admin,corroborate,artifact,
//                         artifact-content,voice,presence,search,reactions,quiet
//                         (`quiet` is the one play that needs a model behind
//                         core-api and CHAT_REACTION_ALWAYS_REPLY unset/false —
//                         see plays.ts; it runs last of those and can take minutes),
//                         then the persona plays (plays-personas.ts), which run when
//                         the roster has the persona and say why when it does not:
//                         admin-direct-admit,admin-switch,responder-cannot-admit,
//                         human-only-events,tenant-isolation,api-key,handoff-brief,
//                         viewer,viewer-writes (a viewer is read-only since 2026-10-20,
//                         #2408; a red viewer-writes is a regression, do not skip it),
//                         dedup-folds (only with --scenario), and lifecycle (after
//                         --end=resolve)
//
// A run whose roster has a persona (an admin, a viewer or an outsider) holds
// `.runs/collab/.lock-<org>` for its whole run: the persona plays switch an org-wide
// setting, so a second run on the same organization is refused with the holder's pid
// (a dead holder's lock is reclaimed). Runs on other organizations never wait.
//
// Environment: CORE_API_BASE_URL (default http://localhost:3001),
// MAILHOG_API_URL (default http://localhost:8025), WEB_BASE_URL (for the
// printed room link), LANDFALL_BIN (pin a CLI binary; else `landfall` on PATH).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCoreApiHealth, CORE_API_BASE_URL, resolveLandfallCliBin } from '../bootstrap';
import { acquireLock, acquirePidLock, orgLockPath, releaseLock, releasePidLock } from '../lock';
import { allPassed, formatLedger, writeReport, type Check, type Run } from '../report';
import { changeStatus, freshenSessions } from '../terminal/room';
import { ensureFleet, RUNS_DIR, spawnAgent, stopAgents } from './fleet';
import { assertIncidentExists, createIncident, ensureAdmissionGate } from './incident';
import {
  hasPersonaRoster,
  pickPersonas,
  readAdminAdmitSetting,
  restoreAdminAdmitSetting,
  runAdminDirectAdmitPlay,
  runAdminSwitchPlay,
  runApiKeyPlay,
  runDedupFoldsPlay,
  runHandoffBriefPlay,
  runHumanOnlyEventsPlay,
  runLifecyclePlay,
  runResponderCannotAdmitPlay,
  runTenantIsolationPlay,
  runViewerReadsPlay,
  runViewerWritesPlay,
  type PersonaPlayResult,
} from './plays-personas';
import {
  runArtifactContentPlay,
  runArtifactHandoffPlay,
  runBeaconQuietPlay,
  runGatedFindingPlay,
  runReactionsVisiblePlay,
  runVoiceTranscriptPlay,
  runJoinBriefPlay,
  runNoteBroadcastPlay,
  runPresencePlay,
  runSearchPlay,
} from './plays';
import { buildTelemetry, formatTelemetry } from './telemetry';
import { parseEndMode, type AgentHandle, type CollabContext } from './types';

function flag(args: string[], name: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const idx = args.indexOf(name);
  return idx >= 0 && !args[idx + 1]?.startsWith('--') ? args[idx + 1] : undefined;
}

function intFlag(args: string[], name: string, fallback: number): number {
  const raw = flag(args, name);
  if (raw === undefined) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) throw new Error(`${name} must be a positive integer, got "${raw}"`);
  return n;
}

async function isolated(checkId: string, fn: () => Promise<Check[]>): Promise<Check[]> {
  const start = Date.now();
  try {
    return await fn();
  } catch (err) {
    return [
      {
        id: checkId,
        verdict: 'fail',
        evidence: {},
        shortfall: `uncaught exception: ${String(err instanceof Error ? err.stack ?? err.message : err)}`,
        durationMs: Date.now() - start,
        genuineEvidence: false,
      },
    ];
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const usersFile = flag(args, '--users-file');
  // A users file is meant to run whole: without --users every entry is used.
  const users = usersFile && flag(args, '--users') === undefined ? undefined : intFlag(args, '--users', 3);
  const agentsPerUser = intFlag(args, '--agents-per-user', 1);
  const orgSlug = flag(args, '--org') ?? 'collab-harness';
  const existingIncident = flag(args, '--incident');
  const end = parseEndMode(flag(args, '--end'), existingIncident ? 'keep' : 'archive');
  const scenarioKey = flag(args, '--scenario');
  const joinMode = (flag(args, '--join') ?? 'link') as 'link' | 'token';
  if (joinMode !== 'link' && joinMode !== 'token') throw new Error(`--join must be link or token, got "${joinMode}"`);
  const observeTimeoutMs = intFlag(args, '--observe-timeout', 60_000);
  const keep = args.includes('--keep');
  const skip = new Set((flag(args, '--skip') ?? '').split(',').filter(Boolean));

  const runId = `collab-${Date.now()}`;
  const runDir = join(RUNS_DIR, runId);
  mkdirSync(runDir, { recursive: true });
  const logPath = join(runDir, 'run.log');
  const log = (line: string): void => {
    const stamped = `${new Date().toISOString()} ${line}`;
    process.stdout.write(`${stamped}\n`);
    try {
      writeFileSync(logPath, `${stamped}\n`, { flag: 'a' });
    } catch {
      /* best effort */
    }
  };

  // Preflight: the API and the CLI. No Ollama, no .env introspection — this
  // harness never runs a model. The scenario path shares the diagnosis-agent
  // lock because the trigger it fires will start Beacon on the same Ollama.
  await checkCoreApiHealth();
  const bin = resolveLandfallCliBin();
  log(`core-api ${CORE_API_BASE_URL}; landfall binary ${bin}; run ${runId}`);
  if (scenarioKey) acquireLock();

  const { members: investigators, outsiders } = await ensureFleet({ count: users, orgSlug, orgName: 'Collab Harness', usersFile, log });
  const owner = investigators[0];
  log(
    `people: ${investigators.map((i) => `${i.name} ${i.role}`).join(', ')}` +
      (outsiders.length ? `; outside ${orgSlug}: ${outsiders.map((o) => `${o.name} ${o.role} of ${o.org}`).join(', ')}` : ''),
  );

  // One persona run per organization: admin-switch flips the org-wide direct-admit setting for
  // about 100 ms, so a concurrent run on the same org would get spurious 409s. A default-roster
  // run touches no org-wide state and takes nothing. Released in the finally and, for a throw
  // before it, on exit.
  const personaRun = hasPersonaRoster(pickPersonas({ owner, investigators, outsiders }));
  const orgLock = personaRun ? orgLockPath(orgSlug) : null;
  if (orgLock) {
    acquirePidLock(
      orgLock,
      (holder) =>
        `another collab-harness run is already using organization ${orgSlug} (pid ${holder.pid}, started ${holder.startedAt}): its persona plays switch the org-wide ` +
        `direct-admit setting, so a second run would get spurious 409s. Wait for it to finish, or if you are sure it is dead, remove ${orgLock}.`,
    );
    process.on('exit', () => releasePidLock(orgLock));
  }

  const gate = await ensureAdmissionGate(owner, orgSlug, log);

  let incidentId: string;
  let incidentTitle: string;
  if (existingIncident) {
    incidentId = existingIncident;
    incidentTitle = await assertIncidentExists(owner, orgSlug, incidentId);
    log(`joining existing incident ${incidentId}${incidentTitle ? ` ("${incidentTitle}")` : ''}`);
  } else if (scenarioKey) {
    const { materializeScenario } = await import('./scenario');
    const materialized = await materializeScenario(owner, orgSlug, scenarioKey, log);
    incidentId = materialized.incidentId;
    incidentTitle = materialized.title;
  } else {
    incidentTitle = flag(args, '--title') ?? `Collab harness ${new Date().toISOString().slice(0, 16)}`;
    incidentId = await createIncident(owner, orgSlug, incidentTitle);
    log(`created incident ${incidentId} ("${incidentTitle}")`);
  }
  const webBase = (process.env.WEB_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  // The web app's own deep link; /o/<slug>/incidents/<id> lands on the org overview.
  const warRoomUrl = `${webBase}/?warroom=1&slug=${orgSlug}&incident=${incidentId}`;
  log(`war room: ${warRoomUrl}`);

  // The owner closes the room once the run is over, so the next run's alert
  // opens a fresh one instead of being folded into this one (alert dedup).
  // `kept` is also what comes back when the close was refused: the room is open.
  let closedAtSeq: number | null = null;
  const closeRoom = async (): Promise<NonNullable<Run['endedWith']>> => {
    if (end === 'keep') return 'kept';
    const status = end === 'resolve' ? 'resolved' : 'archived';
    const reason = 'collab-harness run complete';
    let seq = await changeStatus(owner, orgSlug, incidentId, status, reason, log);
    if (seq === null) {
      // A session from the cache can expire while the plays run; sign the owner in again once.
      await freshenSessions([owner], orgSlug, log);
      seq = await changeStatus(owner, orgSlug, incidentId, status, reason, log);
    }
    if (seq === null) {
      process.exitCode = 1;
      return 'kept';
    }
    closedAtSeq = seq;
    return status;
  };

  // The fleet: every investigator mints their own link and their agents join.
  // Joins are sequential on purpose: ticket redemption is event-sourced with
  // optimistic concurrency, and six agents redeeming in the same instant made
  // two of them lose every retry and get refused (observed 2026-09-13).
  // A viewer brings no agent: a viewer is read-only since 2026-10-20 (#2408),
  // so minting a share link as one is refused, which `viewer-writes-refused`
  // asserts on purpose. The viewer stays seated as a person for the viewer plays.
  const agents: AgentHandle[] = [];
  try {
    for (const investigator of investigators) {
      if (investigator.role === 'viewer') {
        log(`${investigator.name} (viewer) brings no agent: a viewer cannot mint a share link`);
        continue;
      }
      for (let n = 0; n < agentsPerUser; n += 1) {
        agents.push(await spawnAgent({ investigator, label: `${investigator.name}-${n + 1}`, orgSlug, incidentId, runDir, joinMode, log }));
      }
    }
  } catch (err) {
    await stopAgents(agents);
    await closeRoom().catch(() => undefined);
    throw err;
  }

  const ctx: CollabContext = { orgSlug, incidentId, incidentTitle, owner, investigators, outsiders, agents, gate, deliveries: [], observeTimeoutMs, log, ...(scenarioKey ? { scenarioKey } : {}) };
  const checks: Check[] = [];
  const play = async (id: string, fn: () => Promise<Check[]>): Promise<void> => {
    if (skip.has(id)) {
      log(`=== play ${id}: skipped (--skip)`);
      return;
    }
    log(`=== play ${id}`);
    checks.push(...(await isolated(id, fn)));
  };

  let lifecycleNeeds: { admitted: string[]; staged: string[] } | null = null;
  // The direct-admit setting as the org had it before the persona plays; they may switch it on.
  let adminAdmitBefore: boolean | null = null;
  try {
    await play('brief', () => runJoinBriefPlay(ctx));
    await play('note', () => runNoteBroadcastPlay(ctx));
    let admittedNeedle = '';
    // What the plays left admitted and what they left waiting, for `lifecycle`:
    // after the resolve the record and the learning pass must hold the first and not the second.
    const admittedNeedles = new Set<string>();
    const stagedNeedles = new Set<string>();
    await play('admin', async () => {
      const r = await runGatedFindingPlay(ctx, 'admin');
      admittedNeedle = r.needle;
      if (r.checks.some((c) => c.id === 'finding-admin-admitted' && c.verdict === 'pass')) admittedNeedles.add(r.needle);
      return r.checks;
    });
    if (gate.enforcing) {
      await play('corroborate', async () => {
        const r = await runGatedFindingPlay(ctx, 'corroborate');
        if (r.checks.some((c) => c.id === 'finding-corroborate-admitted' && c.verdict === 'pass')) admittedNeedles.add(r.needle);
        return r.checks;
      });
    } else {
      log('=== play corroborate: skipped (admission gate not enforcing)');
    }
    await play('artifact', () => runArtifactHandoffPlay(ctx));
    await play('artifact-content', () => runArtifactContentPlay(ctx));
    await play('voice', () => runVoiceTranscriptPlay(ctx));
    await play('presence', () => runPresencePlay(ctx));
    if (admittedNeedle) await play('search', () => runSearchPlay(ctx, admittedNeedle));
    // specs/20260921-101054-war-room-chat-context (T036): the room's own
    // conversation. `reactions` is model-free; `quiet` waits out the question
    // grace and then needs Beacon to answer one mention, so it goes last.
    await play('reactions', () => runReactionsVisiblePlay(ctx));
    await play('quiet', () => runBeaconQuietPlay(ctx));

    // The persona plays (plays-personas.ts): what each role may and may not do to
    // this room. After the plays above, before the room is closed. A play whose
    // persona is not in the roster logs why and adds no Check, so the default
    // three-person run is unchanged. The viewer plays come last of the gated ones:
    // a viewer's writes are the ones the product is expected to let through today.
    const persona = (id: string, fn: () => Promise<PersonaPlayResult>): Promise<void> =>
      play(id, async () => {
        const r = await fn();
        for (const n of r.admitted ?? []) admittedNeedles.add(n);
        for (const n of r.staged ?? []) stagedNeedles.add(n);
        return r.checks;
      });
    if (personaRun) adminAdmitBefore = await readAdminAdmitSetting(ctx).catch(() => null);
    await persona('admin-direct-admit', () => runAdminDirectAdmitPlay(ctx));
    await persona('admin-switch', () => runAdminSwitchPlay(ctx));
    await persona('responder-cannot-admit', () => runResponderCannotAdmitPlay(ctx));
    await play('human-only-events', () => runHumanOnlyEventsPlay(ctx));
    await play('tenant-isolation', () => runTenantIsolationPlay(ctx));
    await play('api-key', () => runApiKeyPlay(ctx));
    await persona('handoff-brief', () => runHandoffBriefPlay(ctx));
    await play('viewer', () => runViewerReadsPlay(ctx));
    await persona('viewer-writes', () => runViewerWritesPlay(ctx));
    await play('dedup-folds', () => runDedupFoldsPlay(ctx));
    lifecycleNeeds = { admitted: [...admittedNeedles], staged: [...stagedNeedles] };
  } finally {
    const run: Run = {
      runId,
      orgSlug,
      incidentId,
      scenarioKey: scenarioKey ?? (existingIncident ? 'existing-incident' : 'api-declared'),
      startedAt: new Date(Number(runId.slice('collab-'.length))).toISOString(),
      endedAt: new Date().toISOString(),
      checks,
      participants: [...investigators, ...outsiders].map((inv) => ({
        name: inv.name,
        role: inv.role,
        agents: agents.filter((a) => a.investigator === inv).length,
        ...(inv.org ? { org: inv.org } : {}),
      })),
    };
    // Written before the --keep wait so an interrupted run still leaves its
    // report; written again below once the room has been closed.
    const reportPath = writeReport(run, RUNS_DIR);
    const telemetry = buildTelemetry(agents, ctx.deliveries);
    const telemetryPath = join(runDir, 'telemetry.json');
    writeFileSync(telemetryPath, JSON.stringify({ gate, joinMode, telemetry }, null, 2), 'utf8');

    process.stdout.write(`\n=== checks ===\n${formatLedger(checks)}\n`);
    process.stdout.write(`\n=== telemetry ===\n${formatTelemetry(telemetry)}\n`);
    process.stdout.write(`\nadmission gate: ${gate.enforcing ? 'enforcing' : `NOT enforcing (mode=${gate.mode}, productEnabled=${gate.productEnabled})`}\n`);
    process.stdout.write(`report: ${reportPath}\ntelemetry: ${telemetryPath}\nlog: ${logPath}\n`);
    process.stdout.write(`war room: ${warRoomUrl}\n`);
    for (const a of agents) process.stdout.write(`  ${a.label}: ${a.investigator.email} pid ${a.proc.pid ?? '?'} home ${a.dir}\n`);

    if (!allPassed(run)) process.exitCode = 1;

    // Before the --keep wait, so a room opened by hand finds the org as the run found it.
    await restoreAdminAdmitSetting(ctx, adminAdmitBefore);

    if (keep) {
      process.stdout.write('\n--keep: the fleet stays joined. Open the war room above, then Ctrl+C here to leave.\n');
      await new Promise<void>((resolve) => {
        const stop = (): void => resolve();
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      });
    }
    // Agents leave first so none of them publishes into a room that is closing.
    await stopAgents(agents);
    run.endedWith = await closeRoom();
    // The lifecycle assertions need the room resolved by THIS run (a resolve feeds
    // the learning pass and the postmortem; an archive does not), so they run here,
    // after the close, and join the ledger and the exit code.
    if (!skip.has('lifecycle') && run.endedWith === 'resolved' && lifecycleNeeds) {
      log('=== play lifecycle');
      const lifecycle = await isolated('lifecycle', () => runLifecyclePlay(ctx, lifecycleNeeds!, closedAtSeq));
      checks.push(...lifecycle);
      if (lifecycle.length) process.stdout.write(`\n=== lifecycle (after resolve) ===\n${formatLedger(lifecycle)}\n`);
      if (!allPassed(run)) process.exitCode = 1;
    } else if (!skip.has('lifecycle')) {
      log(`=== play lifecycle: skipped (${run.endedWith === 'resolved' ? 'the plays did not run to the end' : `the room was ${run.endedWith}, not resolved; use --end=resolve`})`);
    } else {
      log('=== play lifecycle: skipped (--skip)');
    }
    run.endedAt = new Date().toISOString();
    writeReport(run, RUNS_DIR);
    process.stdout.write(`room: ${run.endedWith}${end !== 'keep' && run.endedWith === 'kept' ? ` (the ${end} was refused, see the log)` : ''}\n`);
    if (scenarioKey) releaseLock();
    if (orgLock) releasePidLock(orgLock);
  }
}

process.on('exit', releaseLock);

main().catch((error: unknown) => {
  process.stderr.write(`collab-harness failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
