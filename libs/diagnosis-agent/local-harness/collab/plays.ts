// collab/plays.ts — choreographed multi-party plays: one agent does X, every
// other agent must observe Y within the run's wait budget, and the harness
// records how long that took and how many polls it cost.
//
// Each play returns Checks in the feature-119 shape (pass/fail with evidence
// and an anti-vacuity guard, `../report.ts`) and appends DeliveryRecords to the
// context for the telemetry report. Every observation is made through the REAL
// tool surface of a REAL `landfall serve` process, and every unlock (admit /
// corroborate) through the real REST route a human's browser would call.
import { randomBytes } from 'node:crypto';
import { api } from '../bootstrap';
import { makeCheck, type Check } from '../report';
import {
  adminAdmit,
  corroborate,
  mintEdgeSession,
  openArtifact,
  readClaims,
  readPresence,
  readTimeline,
  speakIntoVoiceRoom,
  type TimelineEvent,
} from './incident';
import type { AgentHandle, CollabContext, DeliveryRecord, Investigator } from './types';

/** A letters-only marker: no digits, so it can never trip the CLI's
 * deterministic finding classifier (`"50"`, `"5xx"`, ...) by accident. */
export function marker(prefix: string): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const bytes = randomBytes(12);
  let s = '';
  for (const b of bytes) s += letters[b % letters.length];
  return `${prefix}${s}`;
}

export function textOf(e: TimelineEvent): string {
  const p = e.payload ?? {};
  return [p['text'], p['statement'], p['filename'], p['description']]
    .filter((v) => typeof v === 'string')
    .join(' ');
}

export interface PollResult<T> {
  value: T | null;
  polls: number;
  elapsedMs: number;
}

export async function poll<T>(
  fn: () => Promise<T | null>,
  timeoutMs: number,
  intervalMs = 1_500,
): Promise<PollResult<T>> {
  const start = Date.now();
  let polls = 0;
  for (;;) {
    polls += 1;
    const value = await fn();
    if (value !== null) return { value, polls, elapsedMs: Date.now() - start };
    if (Date.now() - start >= timeoutMs)
      return { value: null, polls, elapsedMs: Date.now() - start };
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/** What this agent's `read_timeline` currently shows — the admission-filtered
 * projection for THIS agent's human. */
export async function agentTimeline(agent: AgentHandle): Promise<TimelineEvent[]> {
  const raw = await agent.proc.call('read_timeline', {});
  // The CLI piggybacks attention lines ("⚠ vote requested: …") onto every tool
  // result, read_timeline included, so the JSON array is not always the whole
  // text (observed 2026-09-13 with a pending vote on Beacon's hypothesis).
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end < start) return [];
  try {
    return JSON.parse(raw.slice(start, end + 1)) as TimelineEvent[];
  } catch {
    return [];
  }
}

async function agentSees(
  agent: AgentHandle,
  needle: string,
  type?: string,
): Promise<TimelineEvent | null> {
  const events = await agentTimeline(agent);
  return events.find((e) => (!type || e.type === type) && textOf(e).includes(needle)) ?? null;
}

/** Whether the ranked delivery path (`get_updates`, the tool a working agent
 * actually calls at task boundaries) carries the item in full. */
async function agentUpdatesCarry(agent: AgentHandle, needle: string): Promise<string | null> {
  const text = await agent.proc.call('get_updates', {});
  return text.includes(needle) ? text : null;
}

export interface ObserveOptions {
  play: string;
  publisher: AgentHandle;
  publishedAt: number;
  observers: AgentHandle[];
  needle: string;
  type?: string;
  /** `timeline` polls read_timeline; `updates` polls get_updates. */
  tool: 'timeline' | 'updates';
}

/** Every observer polls until it sees the item or the budget runs out; each
 * outcome becomes a DeliveryRecord. Returns the observers that never saw it. */
export async function observe(
  ctx: CollabContext,
  opts: ObserveOptions,
): Promise<{ missed: AgentHandle[]; seq?: number }> {
  const missed: AgentHandle[] = [];
  let seq: number | undefined;
  await Promise.all(
    opts.observers.map(async (observer) => {
      const result = await poll(
        async () =>
          opts.tool === 'updates'
            ? await agentUpdatesCarry(observer, opts.needle)
            : await agentSees(observer, opts.needle, opts.type),
        ctx.observeTimeoutMs,
      );
      const seen = result.value !== null;
      if (seen && typeof result.value === 'object' && result.value && 'seq' in result.value) {
        seq = (result.value as TimelineEvent).seq;
      }
      const record: DeliveryRecord = {
        play: opts.play,
        publisher: opts.publisher.label,
        observer: observer.label,
        publishedAt: opts.publishedAt,
        visibleAt: seen ? Date.now() : null,
        latencyMs: seen ? Date.now() - opts.publishedAt : null,
        polls: result.polls,
        tool: opts.tool === 'updates' ? 'get_updates' : 'read_timeline',
        ...(seq !== undefined ? { seq } : {}),
      };
      ctx.deliveries.push(record);
      ctx.log(
        `  ${observer.label} ${seen ? 'saw' : 'did NOT see'} ${opts.play} from ${opts.publisher.label} via ${record.tool} ` +
          `(${result.polls} poll${result.polls === 1 ? '' : 's'}, ${result.elapsedMs}ms)`,
      );
      if (!seen) missed.push(observer);
    }),
  );
  return { missed, seq };
}

function others(ctx: CollabContext, agent: AgentHandle): AgentHandle[] {
  return ctx.agents.filter((a) => a !== agent);
}

/** Prefer an agent whose human is not the owner, so an admin's admit is a
 * different person's decision than the author's. */
function pickPublisher(ctx: CollabContext, avoidOwner = true): AgentHandle {
  const nonOwner = avoidOwner ? ctx.agents.find((a) => a.investigator !== ctx.owner) : undefined;
  return nonOwner ?? ctx.agents[0];
}

// ---- play 1: every agent gets a useful brief on join -----------------------

export async function runJoinBriefPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const failures: string[] = [];
  let bytes = 0;
  for (const agent of ctx.agents) {
    try {
      const brief = await agent.proc.call('get_brief', {});
      bytes += Buffer.byteLength(brief, 'utf8');
      const ok = ctx.incidentTitle
        ? brief.toLowerCase().includes(ctx.incidentTitle.toLowerCase())
        : brief.trim().length > 0;
      if (!ok)
        failures.push(
          `${agent.label}: brief did not name the incident title "${ctx.incidentTitle}"`,
        );
    } catch (err) {
      failures.push(`${agent.label}: get_brief failed: ${String(err)}`);
    }
  }
  ctx.log(`  ${ctx.agents.length} briefs, ${bytes} bytes total`);
  return [
    makeCheck({
      id: 'join-brief',
      verdict: failures.length === 0 ? 'pass' : 'fail',
      evidence: {},
      shortfall: failures.length === 0 ? null : failures.join('; '),
      durationMs: Date.now() - start,
      genuineEvidence: failures.length === 0 && Boolean(ctx.incidentTitle),
    }),
  ];
}

