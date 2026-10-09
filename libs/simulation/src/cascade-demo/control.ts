// cascade-demo local control: the small files seed, live and the one-shot
// commands keep beside each other.
//
//   <base>.seed.json   written by seed only: run id, seed, zone, anchor, the network's ids
//   <base>.live.json   written by live only: the events it applied and how far it has written
//   <base>.cmd.jsonl   appended by arm / fault / heal / drift; consumed by live
//
// <base> is $SIM_CASCADE_BASE (default /tmp/cascade-demo). Seed and live never
// write the same file, so a re-seed while live is running cannot be clobbered;
// live notices the new run id and reloads.

import { appendFileSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import type { CascadeEvent, Infra } from './model';

export const DEFAULT_BASE = '/tmp/cascade-demo';

export interface CascadePaths {
  seed: string;
  live: string;
  commands: string;
}

export function cascadePaths(env: NodeJS.ProcessEnv = process.env): CascadePaths {
  const base = env.SIM_CASCADE_BASE || DEFAULT_BASE;
  return { seed: `${base}.seed.json`, live: `${base}.live.json`, commands: `${base}.cmd.jsonl` };
}

/** What seed leaves behind for live: enough to rebuild the exact same timeline. */
export interface SeedRecord {
  runId: string;
  seed: number;
  zone: number;
  anchorMs: number;
  infra: Infra;
  endpoint: string;
  createdAt: string;
}

export interface AlertRecord {
  key: string;
  at: number;
  text: string;
  /** When the alert cleared; absent while it is still firing. */
  clearedAt?: number;
}

/** Live's own progress. */
export interface LiveRecord {
  runId: string;
  events: CascadeEvent[];
  /** Log lines are written up to (not including) this instant. */
  lastLogMs: number;
  /** Start of the last minute whose count series were written. */
  lastCountedMinuteMs: number;
  alerts: AlertRecord[];
  driftRuns: number;
}

export type CommandName = 'arm' | 'fault' | 'heal' | 'drift';

export interface Command {
  cmd: CommandName;
  /** For `arm`: the fault fires between these many minutes from when live picks the command up. */
  minMin?: number;
  maxMin?: number;
  issuedAt: number;
}

function atomicWrite(path: string, text: string): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

export function writeJson(path: string, value: unknown): void {
  atomicWrite(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function removeFile(path: string): void {
  if (existsSync(path)) unlinkSync(path);
}

export function queueCommand(path: string, command: Command): void {
  appendFileSync(path, `${JSON.stringify(command)}\n`);
}

/** Take every queued command, oldest first, leaving the queue empty. */
export function takeCommands(path: string): Command[] {
  if (!existsSync(path)) return [];
  const taken = `${path}.${process.pid}.taken`;
  try {
    renameSync(path, taken);
  } catch {
    return [];
  }
  const out: Command[] = [];
  for (const line of readFileSync(taken, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as Command);
    } catch {
      // A torn line is dropped; the person re-issues the command.
    }
  }
  unlinkSync(taken);
  return out;
}

/** `3-8`, `5` or `3..8` as a [min, max] window in minutes. */
export function parseWindow(text: string | undefined, fallback: [number, number]): [number, number] {
  if (!text) return fallback;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:(?:-|\.\.)\s*(\d+(?:\.\d+)?))?\s*$/.exec(text);
  if (!m) return fallback;
  const a = Number(m[1]);
  const b = m[2] !== undefined ? Number(m[2]) : a;
  return [Math.min(a, b), Math.max(a, b)];
}
