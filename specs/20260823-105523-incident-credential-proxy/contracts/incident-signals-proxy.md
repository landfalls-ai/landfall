# Contract: Incident Signals Proxy (Edge Bridge surface)

**Revision note (2026-08-23)**: rewritten after senior design review. The original version
proposed a new route duplicating an existing one, inherited guards that don't actually
enforce war-room membership for edge sessions, and specified a connector-surface tool that
cannot pass the connector's own redaction pipeline. All three are corrected below; see
`research.md` D2/D4.

## The route: `POST /o/:slug/incidents/:id/plugins/:source/invoke` (existing, hardened)

No new route. This is `SignalsController.invoke`, unchanged in shape — same guards
(`SessionAuthGuard`, `PoliciesGuard`), same body shape, same `RawResult` response — with
three checks added ahead of the existing call into `SignalsService.invoke`.

```ts
interface InvokeBody {
  operation: string;
  params?: Record<string, unknown>;
  connectionId?: string;  // unchanged, existing
  accountId?: string;     // unchanged, existing
  agentInstanceId?: string; // NEW — required when the caller is an edge session
}
```

### Enforcement order (new checks inserted before the existing invoke)

1. *(existing, unchanged)* `SessionAuthGuard` verifies the session; `PoliciesGuard` runs.
2. **NEW**: if the resolved principal is an edge session
   (`request.user?.edge` present — the same flag `PoliciesGuard`'s short-circuit already
   reads), do **not** rely on that guard's slug+incident string match as sufficient
   authorization for this route. Instead, require a live `SignalsProxyGrant` for
   `(tenantId, incidentId=:id, humanActorId=edge.sub, agentInstanceId=body.agentInstanceId)`.
   No grant ⇒ deny. This is the fix for the pre-existing gap in `research.md` D2 — a guest
   edge session (no org membership) has no `SignalsProxyGrant` (grants are only minted at
   `join`, and guest join is a separate, already-distinct flow this feature does not grant
   signals access to) and is therefore denied here even though `PoliciesGuard` itself would
   have let the request through.
3. *(existing, unchanged)* A non-edge (ordinary member) session continues to rely on the
   existing OpenFGA `member` check — this feature adds no new restriction for a logged-in
   org member using the web app directly, only for the edge/guest path that bypassed
   membership entirely.
4. **NEW**: incident-still-open, read fresh (`research.md` D5/D6) — applies to both edge
   and non-edge callers.
5. *(existing, unchanged)* `SignalsService.invoke(source, operation, params, ctx, id)` —
   same call, same `RawResult` response, same graceful-degradation envelope for a genuine
   provider failure.

A failure at step 2 or 4 throws a real `ForbiddenException('out-of-scope')` (HTTP 403) —
not `WidgetDataController`'s reason-embedded-in-200-body shape, since that pattern exists
specifically for a bearer-token-only public endpoint with no session; this route already
requires a verified session, so a real 403 is not a new enumeration oracle here. It **also**
triggers the denial-visibility write (`data-model.md`: extended `signal.invoke` audit entry
+ new `edge.signals.denied` timeline event) — never a silent fall-through and never a
partial/degraded success.

## Grant lifecycle (new)

- **Mint**: on `EdgeController`'s existing `join` route, for a non-guest session only,
  alongside whatever `join` already does — one `SignalsProxyGrant` row per
  `(tenantId, incidentId, humanActorId, agentInstanceId)`.
- **Revoke — leave**: on `EdgeController`'s existing `leave` route, for the matching
  `agentInstanceId`.
- **Revoke — incident resolve**: NATS listener, defense-in-depth (`research.md` D5); the
  per-request incident-open check in step 4 above is the layer this feature actually
  depends on for the SC-003 (60s) bound.

## What this contract deliberately does NOT cover

- **The hosted connector's `query_signals` tool** — deferred (`research.md` D4). No change
  to `mcp-gateway.service.ts`, `McpGrant`, `McpScopeName`, or any of the three additional
  closed lists the review found (`libs/auth/src/mcp-token.ts`, `registration-policy.ts`,
  the consent-screen filter). Follow-up feature, once the redaction-pipeline question has
  its own design.
- **Write/remediation credentials** — `remediation.service.ts`'s global-config AWS adapter
  is untouched (`research.md` D8), recorded as a known, separately-tracked gap.
- **A CLI-side MCP tool wrapper.** Per `CLAUDE.md`'s established two-PR rhythm, the actual
  `mcp__landfall__*` tool a human's local coding agent calls lives in the
  `landfalls-ai/landfall-cli` submodule, not this repo. This feature's own PR makes the
  underlying REST route safe and capable; a **sequenced follow-up PR in `landfall-cli`**
  (same pattern as features 092/103/104/20260812-010632) is required before a real
  external investigator's agent can actually reach it — tracked as a task, not silently
  assumed to already exist (the first draft's `quickstart.md` referenced a wrapper that
  isn't planned anywhere; corrected there too).

## Audit read surface (small extension, `data-model.md`)

`AuditLogEntrySchema` gains optional `metadata`; `AuditQueryService.query` gains optional
`incidentId`/`actorType` filters — scoped to what User Story 2's acceptance scenarios need,
not a general audit-UI redesign.
