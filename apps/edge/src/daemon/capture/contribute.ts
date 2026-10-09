// contribute.ts — one deliberate contribution from an agent tool onto the
// outbound spool (feature 20260905-104436-buzz-acp-integration, T030;
// contracts/edge-buzz-attach.md §3; spec FR-025, FR-026).
//
// ⚠️ THE GENERALIZATION OF `finding.ts`, NOT A SECOND PATH BESIDE IT. `finding.ts`
// builds exactly one shipped `POST …/edge/contributions` body — `kind: 'finding'`
// — and runs it through the one redaction chokepoint, the spool's own content
// hash, and the spool's bound. The Full tier's `mcp-serve` needs two more of the
// server's contribution kinds for its tools, and each is the SAME shape with a
// different allow-listed field set:
//
//   share_with_room   → `finding`  { text, confidence, resource, provenance }
//   (a note)          → `note`     { text, resource }     (same event, marked note)
//   propose_action    → `action`   { description, dryRunPreview }
//
// ⚠️ `action` IS PROPOSE-ONLY BY CONSTRUCTION, ON BOTH ENDS. `libs/edge-
// consolidation`'s `contributionEvent` drops every execution field from an
// `action` body before the event exists and stores it as `edge.action.proposed`
// (Constitution V). Nothing here carries one either: the body is allow-listed
// from the closed set below, so a caller cannot smuggle `execute: true` through
// this file any more than through the server.
//
// ⚠️ EVERYTHING SHARED FROM AN AGENT IS STAGED SERVER-SIDE. A `finding` lands on
// the timeline `gated: true` and reaches other agents only once the admission
// gate admits it (main-context integrity, PR #2174) — exactly the path the CLI's
// `share_with_room` takes. This file does not, and could not, admit anything.
import { randomUUID } from 'node:crypto';

import { EdgeRedactionViolation, serializeCapture } from '@landfall/edge-redaction';

import type { Spool } from '../spool/spool';
import { contentHashOf, SpoolFullError } from '../spool/spool';
import type { SpoolEntry, SpoolPayloadKind } from '../spool/entry';
import { FINDING_CONFIDENCE, type FindingConfidence } from './finding';

/** The contribution kinds an agent TOOL may produce. A closed subset of the
 * server's `CONTRIBUTION_KINDS`: no `capture` (that is the tap's), no `widget`,
 * no `query`, no `hypothesis` — each of those has its own producer. */
export const TOOL_CONTRIBUTION_KINDS = ['finding', 'note', 'action'] as const;
export type ToolContributionKind = (typeof TOOL_CONTRIBUTION_KINDS)[number];

export interface ContributeInput {
  incidentId: string;
  kind: ToolContributionKind;
  text?: string;
  confidence?: FindingConfidence;
  resource?: string;
  provenance?: unknown[];
  description?: string;
  dryRunPreview?: string;
  idempotencyKey?: string;
}

export type ContributeResult =
  | { outcome: 'accepted'; entry: SpoolEntry; redactionCount: number }
  | { outcome: 'duplicate'; existing: SpoolEntry }
  | { outcome: 'refused'; reason: 'invalid' | 'spool-full' | 'redaction-violation'; detail: string };

/**
 * Build the wire body for one kind — the fields `contributionEvent` allow-lists
 * for it and nothing else. `undefined` means the input does not make a valid
 * contribution of that kind, with the reason.
 */
export function buildContributionBody(
  input: ContributeInput,
  idempotencyKey: string,
): { body: Record<string, unknown> } | { error: string } {
  switch (input.kind) {
    case 'finding': {
      const text = (input.text ?? '').trim();
      if (!text) return { error: 'a finding needs text' };
      const confidence = input.confidence ?? 'medium';
      if (!FINDING_CONFIDENCE.includes(confidence)) return { error: 'confidence must be low, medium or high' };
      return {
        body: {
          kind: 'finding',
          text,
          confidence,
          ...(input.resource ? { resource: input.resource } : {}),
          ...(input.provenance?.length ? { provenance: input.provenance } : {}),
          publishedVia: 'direct',
          idempotencyKey,
        },
      };
    }
    case 'note': {
      const text = (input.text ?? '').trim();
      if (!text) return { error: 'a note needs text' };
      return {
        body: {
          kind: 'note',
          text,
          ...(input.resource ? { resource: input.resource } : {}),
          publishedVia: 'direct',
          idempotencyKey,
        },
      };
    }
    case 'action': {
      const description = (input.description ?? '').trim();
      if (!description) return { error: 'a proposed action needs a description' };
      return {
        body: {
          kind: 'action',
          description,
          dryRunPreview: (input.dryRunPreview ?? '').trim(),
          idempotencyKey,
        },
      };
    }
    default: {
      const unreachable: never = input.kind;
      return { error: `unknown contribution kind ${String(unreachable)}` };
    }
  }
}

/**
 * Queue one contribution. Non-throwing by return type, for `finding.ts`'s
 * reason: every caller is a tool handler that has to tell the agent WHICH of
 * the outcomes happened.
 */
export function contribute(spool: Spool, input: ContributeInput): ContributeResult {
  if (!TOOL_CONTRIBUTION_KINDS.includes(input.kind)) {
    return { outcome: 'refused', reason: 'invalid', detail: `unknown contribution kind "${String(input.kind)}"` };
  }
  const idempotencyKey = input.idempotencyKey ?? randomUUID();
  const built = buildContributionBody(input, idempotencyKey);
  if ('error' in built) return { outcome: 'refused', reason: 'invalid', detail: built.error };

  let body: Record<string, unknown>;
  let redactionCount: number;
  try {
    const result = serializeCapture(built.body);
    body = JSON.parse(result.serialized) as Record<string, unknown>;
    redactionCount = result.redaction.redactionCount;
    body.redacted = result.redaction.redacted;
    body.redactionCount = redactionCount;
  } catch (error) {
    if (error instanceof EdgeRedactionViolation) {
      // Fail closed and name the CLASS only — `EdgeRedactionViolation`'s rule.
      return { outcome: 'refused', reason: 'redaction-violation', detail: error.message };
    }
    throw error;
  }

  const contentHash = contentHashOf(body);
  const existing = spool.findDuplicate(input.incidentId, { idempotencyKey, contentHash });
  if (existing) return { outcome: 'duplicate', existing };

  try {
    const entry = spool.accept({
      incidentId: input.incidentId,
      kind: input.kind as SpoolPayloadKind,
      idempotencyKey,
      body,
    });
    return { outcome: 'accepted', entry, redactionCount };
  } catch (error) {
    if (error instanceof SpoolFullError) {
      return { outcome: 'refused', reason: 'spool-full', detail: error.message };
    }
    throw error;
  }
}
