#!/usr/bin/env node
// voice/sustained.ts — N real incident responders (default 3) join the SAME
// voice room and stay connected together for a full minute-plus "everyone
// talking" window, then all leave. Unlike churn.ts (which stresses staggered
// arrivals/departures), this is the plain "how does a real, sustained
// multi-person conversation come out" check — and it saves the resulting
// mixed recording to a local file so it can be handed over/listened to.
//
//   pnpm nx run diagnosis-agent:voice-sustained-harness
//
// Flags:
//   --participants=N     org members in the room (default 3, min 3)
//   --hold=ms            how long everyone stays connected together (default 65000)
//   --org=<slug>          organization slug (default collab-harness)
//   --incident=<id>       join an existing incident instead of creating one
//   --headed              show the browsers (default headless)
//   --out=<path>          where to save the downloaded recording (default
//                         libs/diagnosis-agent/local-harness/.runs/voice-sustained/<runId>/recording.mp3)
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
const VOICE_RUNS_DIR = join(__dirname, '..', '.runs', 'voice-sustained');

const SCRIPTS = [
  'This is the incident commander. I am pulling everyone onto this call to coordinate the response.',
  'I am the on call database engineer. Replication lag on the primary cluster crossed the warning threshold about ten minutes ago.',
  'This is networking. I am seeing a steady climb in retransmits on the east region load balancer since the last deploy.',
  'Security here, joining to rule things out. Nothing unusual in the authentication logs so far.',
  'This is the customer support lead. We are starting to see tickets come in about slow checkout, consistent with what you are describing.',
  'I am an additional responder pulled in for extra hands on the database side.',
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
      `voice-sustained-harness needs a REAL media server and speech engine, not the simulated/mock defaults ` +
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

interface RecordingView {
  recordingId: string;
  chunkCount: number;
  contentType: string | null;
  playbackAvailable: boolean;
}

async function listRecordings(owner: Investigator, orgSlug: string, incidentId: string): Promise<RecordingView[]> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/voice/recordings`, { token: owner.accessToken });
  if (!res.ok) throw new Error(`voice/recordings failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { recordings: RecordingView[] };
  return body.recordings;
}

/** Downloads a recording through the REAL playback route (proxied bytes,
 * never a presigned URL — FR-013) rather than reaching into the object store
 * directly, so this also exercises the exact path a human clicking
 * "play" in the product would use. */
