#!/usr/bin/env node
// voice/churn.ts — the voice-room STRESS harness: a crowd, not a pair, with
// staggered joins and leaves over a minute-plus "conversation," probing
// exactly the area voice-harness's first real run found broken (recording
// start/stop as a per-browser race) under repeated, overlapping churn rather
// than a single clean join/leave.
//
//   pnpm nx run diagnosis-agent:voice-churn-harness
//
// N real org members (default 5), each a real Playwright Chromium instance
// with its own synthetic microphone (a real, distinct spoken-word WAV per
// person), join and leave the SAME incident's voice room on a schedule that
// builds up to everyone present, holds, then tears down through several
// overlapping departures — not just "two people, one leaves."
//
// Schedule (default): P1 joins; P2 at +4s (2 → recording should auto-start);
// P3 at +8s; P4 at +12s; P5 at +16s (peak: all N connected, holds ~20s so
// there is a real minute-plus of room-active time); P2 and P3 leave in quick
// succession at +36s/+38s (churn burst — recording must NOT stop, still
// >=2 people); holds; P4 leaves at +48s (still >=2); holds; P5 leaves at
// +58s, leaving only P1 (<2 — recording must NOW auto-stop).
//
// What it checks beyond voice/index.ts's basic connectivity pass:
//   1. presence reaches the full peak (all N, not just 2)
//   2. exactly ONE voice.recording_started event for the whole run — a late
//      joiner mid-recording must ADOPT the existing recording (2026-09-19's
//      fix), never start a second one
//   3. recording survives every intermediate departure that leaves >=2
//      people (no premature voice.recording_stopped)
//   4. recording auto-stops exactly once, only when the room truly drops
//      below 2, and exactly ONE voice.recording_stopped event total
//   5. a transcript is produced afterwards
//
// 2026-09-19, same day: recording is now a server-side LiveKit Room
// Composite Egress job mixing EVERY published microphone in the room, not
// one browser's MediaRecorder — the transcript below reflects whoever was
// actually in the room at each moment, not a single fixed voice.
//
// Flags:
//   --participants=N     org members in the room (default 5)
//   --org=<slug>          organization slug (default collab-harness)
//   --incident=<id>       join an existing incident instead of creating one
//   --headed              show the browsers (default headless)
//   --keep                leave remaining browsers open after the checks
//   --leave-timeout=ms    wait budget for the final auto-stop (default 45000)
//   --transcribe-timeout=ms  wait budget for the after-the-fact transcript (default 30000)
//
// Environment: CORE_API_BASE_URL (default http://localhost:3001),
// WEB_BASE_URL (default http://localhost:5173).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { api, checkCoreApiHealth, CORE_API_BASE_URL } from '../bootstrap';
import { ensureInvestigators } from '../collab/fleet';
import { createIncident, readTimeline } from '../collab/incident';
import type { Investigator } from '../collab/types';
import { allPassed, formatLedger, makeCheck, writeReport, type Check, type Run } from '../report';
import { synthesizeSpeechWav } from './audio';
import { closeParticipant, joinVoiceRoomAsBrowser, speakingCount, voiceParticipantCount, waitFor, type VoiceParticipant } from './browser';

