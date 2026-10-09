// web-edge-demo local control: the state file a person (or `reset`) edits to switch
// the live ticker, plus the two small JSON records seed and live keep beside it.
//
//   $SIM_CONTROL_FILE            fault | fixing | healthy   (default /tmp/web-edge-demo.state)
//   <same base>.seed.json        written by seed only: run id, seed, anchor, canary time
//   <same base>.live.json        written by live only: transitions applied, write progress
//
// Seed and live never write the same JSON file, so a re-seed while live is running
// cannot be clobbered; live notices the new run id and reloads.

import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { DEMO_STATES, type DemoState, type DemoTransition } from './story';

export const DEFAULT_CONTROL_FILE = '/tmp/web-edge-demo.state';

export interface DemoPaths {
  control: string;
  seed: string;
  live: string;
}

export function demoPaths(env: NodeJS.ProcessEnv = process.env): DemoPaths {
  const control = env.SIM_CONTROL_FILE || DEFAULT_CONTROL_FILE;
  const base = control.replace(/\.state$/, '');
  return {
    control,
    seed: env.SIM_SEED_FILE || `${base}.seed.json`,
    live: env.SIM_LIVE_FILE || `${base}.live.json`,
  };
}

/** `fault` / `fixing` / `healthy` (case and whitespace tolerant), else undefined. */
export function parseControlState(text: string): DemoState | undefined {
  const word = text.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return (DEMO_STATES as readonly string[]).includes(word) ? (word as DemoState) : undefined;
}

export function readControl(path: string): DemoState | undefined {
  try {
    return parseControlState(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function atomicWrite(path: string, text: string): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function writeControl(path: string, state: DemoState): void {
  atomicWrite(path, `${state}\n`);
}

/** What seed leaves behind for live: enough to rebuild the exact same timeline. */
export interface SeedRecord {
  runId: string;
  seed: number;
  /** Minute-aligned seed instant; the backfill covers [anchorMs - 60 min, anchorMs). */
  anchorMs: number;
  canaryAt: number;
  endpoint: string;
  createdAt: string;
}

/** Live's own progress: transitions it applied and how far it has written. */
export interface LiveRecord {
  runId: string;
  transitions: DemoTransition[];
  /** Log lines are written up to (not including) this instant. */
  lastLogMs: number;
  /** Start of the last minute whose count series were written. */
  lastCountedMinuteMs: number;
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
