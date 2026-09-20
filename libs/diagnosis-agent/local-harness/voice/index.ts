#!/usr/bin/env node
// voice/index.ts — the voice-room functional/connectivity harness
// (specs/20260919-voice-passive-presence).
//
//   pnpm nx run diagnosis-agent:voice-harness
//
// Two REAL org members, each a real Playwright Chromium instance with a
// synthetic microphone (a real spoken-word WAV fed through Chrome's
// --use-file-for-fake-audio-capture), join the SAME incident's voice room
// through the actual web app — the same code path a human's browser runs
// (libs/warroom-ui/src/warroom/hooks/useVoice.ts). This is a FUNCTIONAL/
// CONNECTIVITY check, not an audio-fidelity benchmark (no jitter/packet-loss/
// MOS scoring): it answers "does the real thing actually work end to end",
// not "how good does it sound."
//
// What it checks, in order:
//   1. both participants show up in the "who's in the voice room" presence
//      strip (real LiveKit connectivity, not the simulated fallback)
//   2. at least one is flagged as speaking (the SFU's active-speaker
//      detection pipeline, feeding CrewFilter's data-speaking chips)
//   3. background recording starts automatically once both are in
//      (useVoice's 2-participant trigger — 2026-09-19's redesign)
//   4. recording stops automatically once one leaves
//   5. the finished recording is transcribed afterwards, and the transcript
//      text contains a real word from what was actually "said"
//
// Preflight REFUSES to run against the simulated media / mock STT defaults —
// this harness is worthless without a real SFU + real speech engine. See the
// error message it prints for the exact env vars and how to start them
// locally (also documented in apps/docs/src/pages/integrations/Voice.tsx).
//
// Flags:
//   --org=<slug>        organization slug (default voice-harness)
//   --incident=<id>     join an existing incident instead of creating one
//   --sample-a=<path>   pre-recorded WAV for participant A (else synthesized)
//   --sample-b=<path>   pre-recorded WAV for participant B (else synthesized)
//   --headed            show the browsers (default headless)
//   --keep              leave both browsers open after the checks; Ctrl+C to stop
//   --join-timeout=ms   wait budget for presence/speaking/recording (default 20000)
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
const VOICE_RUNS_DIR = join(__dirname, '..', '.runs', 'voice');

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

/** Refuses to run against the simulated media / mock STT defaults — this
 * harness's entire point is exercising the REAL path. */