// ---- play 2: an ungated note reaches every other agent ----------------------

export async function runNoteBroadcastPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const publisher = ctx.agents[0];
  const m = marker('note');
  // No finding markers and nothing "substantive" for the CLI's classifier: this
  // files as a note, which is NOT gated and should reach everyone directly.
  await publisher.proc.call('share_with_room', {
    text: `${m} shared with the room as a plain note`,
  });
  const publishedAt = Date.now();
  const { missed, seq } = await observe(ctx, {
    play: 'note-broadcast',
    publisher,
    publishedAt,
    observers: others(ctx, publisher),
    needle: m,
    tool: 'timeline',
  });
  return [
    makeCheck({
      id: 'note-broadcast',
      verdict: missed.length === 0 ? 'pass' : 'fail',
      evidence: seq !== undefined ? { seq } : {},
      shortfall:
        missed.length === 0
          ? null
          : `${missed.map((a) => a.label).join(', ')} never saw the note within ${ctx.observeTimeoutMs}ms`,
      durationMs: Date.now() - start,
      genuineEvidence: missed.length === 0,
    }),
  ];
}

// ---- plays 3 + 4: a gated finding, held, then unlocked ----------------------

export async function waitForRawRow(
  ctx: CollabContext,
  needle: string,
): Promise<PollResult<TimelineEvent>> {
  return poll(
    async () => {
      const events = await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
      return events.find((e) => e.type === 'edge.finding' && textOf(e).includes(needle)) ?? null;
    },
    30_000,
    1_000,
  );
}