const WEB_BASE_URL = (process.env.WEB_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const VOICE_RUNS_DIR = join(__dirname, '..', '.runs', 'voice-churn');

const SCRIPTS = [
  'This is the primary responder. I am watching the deploy pipeline and the checkout service dashboards for anything unusual.',
  'I am the database on call engineer. Replication lag on the primary cluster just crossed the warning threshold.',
  'This is networking. I see a spike in retransmits on the east region load balancer starting a few minutes ago.',
  'Security here. Nothing suspicious in the access logs so far, but I will keep watching authentication failures.',
  'This is the incident commander. Let us keep this channel open until the retransmit spike settles back down.',
  'This is an additional responder joining to help triage the ongoing incident.',
  'Another engineer here, pulling up the recent deploys to check for a correlated change.',
];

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

interface VoiceCapabilities {
  media: string;
  simulatedMedia: boolean;
  speechEngine: string | null;
}

async function checkRealVoiceConfigured(owner: Investigator, orgSlug: string, incidentId: string): Promise<VoiceCapabilities> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/voice/capabilities`, { token: owner.accessToken });
  if (!res.ok) throw new Error(`voice/capabilities failed: ${res.status} ${await res.text()}`);
  const caps = (await res.json()) as VoiceCapabilities;
  if (caps.simulatedMedia || !caps.speechEngine) {
    throw new Error(
      `voice-churn-harness needs a REAL media server and speech engine, not the simulated/mock defaults ` +
        `(got media=${caps.media}, simulatedMedia=${caps.simulatedMedia}, speechEngine=${caps.speechEngine ?? 'none'}). ` +
        'See voice/index.ts\'s error message or apps/docs/src/pages/integrations/Voice.tsx for how to configure them locally.',
    );
  }
  return caps;
}

interface VoiceSummary {
  segmentCount: number;
  digest: string[];
}

async function readVoiceSummary(owner: Investigator, orgSlug: string, incidentId: string): Promise<VoiceSummary> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/voice/summary`, { token: owner.accessToken });
  if (!res.ok) throw new Error(`voice/summary failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as VoiceSummary;
}

async function countTimelineEvents(owner: Investigator, orgSlug: string, incidentId: string, type: string): Promise<number> {
  const tl = await readTimeline(owner.accessToken, orgSlug, incidentId);
  return tl.filter((e) => e.type === type).length;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const orgSlug = flag(args, '--org') ?? 'collab-harness';
  const existingIncident = flag(args, '--incident');
  const headless = !args.includes('--headed');
  const keep = args.includes('--keep');
  const participantCount = intFlag(args, '--participants', 5);
  const leaveTimeoutMs = intFlag(args, '--leave-timeout', 45_000);
  const transcribeTimeoutMs = intFlag(args, '--transcribe-timeout', 30_000);
  if (participantCount < 3) throw new Error('--participants must be at least 3 for a churn scenario to mean anything');
  if (participantCount > SCRIPTS.length) throw new Error(`--participants must be at most ${SCRIPTS.length} (add more SCRIPTS entries to raise this)`);

  const runId = `voice-churn-${Date.now()}`;
  const runDir = join(VOICE_RUNS_DIR, runId);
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

  await checkCoreApiHealth();
  log(`core-api ${CORE_API_BASE_URL}; web ${WEB_BASE_URL}; run ${runId}; participants=${participantCount}`);

  const investigators = await ensureInvestigators({ count: participantCount, orgSlug, orgName: 'Voice Harness', log });
  const owner = investigators[0];

  let incidentId: string;
  if (existingIncident) {
    incidentId = existingIncident;
    log(`joining existing incident ${incidentId}`);
  } else {
    incidentId = await createIncident(owner, orgSlug, `Voice churn harness ${new Date().toISOString().slice(0, 16)}`);
    log(`created incident ${incidentId}`);
  }
  log(`war room: ${WEB_BASE_URL}/?warroom=1&slug=${orgSlug}&incident=${incidentId}`);

  const caps = await checkRealVoiceConfigured(owner, orgSlug, incidentId);
  log(`voice capabilities: media=${caps.media} speechEngine=${caps.speechEngine}`);

  const sampleDir = join(runDir, 'samples');
  const samples = investigators.map((inv, i) => synthesizeSpeechWav(SCRIPTS[i], sampleDir, inv.name));
  log(`sample audio for ${investigators.length} participants ready`);

  const checks: Check[] = [];
  const open = new Map<number, VoiceParticipant>(); // investigator index -> open participant
  const wallStart = Date.now();

  const doJoin = async (i: number): Promise<void> => {
    const p = await joinVoiceRoomAsBrowser({
      investigator: investigators[i],
      webBase: WEB_BASE_URL,
      orgSlug,
      incidentId,
      audioWavPath: samples[i],
      headless,
    });
    open.set(i, p);
    log(`+${((Date.now() - wallStart) / 1000).toFixed(1)}s ${investigators[i].name} joined (${open.size} now open)`);
  };
  const doLeave = async (i: number): Promise<void> => {
    const p = open.get(i);
    if (!p) return;
    open.delete(i);
    await closeParticipant(p);
    log(`+${((Date.now() - wallStart) / 1000).toFixed(1)}s ${investigators[i].name} left (${open.size} now open)`);
  };
  const anyOpenPage = () => {
    const p = [...open.values()][0];
    if (!p) throw new Error('no participant browser is open to read presence from');
    return p.page;
  };
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  try {
    // ---- build up to the full crowd -----------------------------------
    await doJoin(0);
    await sleep(4_000);
    await doJoin(1);

    const startCheckStart = Date.now();
    const started = await waitFor(async () => (await countTimelineEvents(owner, orgSlug, incidentId, 'voice.recording_started')) >= 1, leaveTimeoutMs);
    checks.push(
      makeCheck({
        id: 'churn-recording-auto-started',
        verdict: started ? 'pass' : 'fail',
        evidence: {},
        shortfall: started ? null : `no voice.recording_started event within ${leaveTimeoutMs}ms of the 2nd join`,
        durationMs: Date.now() - startCheckStart,
        genuineEvidence: started,
      }),
    );

    await sleep(4_000);
    await doJoin(2);
    await sleep(4_000);
    await doJoin(3);
    await sleep(4_000);
    if (participantCount >= 5) await doJoin(4);
    for (let i = 5; i < participantCount; i += 1) {
      await sleep(2_000);
      await doJoin(i);
    }

    // ---- peak: everyone connected, held for a real stretch of "talking" -
    const peakCheckStart = Date.now();
    const peakReached = await waitFor(async () => (await voiceParticipantCount(anyOpenPage())) >= participantCount, 20_000);
    const peakCount = await voiceParticipantCount(anyOpenPage());
    checks.push(
      makeCheck({
        id: 'churn-peak-presence',
        verdict: peakReached ? 'pass' : 'fail',
        evidence: {},
        shortfall: peakReached ? null : `expected all ${participantCount} participants connected at once, saw ${peakCount}`,
        durationMs: Date.now() - peakCheckStart,
        genuineEvidence: peakReached,
      }),
    );

    const speakingCheckStart = Date.now();
    const someoneSpeaking = await waitFor(async () => (await speakingCount(anyOpenPage())) >= 1, 15_000);
    checks.push(
      makeCheck({
        id: 'churn-speaking-detected',
        verdict: someoneSpeaking ? 'pass' : 'fail',
        evidence: {},
        shortfall: someoneSpeaking ? null : 'no participant was ever flagged as speaking at peak crowd size',
        durationMs: Date.now() - speakingCheckStart,
        genuineEvidence: someoneSpeaking,
      }),
    );

    log(`holding at peak (${participantCount} participants) — this is the real "everyone talking" window`);
    await sleep(20_000);

    // ---- churn burst: two people leave in quick succession, still >=2 ---
    await doLeave(1);
    await sleep(2_000);
    await doLeave(2);
    await sleep(3_000);

    const survivedBurstStart = Date.now();
    const stillActiveAfterBurst = (await countTimelineEvents(owner, orgSlug, incidentId, 'voice.recording_stopped')) === 0;
    checks.push(
      makeCheck({
        id: 'churn-recording-survives-partial-departure',
        verdict: stillActiveAfterBurst ? 'pass' : 'fail',
        evidence: {},
        shortfall: stillActiveAfterBurst
          ? null
          : 'recording stopped after a departure that still left 2+ people in the room — it should only stop below 2',
        durationMs: Date.now() - survivedBurstStart,
        genuineEvidence: stillActiveAfterBurst,
      }),
    );

    await sleep(7_000);
    if (participantCount >= 4) {
      await doLeave(3);
      await sleep(10_000);
    }

    const stillActiveBeforeFinal = (await countTimelineEvents(owner, orgSlug, incidentId, 'voice.recording_stopped')) === 0;
    checks.push(
      makeCheck({
        id: 'churn-recording-survives-second-departure',
        verdict: stillActiveBeforeFinal ? 'pass' : 'fail',
        evidence: {},
        shortfall: stillActiveBeforeFinal ? null : 'recording stopped while 2+ people were still in the room',
        durationMs: 0,
        genuineEvidence: stillActiveBeforeFinal,
      }),
    );

    // ---- final teardown: drop everyone else, only the owner remains -----
    for (const i of [...open.keys()]) {
      if (i === 0) continue;
      await doLeave(i);
      await sleep(1_500);
    }

    const stopCheckStart = Date.now();
    const stopped = await waitFor(async () => (await countTimelineEvents(owner, orgSlug, incidentId, 'voice.recording_stopped')) >= 1, leaveTimeoutMs);
    checks.push(
      makeCheck({
        id: 'churn-recording-auto-stopped',
        verdict: stopped ? 'pass' : 'fail',
        evidence: {},
        shortfall: stopped ? null : `no voice.recording_stopped event within ${leaveTimeoutMs}ms of the room dropping to 1 person`,
        durationMs: Date.now() - stopCheckStart,
        genuineEvidence: stopped,
      }),
    );

    const startCount = await countTimelineEvents(owner, orgSlug, incidentId, 'voice.recording_started');
    const stopCount = await countTimelineEvents(owner, orgSlug, incidentId, 'voice.recording_stopped');
    const exactlyOneCycle = startCount === 1 && stopCount === 1;
    checks.push(
      makeCheck({
        id: 'churn-exactly-one-recording-cycle',
        verdict: exactlyOneCycle ? 'pass' : 'fail',
        evidence: {},
        shortfall: exactlyOneCycle
          ? null
          : `expected exactly 1 start + 1 stop despite ${participantCount} people churning through the room; got ${startCount} start(s), ${stopCount} stop(s) — a late joiner or a departure likely triggered a spurious extra start/stop instead of adopting/ignoring the existing recording`,
        durationMs: 0,
        genuineEvidence: exactlyOneCycle,
      }),
    );

    const transcribeStart = Date.now();
    const transcribed = await waitFor(async () => {
      const summary = await readVoiceSummary(owner, orgSlug, incidentId);
      return summary.segmentCount > 0 && summary.digest.join(' ').trim().length > 0;
    }, transcribeTimeoutMs, 1_500);
    const finalSummary = await readVoiceSummary(owner, orgSlug, incidentId);
    checks.push(
      makeCheck({
        id: 'churn-transcript-produced',
        verdict: transcribed ? 'pass' : 'fail',
        evidence: {},
        shortfall: transcribed
          ? null
          : `expected a non-empty transcript within ${transcribeTimeoutMs}ms; got ${finalSummary.segmentCount} segment(s)`,
        durationMs: Date.now() - transcribeStart,
        genuineEvidence: transcribed,
      }),
    );
    log(`transcript digest: ${JSON.stringify(finalSummary.digest)}`);
    log(`total room-active wall time: ${((Date.now() - wallStart) / 1000).toFixed(1)}s`);
  } finally {
    const run: Run = {
      runId,
      orgSlug,
      incidentId,
      scenarioKey: existingIncident ? 'existing-incident' : 'api-declared',
      startedAt: new Date(Number(runId.slice('voice-churn-'.length))).toISOString(),
      endedAt: new Date().toISOString(),
      checks,
    };
    const reportPath = writeReport(run, VOICE_RUNS_DIR);
    process.stdout.write(`\n=== checks ===\n${formatLedger(checks)}\n`);
    process.stdout.write(`\nreport: ${reportPath}\nlog: ${logPath}\n`);
    process.stdout.write(`war room: ${WEB_BASE_URL}/?warroom=1&slug=${orgSlug}&incident=${incidentId}\n`);

    if (!allPassed(run)) process.exitCode = 1;

    if (keep) {
      process.stdout.write('\n--keep: the remaining browser(s) stay open. Ctrl+C here to close them.\n');
      await new Promise<void>((resolve) => {
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
      });
    }
    await Promise.all([...open.values()].map((p) => closeParticipant(p)));
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`voice-churn-harness failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
