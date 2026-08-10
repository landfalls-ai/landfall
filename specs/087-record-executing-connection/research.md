# Research: Record which organization connection executed an approved action

## R1 — Reuse the exact `ConfigStore.list(tenantId)` read sibling story #292 already performs; no second, independently-timed resolution

**Decision**: Provenance capture reads from the SAME `ConfigStore.list(tenantId)` call sibling story
#292 (`specs/086-no-connection-outcome/`) inserts into `RemediationService.execute()` immediately
after the approval guard and before adapter selection — not a second, separately-timed read.

**Rationale**: Both stories need to know, for an AWS-shaped action, which connection resolution
produced for that call. #292 needs it to decide the no-connection outcome; this story needs it (on
the `'ok'` branch specifically) to attach provenance. Reading the list twice — once per story — would
risk the two reads observing different configuration if a connection changed between them (a narrow
but real race the epic's own premise, "configuration is mutable," makes worth avoiding by
construction rather than by care). The implementation task for this feature explicitly instructs:
if #292's gating check has already landed on the branch being worked, extend its existing
`stored`/`resolution` locals rather than adding a second `ConfigStore.list()` call; if #292 has not
landed, this feature's own task adds the read at the same point, in a shape #292's later merge can
consolidate with (both call `resolveConnection('aws', stored, state.connectionId)` against the same
`stored` array).

**Alternatives considered**:
- A second, independent `ConfigStore.list()` call scoped only to this story — rejected: doubles a
  Postgres read for no benefit and reopens the race window the epic exists to close.

## R2 — Derive the account id from the connection's own stored `roleArn`, never a live `GetCallerIdentity` call

**Decision**: When the resolved connection's `nonSecrets.roleArn` is present (i.e., `authMode:
'role'`), the account id is derived with the already-exported pure function `accountIdFromArn(arn:
string): string | undefined` (`libs/integrations/src/aws-adapter.ts:189`, already re-exported via
`libs/integrations/src/index.ts`'s `export * from './aws-adapter'`). For `authMode: 'keys'` (no
`roleArn`), the account id is recorded as absent.

**Rationale**: The story's own design constraint reads "the account/role identifier where the
resolver **already has it**" — read literally as excluding a NEW AWS API call added purely for audit
purposes. `AwsIntegrationAdapter.verify()` DOES call `GetCallerIdentityCommand` to show an
administrator the connected account (`aws-adapter.ts:255-256`), but that happens only at
connection-verify time, not on the per-call execution hot path `resolveCredentials()` uses
(confirmed by reading `resolveCredentials()`/`resolveConnectionCredentials()` — neither calls STS
`GetCallerIdentity`, only `AssumeRole` for `role` mode, and `AssumeRole`'s response does not return
the target account id as a separate field the way `GetCallerIdentity` does). Since a role ARN already
embeds the 12-digit account id in its own path segment
(`readAwsConnection`'s validation regex `^arn:aws[a-z-]*:iam::\d{12}:role\/.+` proves this is always
true for a `role`-mode connection that passed validation), extracting it is a pure string operation on
data already sitting in Postgres — zero additional latency, zero additional AWS surface area, and
zero new credential handling.

**Alternatives considered**:
- Call `GetCallerIdentity` at execution time to get a verified, live account id — rejected: adds an
  AWS API call (latency + cost + a new failure mode) to every real execution purely for an audit nicety
  the spec's own wording explicitly does not ask for, and duplicates what `verify()` already proves at
  connection-setup time.
- Store a cached account id on the connection row at verify-time (a schema change) — rejected: FR-007
  explicitly forbids a new persisted field/migration; deriving from the already-stored `roleArn` on
  read needs none.

## R3 — Additive `connection` field on `executing`/`executed`; no new event type; reducer carries it without changing status logic

**Decision**: `libs/remediation/src/types.ts` gains `ExecutionConnectionProvenance = {connectionId:
string; label?: string; accountId?: string}`. `executingEvent()`/`executedEvent()`
(`libs/remediation/src/events.ts`) each gain an optional final parameter `connection?:
ExecutionConnectionProvenance`, included in the payload only when present. `reduceRemediation()`'s
`executing`/`executed` cases carry `p.connection` onto `RemediationState.connection` when present —
a pure, additive extension of the existing `switch` cases, with **no change to what decides
`state.status`** (unlike sibling story #292's reducer change, which does introduce a new status —
this story never does; `connection` is metadata riding alongside the existing `executed`/`failed`
statuses, not a new outcome kind).

**Rationale**: Directly matches the parent issue's own instruction — "additive payload fields on the
existing event types... the same posture feature 048 took when it added `utteranceId` to
`voice.segment`." No `AdapterResult` change is needed: `AdapterResult` is the ADAPTER's own report
(ok/simulated/output/error) and has no concept of "which connection" — that fact lives one level up,
in `RemediationService`, which is exactly where the resolution already happens (research.md R1), so
threading it through `AdapterResult` would be a wrong-layer change requiring `SimulationWriteAdapter`
and `AwsRemediationAdapter` to know about connection identity they have no reason to know about.

**Alternatives considered**:
- Add `connection` to `AdapterResult` instead of as an `executingEvent()`/`executedEvent()` parameter
  — rejected per the layering reasoning above; also would require plumbing through
  `RemediationAction`/`AdapterContext`, both defined in `libs/remediation/src/adapter.ts` and shared by
  every adapter including the ones (`SimulationWriteAdapter`) that must never gain a false connection
  identity.

## R4 — Downstream renderers: additive to sibling story #292's changes, not competing with them

Both `libs/scribe/src/postmortem.ts` (`RemediationLedgerEntry`) and
`libs/mcp-gateway/src/brief.ts`/`incident-reader.ts` are already being extended by sibling story #292
for an unrelated reason (distinguishing the no-connection outcome). This story extends the SAME two
files for a different, non-overlapping reason (recording which connection ran a SUCCESSFUL
execution) — verified by reading both files directly, not assumed compatible:

1. **`libs/scribe/src/postmortem.ts`** — the `'remediation.executed'` case-handler
   (`postmortem.ts:153-158`) already reads `p.simulated`/`p.executor`/`p.output` off the event
   payload into the ledger entry; this story adds reading `p.connection` the same way, and renders it
   in the existing timeline text line (`text: \`${cur.description ?? id}${cur.simulated ? ' (simulated)' : ''}\``)
   as an additional clause when present and not simulated (a simulated execution has no real
   connection to report, by definition).
2. **`libs/mcp-gateway/src/brief.ts` / `incident-reader.ts`** — `BriefInput.remediation` today is a
   count triple with no per-action detail; recording "which connection ran the action" at the brief's
   current level of granularity (aggregate counts, not a per-proposal list) does not fit that shape
   directly. This story's contribution here is narrower than #292's: the brief states the *fact of an
   execution's provenance* only where the brief already names a specific action (the existing
   `containment.detail` sentence for the `executedCount > 0` branch,
   `brief.ts:368-374`), extended to optionally mention the connection/account when the underlying
   `RemediationState` for that projection carries one — not a new structural field on `BriefInput`.

**Conclusion**: no structural conflict with sibling story #292's changes to the same two files —
both add narrow, independently-reviewable hunks to existing case-handlers/branches rather than
restructuring either file, so either can merge first.
