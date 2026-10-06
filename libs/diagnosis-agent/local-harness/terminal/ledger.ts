// terminal/ledger.ts — the scorecard, and how it is written down.
import { readFileSync } from 'node:fs';
import type { InjectionDelivery, Ledger, PermissionMode, TurnRecord } from './types';

const LANDFALL_MARKERS = ['landfall hooks', 'Do not conclude yet', 'reached this Landfall war room', 'Stop hook error', 'Called landfall', 'vote requested'];

/** Lines a person would read as Landfall talking, in the session's final
 * scrollback: what they could actually scroll back through. Counting frames
 * of the cast instead counted every repaint of an unchanged row, and Claude
 * Code repaints the whole screen whenever something above the prompt changes
 * (the Claude Code mod's band, for one), so it rose with redraws, not words. */
export function countLandfallRows(scrollback: string): number {
  return scrollback.split('\n').filter((row) => LANDFALL_MARKERS.some((m) => row.includes(m))).length;
}

/** The old frame count, for a run with no scrollback captured. */
export function countLandfallLines(castPath: string): number {
  let n = 0;
  for (const line of readFileSync(castPath, 'utf8').split('\n')) {
    if (!line.startsWith('[')) continue;
    try {
      const evt = JSON.parse(line) as [number, string, string];
      if (evt[1] !== 'o') continue;
      if (LANDFALL_MARKERS.some((m) => evt[2].includes(m))) n += 1;
    } catch {
      /* header or partial line */
    }
  }
  return n;
}

export function buildLedger(input: {
  runId: string;
  agent: string;
  permissionMode: PermissionMode;
  script: string;
  scenarioKey: string;
  orgSlug: string;
  incidentId: string;
  cliVersion: string;
  agentVersion: string;
  startedAt: number;
  endedAt: number;
  turns: TurnRecord[];
  injections: InjectionDelivery[];
  permissionPrompts: number;
  landfallLinesOnScreen: number;
  handoffMs: number | null;
  handoffToSubagent: boolean;
  statusLine: Array<{ t: number; text: string }>;
  readers: Ledger['readers'];
  files: Record<string, string>;
}): Ledger {
  const { turns } = input;
  const digests = turns.flatMap((t) => t.digests);
  const blocks = turns.flatMap((t) => t.stopBlocks);
  return {
    runId: input.runId,
    agent: input.agent,
    permissionMode: input.permissionMode,
    script: input.script,
    scenarioKey: input.scenarioKey,
    orgSlug: input.orgSlug,
    incidentId: input.incidentId,
    cliVersion: input.cliVersion,
    agentVersion: input.agentVersion,
    startedAt: new Date(input.startedAt).toISOString(),
    endedAt: new Date(input.endedAt).toISOString(),
    turns,
    injections: input.injections,
    totals: {
      prompts: turns.length,
      permissionPrompts: input.permissionPrompts,
      stopBlocks: blocks.length,
      stopBlocksPlumbingOnly: blocks.filter((b) => b.plumbingOnly).length,
      digests: digests.length,
      digestsPlumbingOnly: digests.filter((d) => d.substantive.length === 0).length,
      digestPlumbingRows: digests.reduce((n, d) => n + d.plumbing.length, 0),
      digestSubstantiveRows: digests.reduce((n, d) => n + d.substantive.length, 0),
      questionsToHuman: turns.filter((t) => t.askedHuman).length,
      landfallCalls: turns.reduce((n, t) => n + t.landfallCalls, 0),
      stopBlockSeconds: Math.round(
        turns.reduce((s, t) => {
          if (!t.stopBlocks.length || !t.endedAt) return s;
          return s + (t.endedAt - t.stopBlocks[0].at) / 1000;
        }, 0),
      ),
      landfallLinesOnScreen: input.landfallLinesOnScreen,
      handoffMs: input.handoffMs,
      handoffToSubagent: input.handoffToSubagent,
    },
    statusLine: input.statusLine,
    readers: input.readers,
    files: input.files,
  };
}

const sec = (ms: number | null): string => (ms === null ? '—' : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);