export async function waitForClaimCiting(
  ctx: CollabContext,
  sourceSeq: number,
): Promise<PollResult<number>> {
  return poll(
    async () => {
      const claims = await readClaims(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
      const hit = claims.claims.find((c) =>
        (c.provenance ?? []).some((p) => p.sourceSeq === sourceSeq),
      );
      return hit ? hit.seq : null;
    },
    30_000,
    1_000,
  );
}

export async function waitForAdmitted(ctx: CollabContext, claimSeq: number): Promise<PollResult<true>> {
  return poll(
    async () => {
      const claims = await readClaims(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
      return claims.admittedSeqs.includes(claimSeq) ? true : null;
    },
    15_000,
    1_000,
  );
}

export interface GatedPlayResult {
  checks: Check[];
  /** The finding's marker, for a later search play. */
  needle: string;
}

/**
 * A finding shared by one investigator's agent is a PROPOSAL to the main
 * context: stamped gated at append, staged as an observation-class claim, and
 * invisible to every other agent until a human lets it in. `unlock` picks the
 * human path: the org admin admitting directly (with a reason), or a different
 * member corroborating it (the observation bar: one corroborator, human in the
 * chain, the author's own vote never counts).
 */
export async function runGatedFindingPlay(
  ctx: CollabContext,
  unlock: 'admin' | 'corroborate',
): Promise<GatedPlayResult> {
  const start = Date.now();
  const checks: Check[] = [];
  const play = `finding-${unlock}`;
  const publisher = pickPublisher(ctx);
  const observers = others(ctx, publisher);
  const m = marker('finding');
  const text = `${m}: origin returned 502 errors and p99 latency spiked in eu-west-1 while the cache tier was saturated`;

  const fail = (id: string, shortfall: string): Check =>
    makeCheck({
      id,
      verdict: 'fail',
      evidence: {},
      shortfall,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });

  // A plain member, not the admin, when there is one: the corroborate path
  // should prove that an ordinary teammate's vote is enough.
  const corroborator =
    unlock === 'corroborate'
      ? (ctx.investigators.find((i) => i !== publisher.investigator && i !== ctx.owner) ??
        ctx.investigators.find((i) => i !== publisher.investigator))
      : undefined;
  if (unlock === 'corroborate' && !corroborator) {
    return {
      checks: [fail(`${play}-visible`, 'corroboration needs a second human; run with --users>=2')],
      needle: m,
    };
  }

  await publisher.proc.call('share_with_room', { text });
  const publishedAt = Date.now();
  ctx.log(
    `  ${publisher.label} (${publisher.investigator.name}) shared a finding; unlock path: ${unlock}`,
  );

  const raw = await waitForRawRow(ctx, m);
  if (!raw.value || typeof raw.value.seq !== 'number') {
    return {
      checks: [
        fail(
          `${play}-visible`,
          'the finding never landed on the raw timeline (bridge worker did not publish within 30s)',
        ),
      ],
      needle: m,
    };
  }
  const seq = raw.value.seq;
  const gated = raw.value.payload?.['gated'] === true;
  ctx.log(
    `  landed as edge.finding seq ${seq} (gated=${gated}) ${raw.elapsedMs}ms after share_with_room returned`,
  );

  if (ctx.gate.enforcing) {
    // Staged: a claim citing this row must exist.
    const claim = await waitForClaimCiting(ctx, seq);
    if (claim.value === null) {
      checks.push(
        fail(
          `${play}-held`,
          `no staged claim cites seq ${seq} after 30s — the share was gated but never staged`,
        ),
      );
      return { checks, needle: m };
    }
    const claimSeq = claim.value;

    // Held: three spaced reads per OTHER human's agent must all come back empty.
    // Ownership is per human (FR-015): the author's own agent, and any other
    // agent the same person runs, sees the row marked `staged` while it waits.
    // The admin play polls through get_updates so that its later visibility
    // check measures the delta path on its own cursor; the corroborate play
    // polls read_timeline.
    const otherHumans = observers.filter((o) => o.investigator !== publisher.investigator);
    const siblings = observers.filter((o) => o.investigator === publisher.investigator);
    const leaks: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      for (const observer of otherHumans) {
        const leaked =
          unlock === 'admin' ? await agentUpdatesCarry(observer, m) : await agentSees(observer, m);
        if (leaked) leaks.push(observer.label);
      }
      await new Promise((r) => setTimeout(r, 1_500));
    }
    const notStagedFor: string[] = [];
    for (const agent of [publisher, ...siblings]) {
      const row = await agentSees(agent, m);
      if (row?.staged !== true) notStagedFor.push(agent.label);
    }
    const ownStaged = notStagedFor.length === 0;
    const heldOk = leaks.length === 0 && gated && ownStaged;
    checks.push(
      makeCheck({
        id: `${play}-held`,
        verdict: heldOk ? 'pass' : 'fail',
        evidence: { seq },
        shortfall: heldOk
          ? null
          : [
              leaks.length ? `leaked to ${[...new Set(leaks)].join(', ')} before admission` : '',
              gated ? '' : 'row was not stamped gated',
              ownStaged
                ? ''
                : `the author's own agents did not see the row marked staged: ${notStagedFor.join(', ')}`,
            ]
              .filter(Boolean)
              .join('; '),
        durationMs: Date.now() - start,
        genuineEvidence: heldOk,
      }),
    );
    ctx.log(
      `  held: ${heldOk ? `no other human's agent saw it; ${[publisher, ...siblings].map((a) => a.label).join(', ')} saw it marked staged` : 'FAILED'}; staged claim seq ${claimSeq}`,
    );

    // Unlock through the real human route.
    if (unlock === 'admin') {
      await adminAdmit(
        ctx.owner,
        ctx.orgSlug,
        ctx.incidentId,
        claimSeq,
        `collab harness: admin admits ${m}`,
      );
      ctx.log(`  ${ctx.owner.name} (admin) admitted claim ${claimSeq} directly`);
    } else {
      await corroborate(
        corroborator!,
        ctx.orgSlug,
        ctx.incidentId,
        claimSeq,
        `collab harness: ${corroborator!.name} corroborates ${m}`,
      );
      ctx.log(`  ${corroborator!.name} (member, not the author) corroborated claim ${claimSeq}`);
    }
    const admitted = await waitForAdmitted(ctx, claimSeq);
    checks.push(
      makeCheck({
        id: `${play}-admitted`,
        verdict: admitted.value ? 'pass' : 'fail',
        evidence: { seq: claimSeq },
        shortfall: admitted.value
          ? null
          : `claim ${claimSeq} was not admitted within 15s of the ${unlock} decision`,
        durationMs: Date.now() - start,
        genuineEvidence: Boolean(admitted.value),
      }),
    );
    if (!admitted.value) return { checks, needle: m };
  }

  // Visible: every other agent now sees it. The admin path is observed through
  // get_updates (the ranked delivery a working agent relies on); the
  // corroborate path through read_timeline. If get_updates never carries it but
  // the raw timeline does, that is reported as its own failing check rather
  // than hidden behind the fallback.
  const publishedFrom = ctx.gate.enforcing ? Date.now() : publishedAt;
  if (unlock === 'admin') {
    const viaUpdates = await observe(ctx, {
      play,
      publisher,
      publishedAt: publishedFrom,
      observers,
      needle: m,
      tool: 'updates',
    });
    let missed = viaUpdates.missed;
    if (missed.length > 0) {
      const fallback = await observe(ctx, {
        play: `${play}-fallback`,
        publisher,
        publishedAt: publishedFrom,
        observers: missed,
        needle: m,
        tool: 'timeline',
      });
      missed = fallback.missed;
    }
    checks.push(
      makeCheck({
        id: `${play}-visible`,
        verdict: missed.length === 0 ? 'pass' : 'fail',
        evidence: { seq },
        shortfall:
          missed.length === 0
            ? null
            : `${missed.map((a) => a.label).join(', ')} never saw the finding by any read`,
        durationMs: Date.now() - start,
        genuineEvidence: missed.length === 0,
      }),
    );
    checks.push(
      makeCheck({
        id: 'admitted-finding-reaches-get-updates',
        verdict: viaUpdates.missed.length === 0 ? 'pass' : 'fail',
        evidence: { seq },
        shortfall:
          viaUpdates.missed.length === 0
            ? null
            : `${viaUpdates.missed.map((a) => a.label).join(', ')}: get_updates never carried the admitted finding in full (read_timeline ${missed.length === 0 ? 'did' : 'did not either'})`,
        durationMs: Date.now() - start,
        genuineEvidence: viaUpdates.missed.length === 0,
      }),
    );
  } else {
    const { missed } = await observe(ctx, {
      play,
      publisher,
      publishedAt: publishedFrom,
      observers,
      needle: m,
      tool: 'timeline',
    });
    checks.push(
      makeCheck({
        id: `${play}-visible`,
        verdict: missed.length === 0 ? 'pass' : 'fail',
        evidence: { seq },
        shortfall:
          missed.length === 0
            ? null
            : `${missed.map((a) => a.label).join(', ')} never saw the finding after ${unlock}`,
        durationMs: Date.now() - start,
        genuineEvidence: missed.length === 0,
      }),
    );
  }
  return { checks, needle: m };
}

// ---- play 5: an artifact handed from one agent to the others ---------------

export async function runArtifactHandoffPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const publisher = ctx.agents[ctx.agents.length - 1];
  const m = marker('artifact');
  const filename = `handoff-${m}.txt`;
  const result = await publisher.proc.call('upload_artifact', {
    content: `collab harness handoff ${m}\nproduced by ${publisher.label}\n`,
    filename,
    contentType: 'text/plain',
  });
  const publishedAt = Date.now();
  ctx.log(`  ${publisher.label} uploaded ${filename}: ${result.slice(0, 80)}`);
  const { missed, seq } = await observe(ctx, {
    play: 'artifact-handoff',
    publisher,
    publishedAt,
    observers: others(ctx, publisher),
    needle: m,
    type: 'artifact.shared',
    tool: 'timeline',
  });
  return [
    makeCheck({
      id: 'artifact-handoff',
      verdict: missed.length === 0 ? 'pass' : 'fail',
      evidence: seq !== undefined ? { seq } : {},
      shortfall:
        missed.length === 0
          ? null
          : `${missed.map((a) => a.label).join(', ')} never saw artifact.shared for ${filename}`,
      durationMs: Date.now() - start,
      genuineEvidence: missed.length === 0,
    }),
  ];
}

