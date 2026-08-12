# Contracts — Corroboration Gate, Override, Divergence Status, MCP Surface

Every interface below is either a **change to an existing, already-published contract** (marked CHANGED) or a genuinely new, small surface (marked NEW). None require a new authentication scheme, new transport, or new client SDK.

---

## 1. REST — `POST /o/:slug/incidents/:id/remediations/:remediationId/approve` (CHANGED)

Existing endpoint, existing auth (session-based, same guard as today). Request body gains one optional field:

```jsonc
// Request (existing fields omitted for brevity)
{
  "version": "vbb913143",
  "override": {                 // NEW, optional
    "reason": "Sole responder on call; corroboration bar unreachable with 1 human + 1 agent in room."
  }
}
```

**Behavior contract**:
- **Without** `override`: 200 OK only if the proposal's source claim `isAdmitted`; otherwise `400 Bad Request` with a body naming the exact shortfall (`{ "error": "remediation_not_admitted", "shortfall": "1/2 corroborators; no member corroborator" }`) — never a bare 403/500.
- **With** `override`: 200 OK unconditionally on the admission check (id/version check unchanged), and the resulting `remediation.approved` timeline event carries the `override` object (`data-model.md` §4) with `actorId` resolved from the authenticated session — an agent-issued API key or M2M credential is **rejected** at this field (`403`, `override_requires_human_session`), enforcing Constitution Principle V (D6).
- `override.reason` MUST be non-empty; a blank/whitespace-only reason is `400`.

This endpoint is called by both the existing web approval control and the new CLI subcommand below — one contract, two callers, matching the accepted clarification ("both API/CLI") without adding a second implementation.

## 2. CLI — `landfall remediation approve <remediation-id> [--override "<reason>"]` (NEW)

Human-typed only — never invoked by an MCP tool handler, never reachable from inside a tool-call loop. Calls contract §1 directly using the CLI's own authenticated session (the same credential `landfall login` already establishes).

```text
$ landfall remediation approve rem-mit-019ff2ec... --override "solo on-call, bar unreachable"
✓ Approved (override recorded: actor=jhonny, reason="solo on-call, bar unreachable")
```

Without `--override`, behaves identically to the web control's plain approve action and surfaces contract §1's `400 remediation_not_admitted` body as a readable CLI error naming the shortfall.

## 3. MCP tool surface — `join_war_room` (CHANGED), no override tool (explicit non-contract)

`join_war_room`'s result shape gains the brief inline:

```jsonc
// Result (existing fields omitted)
{
  "incidentId": "019ff2ec-...",
  "brief": { /* the same shape get_brief already returns */ },   // NEW — was previously a separate call
  "message": "Joined. Brief included above — no need to call get_brief separately."
}
```

`get_brief` itself is unchanged and remains callable (idempotent, useful for a later re-sync) — this is additive, not a removal.

**Explicit non-contract**: no `approve_remediation`/`override_remediation` MCP tool is added by this feature, by design (D6, Constitution Check Principle V). Any future proposal to add one is a distinct, separately-justified decision, not an oversight of this plan.

## 4. MCP tool result narration — divergence nudge (CHANGED, presentation-only)

Every existing tool's result gains an optional narration prefix, exactly like the existing `voteRequestBlock` mechanism:

```text
[divergence] The room's established root cause is "PrismaClientUnknownRequestError in
CliHandoffGrantService.redeem" (admitted, 2 corroborations). Your last 3 reads were about
CloudFront metrics — worth a look before you go further.

<...normal tool result follows unchanged...>
```

- Appears at most once per `{establishedSubject, observedSubject}` pair per session (FR-025).
- Never appears when no admitted causal claim exists (silent by default).
- Never blocks, never appears in place of the tool's actual result — purely prepended text, identical delivery mechanism to the existing `voteRequestBlock`.

## 5. Hook-socket verb — `status` (CHANGED: one field added to an existing verb family)

`external/landfall-cli/src/hooks/socket.mjs` already exposes `status`/`peek`/`consume`. `status`'s response gains one field:

```jsonc
// existing status response, extended
{
  "pendingCount": 3,
  "cursor": 127,
  "attention": { /* existing shape, unchanged */ },
  "divergence": {                 // NEW
    "diverging": true,
    "establishedSubject": "CliHandoffGrantService.redeem",
    "observedSubject": "cloudfront metrics"
  }
}
```

Bounded by the existing `SOCKET_TIMEOUT_MS = 250` and the existing read-only guarantee — no new write verb is added (FR-027's explicit constraint).

## 6. CLI — `landfall status` (NEW)

```text
$ landfall status
🔴 landfall #27 · 3 new · 1 vote awaited · diverging from established root cause
```

Reads contract §5 once, formats it, exits. Registered as the Claude Code `statusLine` command via the existing install surface (`hooks/hosts/claude-code.mjs`). On socket timeout: prints the last-known cached line. On `landfall serve` not running: prints nothing (exit 0, empty stdout) — a `statusLine` command with empty output is simply not shown, which is the desired silent-absence behavior (FR-028/edge case).

## 7. `libs/incident-sim` — assertion function signature (NEW library, internal contract)

```ts
export type PitfallAssertion = {
  id: 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8';
  verdict: 'pass' | 'fail';
  evidence: { seq?: number; dbRow?: { table: string; id: string } };
  shortfall: string | null;
};

export type HarnessRun = {
  events: TimelineEvent[];
  toolCallLog: { tool: string; args: unknown; result: unknown; atMs: number }[];
  dbSnapshot: {
    incident: IncidentRow;
    incidentMetrics: IncidentMetricsRow;
    auditLog: AuditLogEntry[];
  };
};

export function runAllAssertions(run: HarnessRun): PitfallAssertion[];
```

Every individual assertion (`assertCorroborationGate`, `assertArtifactDurability`, …) is exported individually too, so a unit spec can exercise one at a time against a synthetic `HarnessRun` fixture with no stack (SC-005).
