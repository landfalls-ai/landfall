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
//   --users=N             members in the org (default 3; the starter plan has no member limit)
//   --agents-per-user=M   agents per member (default 1)
//   --org=<slug>          organization slug (default collab-harness)
//   --users-file=<path>   JSON [{email,password,name?}] of EXISTING users — required
//                         against a remote deployment (invites need MailHog);
//                         the first entry must own/admin the org
//   --incident=<id>       join an existing incident instead of creating one
//   --title=<text>        title for a created incident
//   --scenario=<key>      create the incident from a @landfall/simulation scenario
//                         through the real ingest trigger (LocalStack) instead
//   --join=link|token     how agents join: a share link minted by their human
//                         (default, the product flow) or the member's session token
//   --observe-timeout=ms  wait budget per observer per play (default 60000)
//   --keep                keep the fleet joined after the plays; Ctrl+C to stop
//   --skip=<a,b>          skip plays by id: brief,note,admin,corroborate,artifact,
//                         artifact-content,voice,presence,search,reactions,quiet
//                         (`quiet` is the one play that needs a model behind
//                         core-api and CHAT_REACTION_ALWAYS_REPLY unset/false —
//                         see plays.ts; it runs last and can take minutes)
//
// Environment: CORE_API_BASE_URL (default http://localhost:3001),
// MAILHOG_API_URL (default http://localhost:8025), WEB_BASE_URL (for the
// printed room link), LANDFALL_BIN (pin a CLI binary; else `landfall` on PATH).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCoreApiHealth, CORE_API_BASE_URL, resolveLandfallCliBin } from '../bootstrap';
import { acquireLock, releaseLock } from '../lock';
import { allPassed, formatLedger, writeReport, type Check, type Run } from '../report';
import { ensureInvestigators, RUNS_DIR, spawnAgent, stopAgents } from './fleet';
import { assertIncidentExists, createIncident, ensureAdmissionGate } from './incident';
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
import type { AgentHandle, CollabContext } from './types';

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
  const users = intFlag(args, '--users', 3);
  const agentsPerUser = intFlag(args, '--agents-per-user', 1);
  const orgSlug = flag(args, '--org') ?? 'collab-harness';
  const usersFile = flag(args, '--users-file');
  const existingIncident = flag(args, '--incident');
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

  const investigators = await ensureInvestigators({ count: users, orgSlug, orgName: 'Collab Harness', usersFile, log });
  const owner = investigators[0];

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
  log(`war room: ${webBase}/o/${orgSlug}/incidents/${incidentId}`);

  // The fleet: every investigator mints their own link and their agents join.
  // Joins are sequential on purpose: ticket redemption is event-sourced with
  // optimistic concurrency, and six agents redeeming in the same instant made
  // two of them lose every retry and get refused (observed 2026-09-13).
  const agents: AgentHandle[] = [];
  try {
    for (const investigator of investigators) {
      for (let n = 0; n < agentsPerUser; n += 1) {
        agents.push(await spawnAgent({ investigator, label: `${investigator.name}-${n + 1}`, orgSlug, incidentId, runDir, joinMode, log }));
      }
    }
  } catch (err) {
    await stopAgents(agents);
    throw err;
  }

  const ctx: CollabContext = { orgSlug, incidentId, incidentTitle, owner, investigators, agents, gate, deliveries: [], observeTimeoutMs, log };
  const checks: Check[] = [];
  const play = async (id: string, fn: () => Promise<Check[]>): Promise<void> => {
    if (skip.has(id)) {
      log(`=== play ${id}: skipped (--skip)`);
      return;
    }
    log(`=== play ${id}`);
    checks.push(...(await isolated(id, fn)));
  };

  try {
    await play('brief', () => runJoinBriefPlay(ctx));
    await play('note', () => runNoteBroadcastPlay(ctx));
    let admittedNeedle = '';
    await play('admin', async () => {
      const r = await runGatedFindingPlay(ctx, 'admin');
      admittedNeedle = r.needle;
      return r.checks;
    });
    if (gate.enforcing) {
      await play('corroborate', async () => (await runGatedFindingPlay(ctx, 'corroborate')).checks);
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
  } finally {
    const run: Run = {
      runId,
      orgSlug,
      incidentId,
      scenarioKey: scenarioKey ?? (existingIncident ? 'existing-incident' : 'api-declared'),
      startedAt: new Date(Number(runId.slice('collab-'.length))).toISOString(),
      endedAt: new Date().toISOString(),
      checks,
    };
    const reportPath = writeReport(run, RUNS_DIR);
    const telemetry = buildTelemetry(agents, ctx.deliveries);
    const telemetryPath = join(runDir, 'telemetry.json');
    writeFileSync(telemetryPath, JSON.stringify({ gate, joinMode, telemetry }, null, 2), 'utf8');

    process.stdout.write(`\n=== checks ===\n${formatLedger(checks)}\n`);
    process.stdout.write(`\n=== telemetry ===\n${formatTelemetry(telemetry)}\n`);
    process.stdout.write(`\nadmission gate: ${gate.enforcing ? 'enforcing' : `NOT enforcing (mode=${gate.mode}, productEnabled=${gate.productEnabled})`}\n`);
    process.stdout.write(`report: ${reportPath}\ntelemetry: ${telemetryPath}\nlog: ${logPath}\n`);
    process.stdout.write(`war room: ${webBase}/o/${orgSlug}/incidents/${incidentId}\n`);
    for (const a of agents) process.stdout.write(`  ${a.label}: ${a.investigator.email} pid ${a.proc.pid ?? '?'} home ${a.dir}\n`);

    if (!allPassed(run)) process.exitCode = 1;

    if (keep) {
      process.stdout.write('\n--keep: the fleet stays joined. Open the war room above, then Ctrl+C here to leave.\n');
      await new Promise<void>((resolve) => {
        const stop = (): void => resolve();
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      });
    }
    await stopAgents(agents);
    if (scenarioKey) releaseLock();
  }
}

process.on('exit', releaseLock);

main().catch((error: unknown) => {
  process.stderr.write(`collab-harness failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