// ---- play 5b: can another investigator's AGENT get the artifact's CONTENT? ---
//
// The Slack-file-then-paste-into-your-agent workflow Landfall replaces: one
// investigator's agent writes a markdown summary of its sub-investigation and
// shares it; the other investigator's agent must be able to load the words,
// not just learn that a file exists. Two checks with two different answers
// today: over HTTP the observer's own edge credential can fetch the bytes
// (the server allows it); through the tools an agent actually has, it cannot
// (no read tool, and the file body is not indexed for search).

export async function runArtifactContentPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const publisher = pickPublisher(ctx);
  const observer = others(ctx, publisher)[0];
  if (!observer) return [];
  // Two markers on purpose: the filename is narrated onto the timeline by the
  // upload itself, so only a word that exists solely INSIDE the file proves
  // that the file's content, not its name, reached the other agent.
  const fileMarker = marker('summary');
  const m = marker('inside');
  const markdown = `# Sub-investigation summary\n\n- cache hit ratio collapsed at the deploy (marker ${m})\n- origin p99 went from 180 ms to 4.2 s\n\n## What I think\nThe stampede is a TTL misconfiguration, not capacity.\n`;
  await publisher.proc.call('upload_artifact', {
    content: markdown,
    filename: `${fileMarker}.md`,
    contentType: 'text/markdown',
  });
  const seen = await poll(
    async () => await agentSees(observer, fileMarker, 'artifact.shared'),
    ctx.observeTimeoutMs,
  );
  const artifactId = String(seen.value?.payload?.['artifactId'] ?? '');
  if (!artifactId) {
    return [
      makeCheck({
        id: 'artifact-content-by-http',
        verdict: 'fail',
        evidence: {},
        shortfall: 'the observer never saw the artifact.shared event',
        durationMs: Date.now() - start,
        genuineEvidence: false,
      }),
    ];
  }
  const edge = await mintEdgeSession(observer.investigator, ctx.orgSlug, ctx.incidentId);
  const opened = await openArtifact(edge, ctx.orgSlug, ctx.incidentId, artifactId);
  const byHttp = opened.status === 200 && opened.text.includes(m);
  ctx.log(
    `  ${observer.label}'s edge credential GET /artifacts/${artifactId}/open → ${opened.status}, content ${byHttp ? 'contains' : 'does not contain'} the marker`,
  );

  let byTool = false;
  let toolNote = '';
  const tools = await observer.proc.listTools();
  const hasReadTool = tools.includes('read_artifact');
  if (hasReadTool) {
    // landfalls-ai/landfall-cli#14 (2026-09-13): the read half of artifact
    // handoff. The file's own words must come back through the tool.
    try {
      const read = await observer.proc.call('read_artifact', { filename: `${fileMarker}.md` });
      byTool = read.includes(m);
      toolNote = `read_artifact: ${read.slice(0, 120).replace(/\n/g, ' ')}`;
    } catch (err) {
      toolNote = `read_artifact failed: ${String(err)}`;
    }
  } else {
    try {
      const search = await observer.proc.call('search_context', { query: m });
      // The reply echoes the query ("0 matching event(s) for ..."), so a hit is
      // a result LINE carrying the marker, never the echo.
      byTool = search.split('\n').some((line) => /^#\d+/.test(line.trim()) && line.includes(m));
      toolNote = `search_context: ${search.slice(0, 120).replace(/\n/g, ' ')}`;
    } catch (err) {
      toolNote = `search_context failed: ${String(err)}`;
    }
  }
  ctx.log(
    `  ${observer.label} through its tools: ${byTool ? 'found the content' : 'cannot reach the content'} (artifact read tool: ${hasReadTool ? 'present' : 'none'}; ${toolNote})`,
  );
  // 2026-09-13: the file's words are also searchable. A text-like artifact
  // carries a bounded excerpt on its timeline row, so search_context for a
  // word that exists only inside the file returns the artifact.shared row
  // with a window around the hit.
  let bySearch = false;
  let searchNote = '';
  try {
    const search = await observer.proc.call('search_context', { query: m });
    bySearch = search.split('\n').some((line) => /^#\d+/.test(line.trim()) && line.includes(m));
    searchNote = search.slice(0, 160).replace(/\n/g, ' ');
  } catch (err) {
    searchNote = `search_context failed: ${String(err)}`;
  }
  ctx.log(
    `  ${observer.label} search_context for the word inside the file: ${bySearch ? 'hit' : 'no hit'} (${searchNote})`,
  );
  return [
    makeCheck({
      id: 'artifact-content-by-http',
      verdict: byHttp ? 'pass' : 'fail',
      evidence: seen.value?.seq !== undefined ? { seq: seen.value.seq } : {},
      shortfall: byHttp
        ? null
        : `edge credential could not fetch the artifact bytes (${opened.status})`,
      durationMs: Date.now() - start,
      genuineEvidence: byHttp,
    }),
    makeCheck({
      id: 'artifact-content-by-tool',
      verdict: byTool ? 'pass' : 'fail',
      evidence: seen.value?.seq !== undefined ? { seq: seen.value.seq } : {},
      shortfall: byTool
        ? null
        : `no agent tool returns the shared file's words (${toolNote}; tools: ${tools.join(', ')})`,
      durationMs: Date.now() - start,
      genuineEvidence: byTool,
    }),
    makeCheck({
      id: 'artifact-content-by-search',
      verdict: bySearch ? 'pass' : 'fail',
      evidence: seen.value?.seq !== undefined ? { seq: seen.value.seq } : {},
      shortfall: bySearch
        ? null
        : `search_context does not reach the words inside the shared file (${searchNote})`,
      durationMs: Date.now() - start,
      genuineEvidence: bySearch,
    }),
  ];
}

// ---- play 5c: a voice conversation reaches the other investigators' agents --
//
// Voice as built is a consent-gated recording plus a transcript stream (the
// speech engine is mocked); there is no live audio. The play speaks two
// utterances as two humans and asks whether every agent can find the words.

export async function runVoiceTranscriptPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const m = marker('spoken');
  const [a, b] = ctx.investigators;
  let spoken: Awaited<ReturnType<typeof speakIntoVoiceRoom>>;
  try {
    spoken = await speakIntoVoiceRoom(ctx.owner, ctx.orgSlug, ctx.incidentId, [
      {
        speaker: a?.name ?? 'alice',
        text: `I am looking at the cache hit ratio and it collapsed right at the deploy ${m}`,
      },
      {
        speaker: b?.name ?? a?.name ?? 'bob',
        text: `Same here the origin latency went to four seconds so it is the TTL change ${m}`,
      },
    ]);
  } catch (err) {
    return [
      makeCheck({
        id: 'voice-segments-on-timeline',
        verdict: 'fail',
        evidence: {},
        shortfall: String(err),
        durationMs: Date.now() - start,
        genuineEvidence: false,
      }),
    ];
  }
  const raw = await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
  const segments = raw.filter((e) => e.type === 'voice.segment' && textOf(e).includes(m));
  ctx.log(
    `  ${spoken.finalsAppended} final segments appended; ${segments.length} voice.segment rows carry the marker`,
  );
  const checks: Check[] = [
    makeCheck({
      id: 'voice-segments-on-timeline',
      verdict: segments.length === 2 ? 'pass' : 'fail',
      evidence: segments[0]?.seq !== undefined ? { seq: segments[0].seq } : {},
      shortfall:
        segments.length === 2
          ? null
          : `expected 2 voice.segment rows with the marker, found ${segments.length}`,
      durationMs: Date.now() - start,
      genuineEvidence: segments.length === 2,
    }),
  ];
  const missed: string[] = [];
  const missedUpdates: string[] = [];
  for (const agent of ctx.agents) {
    // get_updates FIRST. The CLI parks live room events and, on the agent's
    // next tool call of any kind, flushes the server's classified delta onto
    // that result and advances its cursor. A search_context before this call
    // would therefore carry the spoken words itself and leave get_updates
    // with nothing new, which reads as a delivery gap when it is the opposite.
    const upd = await poll(
      async () => {
        const u = await agent.proc.call('get_updates', {});
        return u.includes(m) ? u : null;
      },
      15_000,
      1_500,
    );
    if (!upd.value) missedUpdates.push(agent.label);
    const found = await poll(
      async () => {
        const s = await agent.proc.call('search_context', { query: m });
        return s.includes('voice.segment') ? s : null;
      },
      15_000,
      1_500,
    );
    if (!found.value) missed.push(agent.label);
  }
  checks.push(
    makeCheck({
      id: 'voice-transcript-reaches-agents',
      verdict: missed.length === 0 ? 'pass' : 'fail',
      evidence: segments[0]?.seq !== undefined ? { seq: segments[0].seq } : {},
      shortfall:
        missed.length === 0
          ? null
          : `${missed.join(', ')}: search_context did not return the spoken segment`,
      durationMs: Date.now() - start,
      genuineEvidence: missed.length === 0,
    }),
    makeCheck({
      id: 'voice-transcript-in-get-updates',
      verdict: missedUpdates.length === 0 ? 'pass' : 'fail',
      evidence: {},
      shortfall:
        missedUpdates.length === 0
          ? null
          : `${missedUpdates.join(', ')}: get_updates counted the spoken segments as routine and never showed the words`,
      durationMs: Date.now() - start,
      genuineEvidence: missedUpdates.length === 0,
    }),
  );
  return checks;
}