export function renderMarkdown(ledger: Ledger, leaks: Array<{ seq: number; type: string; matched: string[] }>): string {
  const t = ledger.totals;
  const lines: string[] = [];
  lines.push(`# Investigator terminal run ${ledger.runId}`);
  lines.push('');
  lines.push(
    `${ledger.agent} · permissions **${ledger.permissionMode}** · script **${ledger.script}** · scenario ${ledger.scenarioKey} · CLI ${ledger.cliVersion} · ${ledger.agentVersion}`,
  );
  lines.push(`${ledger.startedAt} → ${ledger.endedAt} · incident ${ledger.incidentId} (${ledger.orgSlug})`);
  lines.push('');
  lines.push('## Interruptions');
  lines.push('');
  lines.push('| measure | value |');
  lines.push('|---|---|');
  lines.push(`| human prompts | ${t.prompts} |`);
  lines.push(`| permission prompts | ${t.permissionPrompts} |`);
  lines.push(`| Stop-hook blocks | ${t.stopBlocks} (${t.stopBlocksPlumbingOnly} cited plumbing only) |`);
  lines.push(`| seconds from a Stop-hook block to the turn actually ending | ${t.stopBlockSeconds} |`);
  lines.push(`| prompt digests | ${t.digests} (${t.digestsPlumbingOnly} plumbing only; ${t.digestSubstantiveRows} substantive rows vs ${t.digestPlumbingRows} plumbing rows) |`);
  lines.push(`| turns ending in a question to the human | ${t.questionsToHuman} |`);
  lines.push(`| Landfall tool calls from the main session | ${t.landfallCalls} |`);
  lines.push(`| Landfall lines on screen (final scrollback) | ${t.landfallLinesOnScreen} |`);
  lines.push(`| link → background investigator | ${t.handoffToSubagent ? sec(t.handoffMs) : 'no handoff: the main session took the room'} |`);
  lines.push('');
  lines.push('## Staleness: injected room items');
  lines.push('');
  lines.push('| item | from | reached the session | prompts until then | agent told the human |');
  lines.push('|---|---|---|---|---|');
  for (const d of ledger.injections) {
    lines.push(`| ${d.id} (${d.kind}) | ${d.as} | ${d.reachedSessionAt ? sec(d.latencyToSessionMs) : 'never'} | ${d.promptsUntilReached ?? '—'} | ${d.surfacedToHumanAt ? sec(d.latencyToHumanMs) : 'no'} |`);
  }
  lines.push('');
  lines.push('## Status line (the passive channel)');
  lines.push('');
  if (!ledger.statusLine.length || ledger.statusLine.every((s) => !s.text)) {
    lines.push('No Landfall status line was painted during the run (not installed, or the host never rendered it).');
  } else {
    const t0 = Date.parse(ledger.startedAt);
    lines.push('| at | line |');
    lines.push('|---|---|');
    for (const s of ledger.statusLine) lines.push(`| ${Math.round((s.t - t0) / 1000)} s | ${s.text || '(none)'} |`);
    for (const d of ledger.injections) {
      const after = ledger.statusLine.find((s) => s.t >= d.postedAt && /\d+ new/.test(s.text));
      lines.push('');
      lines.push(`- ${d.id}: ${after ? `status line showed "new" ${sec(after.t - d.postedAt)} after it was posted` : 'the status line never showed it as new'}`);
    }
  }
  lines.push('');
  lines.push('## Readers (the room daemon\'s view)');
  lines.push('');
  if (!ledger.readers.length) {
    lines.push('No room daemon answered; this CLI keeps one cursor per process.');
  } else {
    lines.push('| room | reader | kind | host | cursor | connected |');
    lines.push('|---|---|---|---|---|---|');
    for (const room of ledger.readers) {
      for (const r of room.readers) lines.push(`| ${room.incidentId.slice(0, 8)}… ${room.connection} | ${r.name} | ${r.kind} | ${r.host || '—'} | ${r.cursor} | ${r.connected ? 'yes' : 'no'} |`);
    }
  }
  lines.push('');
  lines.push('## Turns');
  lines.push('');
  lines.push('| # | the human typed | turn | tools (landfall) | digest | Stop hook | asked human |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const turn of ledger.turns) {
    const digest = turn.digests.length
      ? turn.digests.map((d) => `${d.substantive.length} real / ${d.plumbing.length} plumbing`).join('; ')
      : '—';
    const stop = turn.stopBlocks.length ? turn.stopBlocks.map((b) => (b.plumbingOnly ? `blocked on plumbing (${b.cited.join(', ')})` : `blocked on ${b.substantive.join(', ')}`)).join('; ') : 'passed';
    lines.push(`| ${turn.index + 1} | ${turn.prompt.replace(/\|/g, '\\|').slice(0, 70)} | ${sec(turn.durationMs)} | ${turn.toolCalls.length} (${turn.landfallCalls}) | ${digest} | ${stop} | ${turn.askedHuman ? 'yes' : 'no'} |`);
  }
  lines.push('');
  lines.push('## Workspace content that reached the room');
  lines.push('');
  if (!leaks.length) lines.push('None. Nothing from the investigator\'s own repository appeared in the room.');
  else for (const l of leaks) lines.push(`- seq ${l.seq} ${l.type}: ${l.matched.join(', ')}`);
  lines.push('');
  lines.push('## Files');
  lines.push('');
  for (const [k, v] of Object.entries(ledger.files)) lines.push(`- ${k}: \`${v}\``);
  lines.push('');
  return lines.join('\n');
}
