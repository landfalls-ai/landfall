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
  /** Present for harness-generated users; absent for users supplied by file
   * whose password is not persisted. */
  password?: string;
  accessToken: string;
  /** `owner` for the first investigator (creates/owns the org); otherwise the
   * invited role. */
  role: string;
  /** The user's id, once known (from the members listing). */
  userId?: string;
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

export interface CollabContext {
  orgSlug: string;
  incidentId: string;
  incidentTitle: string;
  owner: Investigator;
  investigators: Investigator[];
  agents: AgentHandle[];
  gate: GateStatus;
  deliveries: DeliveryRecord[];
  /** Per-play wait budget for an observer to see an item. */
  observeTimeoutMs: number;
  log: (line: string) => void;
}