async function downloadRecording(owner: Investigator, orgSlug: string, incidentId: string, recordingId: string, seq: number): Promise<Buffer> {
  const res = await api(`/o/${orgSlug}/incidents/${incidentId}/voice/recordings/${recordingId}/audio/${seq}`, {
    token: owner.accessToken,
  });
  if (!res.ok) throw new Error(`recording download failed: ${res.status} ${await res.text()}`);
  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const orgSlug = flag(args, '--org') ?? 'collab-harness';
  const existingIncident = flag(args, '--incident');
  const headless = !args.includes('--headed');
  const participantCount = intFlag(args, '--participants', 3);
  const holdMs = intFlag(args, '--hold', 65_000);
  const transcribeTimeoutMs = intFlag(args, '--transcribe-timeout', 30_000);
  if (participantCount < 3) throw new Error('--participants must be at least 3 ("more than 2 responders")');
  if (participantCount > SCRIPTS.length) throw new Error(`--participants must be at most ${SCRIPTS.length} (add more SCRIPTS entries to raise this)`);

  const runId = `voice-sustained-${Date.now()}`;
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
  log(`core-api ${CORE_API_BASE_URL}; web ${WEB_BASE_URL}; run ${runId}; participants=${participantCount}; hold=${holdMs}ms`);

  const investigators = await ensureInvestigators({ count: participantCount, orgSlug, orgName: 'Voice Harness', log });
  const owner = investigators[0];

  let incidentId: string;
  if (existingIncident) {
    incidentId = existingIncident;
    log(`joining existing incident ${incidentId}`);
  } else {
    incidentId = await createIncident(owner, orgSlug, `Voice sustained-conversation harness ${new Date().toISOString().slice(0, 16)}`);
    log(`created incident ${incidentId}`);
  }
  log(`war room: ${WEB_BASE_URL}/?warroom=1&slug=${orgSlug}&incident=${incidentId}`);

  const caps = await checkRealVoiceConfigured(owner, orgSlug, incidentId);
  log(`voice capabilities: media=${caps.media} speechEngine=${caps.speechEngine}`);

  const sampleDir = join(runDir, 'samples');
  const samples = investigators.map((inv, i) => synthesizeSpeechWav(SCRIPTS[i], sampleDir, inv.name));
  log(`sample audio for ${investigators.length} participants ready`);

  const checks: Check[] = [];
  const participants: VoiceParticipant[] = [];
  const wallStart = Date.now();

  try {
    // ---- everyone joins, staggered just enough to avoid a startup pile-up
    for (let i = 0; i < investigators.length; i += 1) {
      const p = await joinVoiceRoomAsBrowser({
        investigator: investigators[i],
        webBase: WEB_BASE_URL,
        orgSlug,
        incidentId,
        audioWavPath: samples[i],
        headless,
      });
      participants.push(p);
      log(`+${((Date.now() - wallStart) / 1000).toFixed(1)}s ${investigators[i].name} joined (${participants.length} now open)`);
      if (i < investigators.length - 1) await new Promise((r) => setTimeout(r, 1_500));
    }

    const peakStart = Date.now();
    const peakReached = await waitFor(async () => (await voiceParticipantCount(participants[0].page)) >= participantCount, 20_000);
    checks.push(
      makeCheck({
        id: 'sustained-all-connected',
        verdict: peakReached ? 'pass' : 'fail',
        evidence: {},
        shortfall: peakReached ? null : `expected all ${participantCount} participants connected at once`,
        durationMs: Date.now() - peakStart,
        genuineEvidence: peakReached,
      }),
    );

    const speakingStart = Date.now();
    const someoneSpeaking = await waitFor(async () => (await speakingCount(participants[0].page)) >= 1, 15_000);
    checks.push(
      makeCheck({
        id: 'sustained-speaking-detected',
        verdict: someoneSpeaking ? 'pass' : 'fail',
        evidence: {},
        shortfall: someoneSpeaking ? null : 'no participant was ever flagged as speaking',
        durationMs: Date.now() - speakingStart,
        genuineEvidence: someoneSpeaking,
      }),
    );

    const startedStart = Date.now();
    const started = await waitFor(async () => {
      const tl = await readTimeline(owner.accessToken, orgSlug, incidentId);
      return tl.some((e) => e.type === 'voice.recording_started');
    }, 15_000);
    checks.push(
      makeCheck({
        id: 'sustained-recording-auto-started',
        verdict: started ? 'pass' : 'fail',
        evidence: {},
        shortfall: started ? null : 'no voice.recording_started event appeared',
        durationMs: Date.now() - startedStart,
        genuineEvidence: started,
      }),
    );

    log(`holding at ${participantCount} participants for ${(holdMs / 1000).toFixed(0)}s — this is the real conversation window`);
    await new Promise((r) => setTimeout(r, holdMs));

    // ---- everyone leaves, EXCEPT the owner, who stays connected long
    // enough to actually observe the room emptying and tell the server to
    // stop (LiveKit's own disconnect-detection clock for an abruptly closed
    // browser is ~20s — closing every browser within a couple of seconds of
    // each other, as an earlier version of this script did, leaves no
    // survivor around long enough to ever see the drop and react; this is
    // the same "last participant(s) leaving" gap voice-passive-presence's
    // plan.md already documents, just triggered by an impatient test rather
    // than a genuinely simultaneous disconnect). The owner closes last, once
    // the stop is confirmed.
    const nonOwners = participants.filter((p) => p.investigator !== owner);
    for (const p of nonOwners) {
      log(`${p.investigator.name} leaving`);
      await closeParticipant(p);
      participants.splice(participants.indexOf(p), 1);
      await new Promise((r) => setTimeout(r, 1_500));
    }

    const stopStart = Date.now();
    const stopped = await waitFor(async () => {
      const tl = await readTimeline(owner.accessToken, orgSlug, incidentId);
      return tl.some((e) => e.type === 'voice.recording_stopped');
    }, 45_000);
    const ownerParticipant = participants.find((p) => p.investigator === owner);
    if (ownerParticipant) {
      log(`${owner.name} leaving (last, after the stop was observed)`);
      await closeParticipant(ownerParticipant);
      participants.splice(participants.indexOf(ownerParticipant), 1);
    }
    checks.push(
      makeCheck({
        id: 'sustained-recording-auto-stopped',
        verdict: stopped ? 'pass' : 'fail',
        evidence: {},
        shortfall: stopped ? null : 'no voice.recording_stopped event appeared within 45s of everyone leaving',
        durationMs: Date.now() - stopStart,
        genuineEvidence: stopped,
      }),
    );

    const transcribeStart = Date.now();
    const transcribed = await waitFor(async () => {
      const summary = await readVoiceSummary(owner, orgSlug, incidentId);
      return summary.segmentCount > 0;
    }, transcribeTimeoutMs, 1_500);
    const finalSummary = await readVoiceSummary(owner, orgSlug, incidentId);
    checks.push(
      makeCheck({
        id: 'sustained-transcript-produced',
        verdict: transcribed ? 'pass' : 'fail',
        evidence: {},
        shortfall: transcribed ? null : `expected a non-empty transcript; got ${finalSummary.segmentCount} segment(s)`,
        durationMs: Date.now() - transcribeStart,
        genuineEvidence: transcribed,
      }),
    );
    log(`transcript digest: ${JSON.stringify(finalSummary.digest)}`);
    log(`total room-active wall time: ${((Date.now() - wallStart) / 1000).toFixed(1)}s`);

    // ---- download the actual recording through the real playback route ---
    const recordings = await listRecordings(owner, orgSlug, incidentId);
    const recording = recordings[recordings.length - 1];
    let outPath: string | null = null;
    if (recording?.playbackAvailable && recording.chunkCount > 0) {
      const bytes = await downloadRecording(owner, orgSlug, incidentId, recording.recordingId, 0);
      outPath = flag(args, '--out') ?? join(runDir, 'recording.mp3');
      writeFileSync(outPath, bytes);
      log(`downloaded recording: ${outPath} (${bytes.length} bytes, ${recording.contentType})`);
    }
    checks.push(
      makeCheck({
        id: 'sustained-recording-downloaded',
        verdict: outPath ? 'pass' : 'fail',
        evidence: {},
        shortfall: outPath ? null : 'no playable recording was available to download',
        durationMs: 0,
        genuineEvidence: Boolean(outPath),
      }),
    );

    const run: Run = {
      runId,
      orgSlug,
      incidentId,
      scenarioKey: existingIncident ? 'existing-incident' : 'api-declared',
      startedAt: new Date(Number(runId.slice('voice-sustained-'.length))).toISOString(),
      endedAt: new Date().toISOString(),
      checks,
    };
    const reportPath = writeReport(run, VOICE_RUNS_DIR);
    process.stdout.write(`\n=== checks ===\n${formatLedger(checks)}\n`);
    process.stdout.write(`\nreport: ${reportPath}\nlog: ${logPath}\n`);
    if (outPath) process.stdout.write(`recording: ${outPath}\n`);
    process.stdout.write(`war room: ${WEB_BASE_URL}/?warroom=1&slug=${orgSlug}&incident=${incidentId}\n`);
    if (!allPassed(run)) process.exitCode = 1;
  } finally {
    await Promise.all(participants.map((p) => closeParticipant(p)));
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`voice-sustained-harness failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`);
  process.exit(1);
});
