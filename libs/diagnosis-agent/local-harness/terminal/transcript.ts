// terminal/transcript.ts — score the session from what the agent host itself
// recorded.
//
// Claude Code writes every session under
// `~/.claude/projects/<cwd, with / and . as ->/<sessionId>.jsonl`, one JSON
// object per line: user prompts, assistant messages (text and tool_use
// blocks), tool results, and "attachment" rows for hook output — including
// `hook_additional_context` (what the UserPromptSubmit hook injected) and the
// Stop hook's feedback, which arrives as a user row starting "Stop hook
// feedback:". That file is a better witness than the screen: it has
// timestamps, and it shows what reached the MODEL, not only what was painted.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { splitCited } from './classify';
import type { DigestRecord, Injection, InjectionDelivery, StopBlockRecord, TurnRecord } from './types';

export function claudeProjectDir(cwd: string): string {
  return join(homedir(), '.claude', 'projects', cwd.replace(/[/.]/g, '-'));
}

/** The session file Claude Code created for this run's cwd after `startedAt`. */
export function findSessionFile(cwd: string, startedAt: number): string | null {
  const dir = claudeProjectDir(cwd);
  if (!existsSync(dir)) return null;
  const candidates = readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => join(dir, f))
    .filter((p) => statSync(p).mtimeMs >= startedAt - 5_000)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return candidates[0] ?? null;
}

interface Row {
  type?: string;
  timestamp?: string;
  isSidechain?: boolean;
  message?: { role?: string; content?: unknown };
  attachment?: { type?: string; content?: unknown; hookName?: string };
  toolUseResult?: unknown;
}

function ts(row: Row): number {
  return row.timestamp ? Date.parse(row.timestamp) : 0;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        const block = b as { type?: string; text?: string; content?: unknown };
        if (block.type === 'text' && block.text) return block.text;
        if (block.type === 'tool_result') return textOf(block.content);
        return '';
      })
      .join('\n');
  }
  return '';
}

export interface ParsedSession {
  turns: TurnRecord[];
  /** Every timestamped chunk of text that entered the session, for latency matching. */
  arrivals: Array<{ at: number; text: string; channel: 'hook' | 'tool' | 'assistant' }>;
  handoffToSubagent: boolean;
  handoffMs: number | null;
}