// ---- play 6: the room knows who is here, and whose agent each one is -------

export async function runPresencePlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const presence = await readPresence(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
  const byLabel = new Map(presence.participants.map((p) => [p.edgeAgentLabel ?? '', p]));
  const missing = ctx.agents.filter((a) => !byLabel.has(a.label)).map((a) => a.label);
  const away = ctx.agents
    .filter((a) => byLabel.get(a.label)?.status !== 'present')
    .map((a) => a.label);
  const humans = new Set(ctx.agents.map((a) => byLabel.get(a.label)?.humanActorId).filter(Boolean));
  const expectedHumans = new Set(ctx.agents.map((a) => a.investigator.email)).size;
  const ok = missing.length === 0 && away.length === 0 && humans.size === expectedHumans;
  ctx.log(
    `  presence: ${presence.participants.length} participants, ${humans.size} distinct humans behind ${ctx.agents.length} agents`,
  );
  return [
    makeCheck({
      id: 'presence-roster',
      verdict: ok ? 'pass' : 'fail',
      evidence: {},
      shortfall: ok
        ? null
        : [
            missing.length ? `missing: ${missing.join(', ')}` : '',
            away.length ? `not present: ${away.join(', ')}` : '',
            humans.size !== expectedHumans
              ? `expected ${expectedHumans} distinct humans, presence shows ${humans.size}`
              : '',
          ]
            .filter(Boolean)
            .join('; '),
      durationMs: Date.now() - start,
      genuineEvidence: ok,
    }),
  ];
}