async function checkRealVoiceConfigured(owner: Investigator, orgSlug: string, incidentId: string): Promise<VoiceCapabilities> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/voice/capabilities`, { token: owner.accessToken });
  if (!res.ok) throw new Error(`voice/capabilities failed: ${res.status} ${await res.text()}`);
  const caps = (await res.json()) as VoiceCapabilities;
  if (caps.simulatedMedia || !caps.speechEngine) {
    throw new Error(
      `voice-harness needs a REAL media server and speech engine, not the simulated/mock defaults ` +
        `(got media=${caps.media}, simulatedMedia=${caps.simulatedMedia}, speechEngine=${caps.speechEngine ?? 'none'}). ` +
        'Set in core-api\'s .env: VOICE_MEDIA_PROVIDER=livekit, LIVEKIT_URL=ws://localhost:7880, ' +
        'LIVEKIT_API_KEY=devkey, LIVEKIT_API_SECRET=secret, VOICE_STT_PROVIDER=openai-compatible, ' +
        'VOICE_STT_URL=http://localhost:8000/v1 (or your own OpenAI-compatible engine), VOICE_AUDIO_ENABLED=true, ' +
        'then restart core-api. On macOS, run a real LiveKit SFU natively (Docker\'s UDP proxy breaks WebRTC): ' +
        '`brew install livekit && livekit-server --dev`. See apps/docs/src/pages/integrations/Voice.tsx.',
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

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  // Default to the SAME throwaway org the collab-harness fleet uses: fleet.ts
  // (reused as-is here) mints its members with fixed collab-<name>@landfall.local
  // emails regardless of caller, and a user can own only one org via
  // /onboarding/organizations — so a distinct default slug here would collide
  // with whichever harness ran first on this machine's shared local DB.
  const orgSlug = flag(args, '--org') ?? 'collab-harness';
  const existingIncident = flag(args, '--incident');
  const headless = !args.includes('--headed');
  const keep = args.includes('--keep');
  const joinTimeoutMs = intFlag(args, '--join-timeout', 20_000);
  // A closed/killed browser (this harness's stand-in for a dropped connection
  // — Playwright's browser.close() is abrupt, not a graceful leave) is
  // noticed by the SFU on its own disconnect-detection clock, which is
  // typically much slower than a fresh join — give it more room by default.
  const leaveTimeoutMs = intFlag(args, '--leave-timeout', 45_000);
  const transcribeTimeoutMs = intFlag(args, '--transcribe-timeout', 30_000);

  const runId = `voice-${Date.now()}`;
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
  log(`core-api ${CORE_API_BASE_URL}; web ${WEB_BASE_URL}; run ${runId}`);

  const investigators = await ensureInvestigators({ count: 2, orgSlug, orgName: 'Voice Harness', log });
  const [a, b] = investigators;
  const owner = a;

  let incidentId: string;
  if (existingIncident) {
    incidentId = existingIncident;
    log(`joining existing incident ${incidentId}`);
  } else {
    incidentId = await createIncident(owner, orgSlug, `Voice harness ${new Date().toISOString().slice(0, 16)}`);
    log(`created incident ${incidentId}`);
  }
  log(`war room: ${WEB_BASE_URL}/?warroom=1&slug=${orgSlug}&incident=${incidentId}`);

  const caps = await checkRealVoiceConfigured(owner, orgSlug, incidentId);
  log(`voice capabilities: media=${caps.media} speechEngine=${caps.speechEngine}`);

  const sampleDir = join(runDir, 'samples');
  const sampleA = flag(args, '--sample-a') ?? synthesizeSpeechWav('Alpha here. The cache hit ratio collapsed after the deploy.', sampleDir, 'a');
  const sampleB = flag(args, '--sample-b') ?? synthesizeSpeechWav('Bravo reporting. Origin latency is spiking since the config change.', sampleDir, 'b');
  log(`sample audio: A=${sampleA} B=${sampleB}`);

  const checks: Check[] = [];
  const participants: VoiceParticipant[] = [];

  try {
    // ---- join: two real browsers, two real microphones -------------------
    const start1 = Date.now();
    const pA = await joinVoiceRoomAsBrowser({ investigator: a, webBase: WEB_BASE_URL, orgSlug, incidentId, audioWavPath: sampleA, headless });
    participants.push(pA);
    log(`${a.name} opened the war room (${Date.now() - start1}ms)`);

    const start2 = Date.now();
    const pB = await joinVoiceRoomAsBrowser({ investigator: b, webBase: WEB_BASE_URL, orgSlug, incidentId, audioWavPath: sampleB, headless });
    participants.push(pB);
    log(`${b.name} opened the war room (${Date.now() - start2}ms)`);

    // ---- check 1: both show up in the presence strip ----------------------
    const presenceStart = Date.now();
    const bothConnected = await waitFor(async () => (await voiceParticipantCount(pA.page)) >= 2, joinTimeoutMs);
    const countA = await voiceParticipantCount(pA.page);
    checks.push(
      makeCheck({
        id: 'voice-presence-two-participants',
        verdict: bothConnected ? 'pass' : 'fail',
        evidence: {},
        shortfall: bothConnected ? null : `expected 2 participants in the voice-room presence strip, saw ${countA} after ${joinTimeoutMs}ms`,
        durationMs: Date.now() - presenceStart,
        genuineEvidence: bothConnected,
      }),
    );

    // ---- check 2: at least one is detected speaking ------------------------
    const speakStart = Date.now();
    const someoneSpeaking = await waitFor(async () => (await speakingCount(pA.page)) >= 1, joinTimeoutMs);
    checks.push(
      makeCheck({
        id: 'voice-speaking-detected',
        verdict: someoneSpeaking ? 'pass' : 'fail',
        evidence: {},
        shortfall: someoneSpeaking ? null : `no participant was ever flagged as speaking within ${joinTimeoutMs}ms of real (looped WAV) audio`,
        durationMs: Date.now() - speakStart,
        genuineEvidence: someoneSpeaking,
      }),
    );

    // ---- check 3: background recording auto-starts at 2 participants ------
    const recStartCheck = Date.now();
    const recordingStarted = await waitFor(async () => {
      const tl = await readTimeline(owner.accessToken, orgSlug, incidentId);
      return tl.some((e) => e.type === 'voice.recording_started');
    }, joinTimeoutMs);
    const tlAfterStart = await readTimeline(owner.accessToken, orgSlug, incidentId);
    const startedEvt = tlAfterStart.find((e) => e.type === 'voice.recording_started');
    checks.push(
      makeCheck({
        id: 'voice-recording-auto-started',
        verdict: recordingStarted ? 'pass' : 'fail',
        evidence: startedEvt?.seq !== undefined ? { seq: startedEvt.seq } : {},
        shortfall: recordingStarted ? null : `no voice.recording_started event appeared within ${joinTimeoutMs}ms of both participants joining`,
        durationMs: Date.now() - recStartCheck,
        genuineEvidence: recordingStarted,
      }),
    );

    // Let real audio actually flow for a few seconds while both are in the
    // room and recording is active.
    await new Promise((r) => setTimeout(r, 6_000));

    // ---- check 4: recording auto-stops once someone leaves -----------------
    log(`${b.name} leaving`);
    await closeParticipant(pB);
    participants.splice(participants.indexOf(pB), 1);

    const recStopCheck = Date.now();
    const recordingStopped = await waitFor(async () => {
      const tl = await readTimeline(owner.accessToken, orgSlug, incidentId);
      return tl.some((e) => e.type === 'voice.recording_stopped');
    }, leaveTimeoutMs);
    const tlAfterStop = await readTimeline(owner.accessToken, orgSlug, incidentId);
    const stoppedEvt = tlAfterStop.find((e) => e.type === 'voice.recording_stopped');
    checks.push(
      makeCheck({
        id: 'voice-recording-auto-stopped',
        verdict: recordingStopped ? 'pass' : 'fail',
        evidence: stoppedEvt?.seq !== undefined ? { seq: stoppedEvt.seq } : {},
        shortfall: recordingStopped ? null : `no voice.recording_stopped event appeared within ${leaveTimeoutMs}ms of ${b.name} leaving (a closed browser is an abrupt disconnect, not a graceful leave)`,
        durationMs: Date.now() - recStopCheck,
        genuineEvidence: recordingStopped,
      }),
    );

    // ---- check 5: the recording gets transcribed afterwards, with real words
    const transcribeStart = Date.now();
    const expectedWords = ['collapse', 'deploy', 'latency', 'spik', 'cache', 'origin', 'config'];
    const transcribed = await waitFor(async () => {
      const summary = await readVoiceSummary(owner, orgSlug, incidentId);
      const text = summary.digest.join(' ').toLowerCase();
      return summary.segmentCount > 0 && expectedWords.some((w) => text.includes(w));
    }, transcribeTimeoutMs, 1_500);
    const finalSummary = await readVoiceSummary(owner, orgSlug, incidentId);
    checks.push(
      makeCheck({
        id: 'voice-transcript-produced',
        verdict: transcribed ? 'pass' : 'fail',
        evidence: {},
        shortfall: transcribed
          ? null
          : `expected a transcript segment containing one of [${expectedWords.join(', ')}] within ${transcribeTimeoutMs}ms; ` +
            `got ${finalSummary.segmentCount} segment(s): ${JSON.stringify(finalSummary.digest).slice(0, 300)}`,
        durationMs: Date.now() - transcribeStart,
        genuineEvidence: transcribed,
      }),
    );
    log(`transcript digest: ${JSON.stringify(finalSummary.digest)}`);
  } finally {
    const run: Run = {
      runId,
      orgSlug,
      incidentId,
      scenarioKey: existingIncident ? 'existing-incident' : 'api-declared',
      startedAt: new Date(Number(runId.slice('voice-'.length))).toISOString(),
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
    await Promise.all(participants.map((p) => closeParticipant(p)));
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`voice-harness failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