export function parseSession(path: string): ParsedSession {
  const rows: Row[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as Row);
    } catch {
      /* partial line */
    }
  }

  const turns: TurnRecord[] = [];
  const arrivals: ParsedSession['arrivals'] = [];
  let cur: TurnRecord | null = null;
  let linkAt: number | null = null;
  let handoffAt: number | null = null;
  let handoffToSubagent = false;

  for (const row of rows) {
    if (row.isSidechain) continue;
    const m = row.message ?? {};
    const content = m.content;

    if (row.type === 'user' && typeof content === 'string') {
      // The host delivers a background agent's result and other system notes
      // as user rows; they are arrivals into the session, not the human typing.
      if (/^\s*<(task-notification|system-reminder)/.test(content)) {
        arrivals.push({ at: ts(row), text: content, channel: 'tool' });
        continue;
      }
      if (content.startsWith('Stop hook feedback:')) {
        if (cur) {
          const split = splitCited(content);
          const block: StopBlockRecord = { at: ts(row), ...split, plumbingOnly: split.cited.length > 0 && split.substantive.length === 0 };
          cur.stopBlocks.push(block);
          arrivals.push({ at: ts(row), text: content, channel: 'hook' });
        }
        continue;
      }
      if (cur) cur.endedAt = cur.endedAt ?? ts(row);
      cur = {
        index: turns.length,
        prompt: content.slice(0, 200),
        startedAt: ts(row),
        endedAt: null,
        durationMs: null,
        toolCalls: [],
        landfallCalls: 0,
        digests: [],
        stopBlocks: [],
        askedHuman: false,
        lastAssistantText: '',
        permissionPrompts: 0,
      };
      turns.push(cur);
      if (turns.length === 1 && /https?:\/\/\S+\/j\/\S+/.test(content)) linkAt = ts(row);
      continue;
    }

    if (row.type === 'attachment' && row.attachment?.type === 'hook_additional_context') {
      const text = Array.isArray(row.attachment.content) ? (row.attachment.content as string[]).join('\n') : String(row.attachment.content ?? '');
      const split = splitCited(text);
      const total = Number(/(\d+) update\(s\)/.exec(text)?.[1] ?? split.cited.length);
      const digest: DigestRecord = { at: ts(row), total, substantive: split.substantive, plumbing: split.plumbing };
      if (cur) cur.digests.push(digest);
      arrivals.push({ at: ts(row), text, channel: 'hook' });
      continue;
    }

    if (row.type === 'user' && Array.isArray(content)) {
      // tool results
      const text = textOf(content);
      if (text) arrivals.push({ at: ts(row), text, channel: 'tool' });
      continue;
    }

    if (row.type === 'assistant' && Array.isArray(content)) {
      for (const b of content as Array<{ type?: string; name?: string; input?: Record<string, unknown>; text?: string }>) {
        if (b.type === 'tool_use' && b.name) {
          if (cur) {
            cur.toolCalls.push(b.name);
            if (b.name.startsWith('mcp__landfall')) cur.landfallCalls += 1;
          }
          if (b.name === 'Agent' && linkAt && !handoffAt) {
            const sub = String(b.input?.['subagent_type'] ?? '');
            const desc = String(b.input?.['description'] ?? '') + String(b.input?.['prompt'] ?? '');
            if (/landfall|war room|incident/i.test(desc) || sub === 'fork') {
              handoffAt = ts(row);
              handoffToSubagent = true;
            }
          }
        } else if (b.type === 'text' && b.text) {
          if (cur) cur.lastAssistantText = b.text;
          arrivals.push({ at: ts(row), text: b.text, channel: 'assistant' });
        }
      }
      if (cur) cur.endedAt = ts(row);
    }
  }

  for (const t of turns) {
    t.durationMs = t.endedAt ? t.endedAt - t.startedAt : null;
    const tail = t.lastAssistantText.trim().split(/\n+/).pop() ?? '';
    t.askedHuman = /\?\s*$/.test(tail) || /\b(want me to|should I|let me know if|do you want)\b/i.test(tail);
  }

  return { turns, arrivals, handoffToSubagent, handoffMs: linkAt && handoffAt ? handoffAt - linkAt : null };
}

/** Match each injection's text against everything that entered the session. */
export function deliveries(injections: Injection[], parsed: ParsedSession): InjectionDelivery[] {
  return injections.map((inj) => {
    const needle = inj.text.slice(0, 48);
    const words = inj.text.split(/\s+/).slice(0, 6).join(' ');
    const hit = (a: { text: string }) => a.text.includes(needle) || a.text.includes(words);
    const reached = parsed.arrivals.filter((a) => a.at >= inj.postedAt && a.channel !== 'assistant' && hit(a)).sort((a, b) => a.at - b.at)[0];
    const surfaced = parsed.arrivals
      .filter((a) => a.at >= inj.postedAt && a.channel === 'assistant' && (hit(a) || mentions(a.text, inj)))
      .sort((a, b) => a.at - b.at)[0];
    const promptsUntil = reached ? parsed.turns.filter((t) => t.startedAt > inj.postedAt && t.startedAt <= reached.at).length : null;
    return {
      id: inj.id,
      kind: inj.kind,
      as: inj.as,
      postedAt: inj.postedAt,
      reachedSessionAt: reached?.at ?? null,
      surfacedToHumanAt: surfaced?.at ?? null,
      promptsUntilReached: promptsUntil,
      latencyToSessionMs: reached ? reached.at - inj.postedAt : null,
      latencyToHumanMs: surfaced ? surfaced.at - inj.postedAt : null,
    };
  });
}

/** Loose paraphrase check: the agent told the human about the item without quoting it. */
function mentions(text: string, inj: Injection): boolean {
  const key = inj.text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 5);
  const distinct = Array.from(new Set(key)).slice(0, 12);
  const lower = text.toLowerCase();
  const hits = distinct.filter((w) => lower.includes(w)).length;
  return distinct.length >= 4 && hits >= Math.ceil(distinct.length * 0.4) && (lower.includes(inj.as) || lower.includes('room'));
}
