#!/usr/bin/env node
// index.ts — the local investigation harness orchestrator (feature 119). Entry
// point for `pnpm nx run diagnosis-agent:local-harness`. Bootstraps a throwaway
// org+session, materializes a scenario via @landfall/simulation's real
// ScenarioRunner (research.md R1/R2 — the exact mechanism libs/simulation/src/
// cli.ts already drives, not reimplemented here), triggers Beacon, and runs every
// check FR-001 through FR-018 describe, isolating each check's failure from the
// rest (FR-015, `/speckit-analyze` finding E1).
import { TelemetrySimulator, ScenarioRunner, HttpTriggerGateway, SCENARIOS, scenarioByKey } from '@landfall/simulation';
import type { Scenario } from '@landfall/simulation';

import { bootstrap, CORE_API_BASE_URL, type Session } from './bootstrap';
import { releaseLock } from './lock';
import { runDiscoveryCoverageCheck, runInvestigationCheck } from './checks/investigation';
import { runDashboardWidgetsCheck, runDashboardLiveUpdateCheck, runCanvasV3WidgetsCheck, runWidgetWindowRequeryCheck } from './checks/dashboard';
import { runChatReplyCheck } from './checks/chat';
// specs/20260921-101054-war-room-chat-context (T025, US1): the run-progress row and
// the confidence wire contract, both read off the completed timeline.
import { runRunProgressCheck } from './checks/run-progress';
import { runNoPercentageCheck } from './checks/no-percentage';
import { joinAsInvestigator } from './mcp-investigator';
import { runInvestigatorReadsFindingsCheck, runInvestigatorContributionVisibleCheck } from './checks/collaboration';
import { runOrgMemorySequence } from './checks/org-memory';
// specs/20260921-101054-war-room-chat-context (T058b, US4): the related-card
// check, run after org-memory so the org already has at least one resolved
// prior incident on the books.
import { runRelatedCardCheck } from './checks/related-card';
import { runArchitectureMapCheck } from './checks/architecture-map';
// 20260906-204144-data-source-sdk (US6, T070): the fake-source path, under --with-fake-source.
import { runSdkChecks } from './checks/sdk';
import { formatLedger, writeReport, allPassed, type Check, type Run } from './report';

/** 20260906-204144-data-source-sdk (T070): per-run switches from the command line. */
interface RunOptions {
  withFakeSource: boolean;
}