// ---- play 7: search finds an admitted finding from someone else -------------

export async function runSearchPlay(ctx: CollabContext, needle: string): Promise<Check[]> {
  const start = Date.now();
  const searcher = others(ctx, pickPublisher(ctx))[0] ?? ctx.agents[0];
  let text = '';
  try {
    text = await searcher.proc.call('search_context', { query: needle });
  } catch (err) {
    text = `search_context failed: ${String(err)}`;
  }
  const ok = text.includes(needle);
  return [
    makeCheck({
      id: 'search-finds-admitted-finding',
      verdict: ok ? 'pass' : 'fail',
      evidence: {},
      shortfall: ok
        ? null
        : `${searcher.label}: search_context("${needle}") did not return the admitted finding: ${text.slice(0, 160)}`,
      durationMs: Date.now() - start,
      genuineEvidence: ok,
    }),
  ];
}

// ---- plays 8 + 9: the room's own conversation, as agents and Beacon see it ---
//
// specs/20260921-101054-war-room-chat-context (T036; spec FR-021 / SC-003,
// research.md R7). Two plays about the HUMAN side of the room. Both post as the
// investigators themselves through the same `POST …/events` route a browser
// uses (chat.message and chat.reaction are human-only event types, and the
// server stamps the sender's display name), never through an agent.
//
//   reactions-visible-to-agents: A posts a message, B reacts "confirmed" to it,
//   and B's agent must see the `chat.reaction` row through its own tools.
//
//   beacon-quiet-on-room-talk: A and B exchange four plain statements (no
//   question mark, no `@agent`, no leading "Beacon", no question opener) and
//   Beacon must NOT take a turn on any of them; then A mentions `@agent` and
//   exactly one reply must arrive. This play needs a core-api whose
//   `CHAT_REACTION_ALWAYS_REPLY` is unset or `false` (the default since this
//   feature; the 2026-09-13 "always reply" directive was reversed by R7) — with
//   it on, Beacon answers every line and the quiet half fails by design. The
//   reply half is the ONE place in this harness that needs a model behind
//   core-api (the same Beacon the feature-119 `chat-reply` check waits on), so it
//   polls up to five minutes like that check; `--skip=quiet` leaves it out of a
//   model-less run.

/** The `chat.reaction` payload as a human posts it (`ChatReactionPayloadSchema`). */
export type ReactionKind = 'on_it' | 'confirmed' | 'ruled_out' | 'pin';

