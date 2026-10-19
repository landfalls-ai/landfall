// collab/types.ts — shared shapes for the multi-investigator collaboration harness.
//
// Background: `.specify/local-investigation-harness/MULTI-INVESTIGATOR-RESEARCH.md`
// (2026-08-25) found that every existing test surface is one org, one user, one
// scripted agent, and designed a "collab mode": N members of one organization,
// each with their own agent(s), all in one war room, driven by choreographed
// plays that assert "A shares X, B observes Y within Z". This directory is that
// mode. It reuses the feature-119 harness's driver (`../mcp-investigator.ts`),
// report shape (`../report.ts`) and API helper (`../bootstrap.ts`).
import type { McpProcess } from '../mcp-investigator';

/** One human member of the harness organization, with a live web session. */
export interface Investigator {
  /** Short handle used in labels and directories: `alice`, `bob`, ... */
  name: string;
  email: string;
  /** Present for harness-generated users and for users whose file entry leaves
   * the password out (derived locally); absent for users whose file supplied
   * one, which is never persisted. */
  password?: string;
  accessToken: string;
  /** The role the members listing reports after bootstrap, which can differ
   * from the one asked for: a role is set only at invite time, so a member an
   * earlier run created keeps what it was given. */
  role: string;
  /** The user's id, once known (from the members listing). */
  userId?: string;
  /** Set only for a user who belongs to a SECOND organization (its slug) and
   * to none of the harness org: its role is that organization's. Such a user
   * has no agent and is in no play; it is the other tenant's side of an
   * isolation check. */
  org?: string;
}

/** One running `landfall serve` process, joined to the incident as an agent of
 * exactly one investigator. */
export interface AgentHandle {
  /** `<investigator>-<n>` — also the room label. */
  label: string;
  investigator: Investigator;
  proc: McpProcess;
  /** Per-agent isolated home: workspace (cwd), config, state. */
  dir: string;
  joinMode: 'link' | 'token';
  joinedAt: number;
}

/** A measured delivery: something one agent published that another agent then
 * observed through its own tool calls. */
export interface DeliveryRecord {
  play: string;
  publisher: string;
  observer: string;
  /** Wall-clock when the publisher's tool call returned. */
  publishedAt: number;
  /** Wall-clock when the observer first saw it, or null if it never did. */
  visibleAt: number | null;
  latencyMs: number | null;
  /** Observer tool calls made before it was visible (1 = first poll saw it). */
  polls: number;
  /** The observer tool the item was seen through. */
  tool: string;
  /** Timeline seq of the item, when known. */
  seq?: number;
}

export interface GateStatus {
  /** The org-level mode (`on` | `shadow` | `off`), as configured. */
  mode: string;
  /** The product-level kill switch (`ADMISSION_GATE_ENABLED` in core-api). */
  productEnabled: boolean;
  /** Effective enforcement: `productEnabled && mode === 'on'`. */
  enforcing: boolean;
  /** True if this run switched the org's mode to `on` itself. */
  switchedOn: boolean;
}

/** What the harness does with the room once the plays are over. `archive` is
 * the default because an open room folds the next alert of the same scenario
 * into itself (alert dedup), so a repeated run would test one room N times;
 * `resolve` is for a run that should feed the postmortem and the second brain;
 * `keep` leaves the room as the plays left it. */
export const END_MODES = ['resolve', 'archive', 'keep'] as const;
export type EndMode = (typeof END_MODES)[number];

export function parseEndMode(raw: string | undefined, fallback: EndMode): EndMode {
  if (raw === undefined) return fallback;
  if ((END_MODES as readonly string[]).includes(raw)) return raw as EndMode;
  throw new Error(`--end must be one of ${END_MODES.join(', ')}, got "${raw}"`);
}

export interface CollabContext {
  orgSlug: string;
  incidentId: string;
  incidentTitle: string;
  owner: Investigator;
  /** Members of the harness org, in file order; each has agents. */
  investigators: Investigator[];
  /** Owners of a second organization (users-file `org`): never in a play that
   * walks `investigators`, available to the plays that assert tenant isolation. */
  outsiders: Investigator[];
  agents: AgentHandle[];
  gate: GateStatus;
  deliveries: DeliveryRecord[];
  /** The `--scenario` key that opened this room, when one did: the room has an
   * alert that can be fired again (`dedup-folds`). Absent for a room declared
   * through the API or joined with `--incident`. */
  scenarioKey?: string;
  /** Per-play wait budget for an observer to see an item. */
  observeTimeoutMs: number;
  log: (line: string) => void;
}