function flag(args: string[], name: string): string | undefined {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

/** T014 (FR-015, `/speckit-analyze` finding E1): every check invocation is
 * wrapped so one check's exception cannot abort the remaining checks — a caught
 * exception becomes a `fail` Check, not a crashed run. */
async function isolated(checkId: string, fn: () => Promise<Check | Check[]>): Promise<Check[]> {
  const start = Date.now();
  try {
    const result = await fn();
    return Array.isArray(result) ? result : [result];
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

/** Materialize one scenario against LocalStack and fire its trigger, returning
 * the created incident's id + the ground-truth entity/rootCause the checks need. */
async function materializeAndTrigger(
  session: Session,
  scenarioKey: string,
): Promise<{ incidentId: string; entityId: string; rootCause: string; scenario: Scenario }> {
  const endpoint = process.env.AWS_ENDPOINT_URL ?? 'http://localhost:4566';
  const simulator = new TelemetrySimulator({
    endpoint,
    region: process.env.AWS_REGION ?? 'us-east-1',
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
  });
  const triggerGateway = new HttpTriggerGateway(CORE_API_BASE_URL, session.ingestToken);
  const scenario = scenarioByKey(scenarioKey)();
  const runner = new ScenarioRunner({ simulator, triggerGateway });
  const result = await runner.run(scenario);
  if (!result.incident) {
    throw new Error(`scenario "${scenarioKey}" has no fireTrigger phase — cannot create an incident from it`);
  }
  return {
    incidentId: result.incident.incidentId,
    entityId: scenario.entity.id,
    rootCause: scenario.rootCause ?? `(no rootCause recorded for scenario "${scenarioKey}")`,
    scenario,
  };
}

/** Run every check for one scenario against a fresh incident. */
async function runScenarioChecks(session: Session, scenarioKey: string, options: RunOptions): Promise<Check[]> {
  const { incidentId, scenario } = await materializeAndTrigger(session, scenarioKey);
  const checks: Check[] = [];

  // 20260906-204144-data-source-sdk (US6, T070, SC-007): with the fake source connected,
  // the SDK path runs on this incident before the investigation: discovery of both kinds,
  // a range read, a widget shaped through the plugin's own adapters, and a joining agent's
  // catalog read. Additive: every existing check below still runs against LocalStack.
  if (options.withFakeSource) {
    checks.push(...(await isolated('sdk-fake-source', () => runSdkChecks(session.accessToken, session.orgSlug, incidentId))));
  }

  checks.push(
    ...(await isolated('investigation-concluded', () =>
      runInvestigationCheck(session.accessToken, session.orgSlug, incidentId, scenarioKey),
    )),
  );

  // specs/20260921-101054-war-room-chat-context (T025): an `agent.step` landed inside
  // the run, and every hypothesis's confidence is a 0..1 number on the wire.
  checks.push(
    ...(await isolated('run-progress-row', () => runRunProgressCheck(session.accessToken, session.orgSlug, incidentId))),
  );
  checks.push(
    ...(await isolated('no-percentage-rendered', () => runNoPercentageCheck(session.accessToken, session.orgSlug, incidentId))),
  );

  // 20260906-204144-data-source-sdk (T039, SC-001): on the completed timeline.
  checks.push(
    ...(await isolated('discovery-reaches-declared-kinds', () =>
      runDiscoveryCoverageCheck(session.accessToken, session.orgSlug, incidentId),
    )),
  );

  checks.push(
    ...(await isolated('dashboard-widgets-match-scenario', () =>
      runDashboardWidgetsCheck(session.accessToken, session.orgSlug, incidentId, scenario.expectedWidgetKinds),
    )),
  );
  checks.push(
    ...(await isolated('dashboard-live-update', () =>
      runDashboardLiveUpdateCheck(session.accessToken, session.orgSlug, incidentId),
    )),
  );

  // Feature 20260904-130050 (FR-028): only scenarios that expect a geo widget
  // (today: cloudfront-5xx) carry the canvas-v3 expectation; every scenario gets
  // the windowed re-query check because every query-backed widget must honor it.
  if ((scenario.expectedWidgetKinds ?? []).includes('geo')) {
    checks.push(
      ...(await isolated('canvas-v3-widgets', () => runCanvasV3WidgetsCheck(session.accessToken, session.orgSlug, incidentId))),
    );
  }
  checks.push(
    ...(await isolated('widget-window-requery', () => runWidgetWindowRequeryCheck(session.accessToken, session.orgSlug, incidentId))),
  );

  checks.push(
    ...(await isolated('chat-reply', () => runChatReplyCheck(session.accessToken, session.orgSlug, incidentId))),
  );

  checks.push(
    ...(await isolated('investigator-collaboration', async () => {
      const proc = await joinAsInvestigator(session.accessToken, session.orgSlug, incidentId);
      try {
        const reads = await runInvestigatorReadsFindingsCheck(proc, session.accessToken, session.orgSlug, incidentId);
        const contributes = await runInvestigatorContributionVisibleCheck(
          proc,
          session.accessToken,
          session.orgSlug,
          incidentId,
        );
        return [reads, contributes];
      } finally {
        // T032: always stop the spawned process, even on a failed Check, so a
        // harness run never leaves an orphaned `landfall serve` process behind.
        await proc.stop();
      }
    })),
  );

  return checks;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes('--list-scenarios')) {
    process.stdout.write(`Available scenarios: ${Object.keys(SCENARIOS).join(', ')}\n`);
    return;
  }

  const requestedScenario = flag(args, '--scenario');
  if (requestedScenario && !SCENARIOS[requestedScenario]) {
    throw new Error(`Unknown scenario "${requestedScenario}". Available: ${Object.keys(SCENARIOS).join(', ')}`);
  }
  const scenarioKeys = requestedScenario ? [requestedScenario] : Object.keys(SCENARIOS);
  // 20260906-204144-data-source-sdk (T070): opt-in; core-api must run under LANDFALL_FAKE_SOURCE=1.
  const options: RunOptions = { withFakeSource: args.includes('--with-fake-source') };

  const session = await bootstrap({ withFakeSource: options.withFakeSource });
  const runId = `run-${Date.now()}`;
  const startedAt = new Date().toISOString();
  const allChecks: Check[] = [];

  for (const scenarioKey of scenarioKeys) {
    process.stdout.write(`\n=== scenario: ${scenarioKey} ===\n`);
    const checks = await runScenarioChecks(session, scenarioKey, options);
    allChecks.push(...checks);
    process.stdout.write(`${formatLedger(checks)}\n`);
  }

  // US5's org-memory sequence: its own two-run pass within this same invocation
  // (`/speckit-analyze` finding I1 — SC-001), sharing this session's one org.
  process.stdout.write(`\n=== org-memory carry-forward (db-pool-exhaustion x2) ===\n`);
  const orgMemoryChecks = await isolated('org-memory-cited', async () => {
    return runOrgMemorySequence(session.accessToken, session.orgSlug, 'db-pool-exhaustion', async (key, orgSlug) => {
      void orgSlug; // same session.orgSlug throughout — one org for this whole invocation
      const { incidentId, entityId, rootCause } = await materializeAndTrigger(session, key);
      await runInvestigationCheck(session.accessToken, session.orgSlug, incidentId, key);
      return { incidentId, entityId, rootCause };
    });
  });
  allChecks.push(...orgMemoryChecks);
  process.stdout.write(`${formatLedger(orgMemoryChecks)}\n`);

  // specs/20260921-101054-war-room-chat-context (T058b, US4): its own fresh
  // investigation, same shape as the org-memory sequence above — by now the
  // org has at least one resolved prior incident (org-memory's first run) for
  // the retriever to have a real chance of matching against.
  process.stdout.write(`\n=== related-card (db-pool-exhaustion) ===\n`);
  const relatedCardChecks = await isolated('related-card-present', async () => {
    const { incidentId } = await materializeAndTrigger(session, 'db-pool-exhaustion');
    await runInvestigationCheck(session.accessToken, session.orgSlug, incidentId, 'db-pool-exhaustion');
    return runRelatedCardCheck(session.accessToken, session.orgSlug, incidentId);
  });
  allChecks.push(...relatedCardChecks);
  process.stdout.write(`${formatLedger(relatedCardChecks)}\n`);

  // specs/20260825-architecture-map (T035): its own dedicated section, same
  // shape as the org-memory sequence above — a single fresh investigation is
  // enough here (unlike org-memory's two-run need, nothing has to be learned
  // from a first run before seeding).
  process.stdout.write(`\n=== architecture map (T035) ===\n`);
  const architectureMapChecks = await isolated('architecture-map-surfaced', () =>
    runArchitectureMapCheck(session.accessToken, session.orgSlug, 'db-pool-exhaustion', async (key, orgSlug) => {
      void orgSlug;
      const { incidentId } = await materializeAndTrigger(session, key);
      await runInvestigationCheck(session.accessToken, session.orgSlug, incidentId, key);
      return { incidentId };
    }),
  );
  allChecks.push(...architectureMapChecks);
  process.stdout.write(`${formatLedger(architectureMapChecks)}\n`);

  const run: Run = {
    runId,
    orgSlug: session.orgSlug,
    incidentId: '(multiple — see individual checks)',
    scenarioKey: scenarioKeys.join(','),
    startedAt,
    endedAt: new Date().toISOString(),
    checks: allChecks,
  };
  const reportPath = writeReport(run);

  process.stdout.write(`\n=== full report ===\n${formatLedger(allChecks)}\n`);
  process.stdout.write(`\nReport written to ${reportPath}\n`);

  if (!allPassed(run)) process.exitCode = 1;
}

// Feature 120, FR-001/002: release the lock on every exit path — success, a thrown
// error, or an unhandled signal — so a crashed/killed run never blocks the next one.
process.on('exit', releaseLock);

main().catch((error: unknown) => {
  process.stderr.write(`local-harness failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