/** Mirrors `isQuestionOrMention` + `isDirectedAddress` in
 * `apps/core-api/src/diagnosis/reaction-policy.ts`: true when the text is
 * plain room talk that must never earn Beacon a turn — no mention, no leading
 * "Beacon", no trailing `?`, no question opener. Kept here, tested, so the
 * play's fixture lines cannot drift into something the policy treats as a
 * question. */
export function isPlainRoomTalk(text: string, mention = '@agent'): boolean {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (t.toLowerCase().includes(mention.toLowerCase())) return false;
  if (/^beacon\s*[:,]?\s+/i.test(t) || /^beacon$/i.test(t)) return false;
  if (t.endsWith('?')) return false;
  return !/^(who|what|when|where|why|how|which|is|are|was|were|do|does|did|can|could|should|would|will|has|have|any|status|update)\b/i.test(
    t,
  );
}

/** The four statements A and B trade. Each carries the run's marker so the
 * rows are unmistakably this play's, and each is asserted plain by the test. */
export function roomTalkLines(m: string): string[] {
  return [
    `${m} I am looking at the cache tier now, hit ratio dropped right after the deploy`,
    `${m} same here, origin p99 went from under two hundred ms to four seconds`,
    `${m} the TTL change in the deploy looks like the thing, checking the config diff`,
    `${m} agreed, I will pull the rollout timeline next`,
  ];
}

/** The mention that must earn exactly one turn once the room has gone quiet. */
export const DIRECTED_QUESTION = '@agent what changed?';

/** Every `agent.message` that replies (`inReplyToSeq`) to a row in [from, to]. */
export function repliesInRange(events: TimelineEvent[], from: number, to: number): TimelineEvent[] {
  return events.filter((e) => {
    if (e.type !== 'agent.message') return false;
    const r = e.payload?.['inReplyToSeq'];
    return typeof r === 'number' && r >= from && r <= to;
  });
}

/** The `chat.reaction` row of `kind` targeting `targetSeq`, if present. */
export function findReaction(events: TimelineEvent[], targetSeq: number, kind: ReactionKind): TimelineEvent | undefined {
  return events.find(
    (e) => e.type === 'chat.reaction' && e.payload?.['targetSeq'] === targetSeq && e.payload?.['kind'] === kind,
  );
}

/** Append a human-only event as `who`, retrying once on a 409 with a freshly
 * read `expectedSeq` (the optimistic-concurrency pattern `checks/chat.ts` uses).
 * Returns the seq the row landed at. */
async function appendAsHuman(
  ctx: CollabContext,
  who: Investigator,
  type: 'chat.message' | 'chat.reaction',
  payload: Record<string, unknown>,
): Promise<number> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const timeline = await readTimeline(who.accessToken, ctx.orgSlug, ctx.incidentId);
    const expectedSeq = timeline.reduce((max, e) => Math.max(max, e.seq ?? 0), 0) + 1;
    const res = await api(`/o/${ctx.orgSlug}/incidents/${ctx.incidentId}/events`, {
      method: 'POST',
      token: who.accessToken,
      body: { type, expectedSeq, payload },
    });
    if (res.ok) {
      const row = (await res.json()) as { seq?: number };
      return typeof row.seq === 'number' ? row.seq : expectedSeq;
    }
    if (res.status === 409 && attempt === 0) continue;
    throw new Error(`${type} post as ${who.name} failed: ${res.status} ${await res.text()}`);
  }
  throw new Error(`${type} post as ${who.name} lost the seq race twice`);
}

/** Two distinct humans when the run has them (the play is about what crosses
 * between people); the owner twice otherwise, and the check says so. */
function twoHumans(ctx: CollabContext): { a: Investigator; b: Investigator; distinct: boolean } {
  const a = ctx.investigators[0];
  const b = ctx.investigators.find((i) => i !== a);
  return { a, b: b ?? a, distinct: Boolean(b) };
}

export async function runReactionsVisiblePlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const id = 'reactions-visible-to-agents';
  const { a, b, distinct } = twoHumans(ctx);
  const observer = ctx.agents.find((ag) => ag.investigator === b) ?? ctx.agents[0];
  const m = marker('react');

  const targetSeq = await appendAsHuman(ctx, a, 'chat.message', {
    text: `${m} I think the deploy is the trigger, marking it on the board`,
    actorType: 'human',
  });
  ctx.log(`  ${a.name} posted chat.message seq ${targetSeq}`);
  const reactionSeq = await appendAsHuman(ctx, b, 'chat.reaction', { targetSeq, kind: 'confirmed' });
  const publishedAt = Date.now();
  ctx.log(`  ${b.name} reacted confirmed → chat.reaction seq ${reactionSeq}`);

  // The row must reach B's agent through its own read; get_updates first so a
  // read_timeline does not drain the delta the way the voice play records.
  const viaUpdates = await poll(
    async () => {
      const text = await observer.proc.call('get_updates', {});
      return text.includes('chat.reaction') || text.includes(`#${reactionSeq}`) ? text : null;
    },
    Math.min(ctx.observeTimeoutMs, 20_000),
  );
  const viaTimeline = await poll(
    async () => findReaction(await agentTimeline(observer), targetSeq, 'confirmed') ?? null,
    ctx.observeTimeoutMs,
  );
  const seen = viaTimeline.value !== null;
  ctx.deliveries.push({
    play: id,
    publisher: b.name,
    observer: observer.label,
    publishedAt,
    visibleAt: seen ? Date.now() : null,
    latencyMs: seen ? Date.now() - publishedAt : null,
    polls: viaTimeline.polls,
    tool: 'read_timeline',
    ...(seen ? { seq: viaTimeline.value!.seq } : {}),
  });
  ctx.log(
    `  ${observer.label} ${seen ? 'saw' : 'did NOT see'} the chat.reaction row via read_timeline (${viaTimeline.polls} polls, ${viaTimeline.elapsedMs}ms); get_updates ${viaUpdates.value ? 'carried' : 'did not carry'} it`,
  );
  return [
    makeCheck({
      id,
      verdict: seen ? 'pass' : 'fail',
      evidence: seen ? { seq: viaTimeline.value!.seq } : {},
      shortfall: seen
        ? null
        : `${observer.label}: read_timeline never showed chat.reaction{targetSeq:${targetSeq},kind:confirmed} within ${ctx.observeTimeoutMs}ms${distinct ? '' : ' (single-user run: the reactor was the author)'}`,
      durationMs: Date.now() - start,
      genuineEvidence: seen && distinct,
    }),
  ];
}

/** The organization's question grace, from the same governance route the admin
 * panel edits; the product default when unset or when the server predates it. */
async function readQuestionGraceMs(ctx: CollabContext): Promise<number> {
  const fallback = 20_000;
  try {
    const res = await api(`/o/${ctx.orgSlug}/governance-settings`, { token: ctx.owner.accessToken });
    if (!res.ok) return fallback;
    const body = (await res.json()) as { chatQuestionGraceMs?: number | null };
    return typeof body.chatQuestionGraceMs === 'number' ? body.chatQuestionGraceMs : fallback;
  } catch {
    return fallback;
  }
}

const DIRECTED_REPLY_TIMEOUT_MS = 5 * 60_000;

export async function runBeaconQuietPlay(ctx: CollabContext): Promise<Check[]> {
  const start = Date.now();
  const id = 'beacon-quiet-on-room-talk';
  const { a, b } = twoHumans(ctx);
  const m = marker('talk');
  const lines = roomTalkLines(m);

  const seqs: number[] = [];
  for (const [i, text] of lines.entries()) {
    seqs.push(await appendAsHuman(ctx, i % 2 === 0 ? a : b, 'chat.message', { text, actorType: 'human' }));
  }
  const from = seqs[0];
  const to = seqs[seqs.length - 1];
  const graceMs = await readQuestionGraceMs(ctx);
  const quietWaitMs = 2 * graceMs + 5_000;
  ctx.log(`  ${a.name} and ${b.name} traded ${lines.length} plain lines (seq ${from}..${to}); waiting ${quietWaitMs}ms (2× grace ${graceMs}ms + 5s)`);
  await new Promise((r) => setTimeout(r, quietWaitMs));

  const afterQuiet = await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
  const unwanted = repliesInRange(afterQuiet, from, to);
  const quiet = unwanted.length === 0;
  ctx.log(`  Beacon ${quiet ? 'stayed quiet' : `replied ${unwanted.length}× to room talk (seq ${unwanted.map((e) => e.seq).join(', ')})`}`);
  const checks: Check[] = [
    makeCheck({
      id,
      verdict: quiet ? 'pass' : 'fail',
      evidence: unwanted[0]?.seq !== undefined ? { seq: unwanted[0].seq } : {},
      shortfall: quiet
        ? null
        : `${unwanted.length} agent.message row(s) reply to plain human-to-human lines ${from}..${to} (is CHAT_REACTION_ALWAYS_REPLY still on?)`,
      durationMs: Date.now() - start,
      genuineEvidence: quiet,
    }),
  ];

  // Then a mention: exactly one turn.
  const askedSeq = await appendAsHuman(ctx, a, 'chat.message', { text: `${DIRECTED_QUESTION} ${m}`, actorType: 'human' });
  ctx.log(`  ${a.name} asked "${DIRECTED_QUESTION}" at seq ${askedSeq}; waiting up to ${DIRECTED_REPLY_TIMEOUT_MS}ms for one reply`);
  const reply = await poll(
    async () => {
      const events = await readTimeline(ctx.owner.accessToken, ctx.orgSlug, ctx.incidentId);
      const hits = repliesInRange(events, askedSeq, askedSeq);
      return hits.length > 0 ? hits : null;
    },
    DIRECTED_REPLY_TIMEOUT_MS,
    3_000,
  );
  const replies = reply.value ?? [];
  const text = String(replies[0]?.payload?.['text'] ?? '');
  const one = replies.length === 1 && text.trim().length > 0;
  ctx.log(`  ${replies.length} reply(ies) to the mention after ${reply.elapsedMs}ms`);
  checks.push(
    makeCheck({
      id: 'beacon-replies-when-mentioned',
      verdict: one ? 'pass' : 'fail',
      evidence: replies[0]?.seq !== undefined ? { seq: replies[0].seq } : {},
      shortfall: one
        ? null
        : replies.length === 0
          ? `no agent.message replied to the @agent mention at seq ${askedSeq} within ${DIRECTED_REPLY_TIMEOUT_MS}ms (is a model behind core-api?)`
          : `expected exactly one reply to seq ${askedSeq}, found ${replies.length}`,
      durationMs: Date.now() - start,
      genuineEvidence: one,
    }),
  );
  return checks;
}
