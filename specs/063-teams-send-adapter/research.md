# Research: Teams Comms Adapter — Promote Verify-Only to a Real Send Path

## R1: Teams card payload format

**Decision**: Use the same simple `{ text: "..." }` payload shape `TeamsIntegrationAdapter.verify()`
already posts (a legacy Office 365 Connector "MessageCard" body reduced to its `text` field), not
a full Adaptive Card JSON schema.

**Rationale**: The verify path already proves this shape round-trips through a real Teams
incoming webhook and renders as a visible card (`teams-adapter.ts:22`). Slack's own real send path
(`SlackCommsAdapter`) is text-only too (`chat.postMessage({ channel, text })`) — no Block Kit.
Matching that precedent keeps the two providers symmetric and keeps this feature additive rather
than introducing a new rendering system. A full Adaptive Card (title/facts/actions) is a plausible
follow-up but is not required by any acceptance scenario in spec.md — FR-005 only requires the
same *content*, not a richer layout.

**Alternatives considered**:
- **Full Adaptive Card schema** (`adaptiveCard` with `FactSet`/`ActionSet`) — rejected for this
  increment: strictly more surface to get injection-safety right on (nested JSON fields, action
  targets) for no acceptance-criterion benefit; can be layered on later behind the same
  `TeamsCommsAdapter.send()` contract without changing its port.

## R2: Channel routing convention (Teams vs. Slack vs. simulation)

**Decision**: A Teams-targeted outbound message uses the literal channel value `teams` (a fixed
sentinel, no per-channel addressing) — mirroring how `SlackCommsAdapter.supports()` recognizes a
Slack-shaped channel string (`slack-comms-adapter.ts:54-58`) but simpler, because a Teams
incoming webhook has exactly one destination per tenant (no channel/user selection in the
webhook API itself — `teams-adapter.ts`'s own config schema has a single `webhookUrl` field and
nothing else). `TeamsCommsAdapter.supports(channel)` returns true only for `channel === 'teams'`.

**Rationale**: Keeps routing a pure string match, consistent with the existing `selectAdapter()`
mechanism (`libs/comms/src/adapter.ts:24-26`) and requires no change to `OutboundEnvelope` or the
draft API — a caller that wants Teams delivery simply drafts with `channel: 'teams'`, the same way
today's callers draft with a Slack handle or `#channel`. Choosing *which* channel a given page/
status-update targets (Teams vs Slack vs email, when several are configured) is explicitly out of
scope per spec.md's Assumptions — this decision only fixes what string identifies "this message is
for Teams" once something upstream has already decided to target it.

**Alternatives considered**:
- **`teams:<label>` prefix** (parallel to Slack's `slack:unmatched:` sentinel) — rejected as
  unnecessary complexity: Slack needs a prefix scheme because it has multiple real per-channel/
  per-user targets plus an "unmatched" fallback state; Teams has exactly one target per tenant, so
  a bare `'teams'` is unambiguous and sufficient today. If multi-connection Teams routing is ever
  built (tracked as out-of-scope, mirroring feature 046's Slack/PagerDuty multi-connection work),
  this can extend to a prefix scheme without breaking the plain `'teams'` case.

## R3: Untrusted-text sanitization for Teams

**Decision**: Add `escapeUntrustedTeams()` in the new `libs/comms/src/teams-render.ts`, structurally
parallel to `libs/oncall/src/paging.ts`'s `escapeUntrusted()` (strip control characters, cap
length, then escape the characters meaningful to Teams' text rendering) rather than reusing
Slack's `escapeUntrusted` verbatim.

**Rationale**: Teams' incoming-webhook `text` field is rendered through a *different* markdown
dialect than Slack's mrkdwn — Slack requires `&`/`<`/`>` entity-escaping (its formatting is `*bold*`,
`<url|label>` links), while Teams' text field additionally treats `_underscore_`, `[label](url)`
link syntax, and backtick/code-fence sequences as live formatting. Reusing Slack's escaper would
under-protect Teams-specific link/emphasis syntax (spec.md US3 acceptance scenario 1 explicitly
calls out "markdown link syntax, asterisks, underscores"); a byte-identical rename would be
misleading about what it actually guards. The two escapers share the same *shape* (strip control
chars → escape formatting-significant characters → cap length) so the discipline stays visibly
equivalent, satisfying FR-006's "equivalent to" requirement without claiming false equivalence at
the character-class level.

**Alternatives considered**:
- **Reuse `libs/oncall/src/paging.ts#escapeUntrusted` directly for Teams** — rejected per above:
  it does not neutralize `_`, `[`, `]`, `` ` `` which Teams treats as live formatting/link syntax,
  so a malicious `entity` field like `` [click here](evil://x) `` would pass through Slack's
  escaper unchanged and render as a live link in Teams. This is the one real gap this research
  step exists to catch.
- **HTML-encode and rely on Teams treating `text` as plain text** — rejected: Teams' connector
  `text` field is documented to render a Markdown subset, not literal HTML, so HTML-encoding alone
  (e.g. `&lt;`) does not neutralize `*`/`_`/`[...]` sequences.

## R4: Real-egress gating mechanism

**Decision**: Reuse the existing `IntegrationsService.isRealEgress(slug)` / `getEgressStatus(slug)`
shared flag (`integrations.service.ts:419-432`) — the same boolean that already gates
`SlackCommsAdapter` registration — extended only to additionally require a configured Teams
connection when deciding whether to register `TeamsCommsAdapter`. No new per-provider toggle.

**Rationale**: Spec.md's Assumptions section explicitly defers a true per-provider/per-capability
consent model to the already-tracked sibling stories (#301–#303, "Derive the egress gate from what
the tenant configured" / "Per-capability egress consent") and directs this feature to ship under
the existing shared posture, exactly as Slack did in feature 028. Building a Teams-specific toggle
now would be built on the same one-off pattern #301 is about to generalize away — premature and
directly contrary to what the spec asks for.

**Alternatives considered**:
- **New `teamsRealEgressEnabled` flag** — rejected: duplicates the exact shape #301 will
  generalize, adds a second toggle for an admin to find and reason about, and the spec's own
  Assumptions section rules it out for this increment.

## R5: `TeamsIntegrationAdapter.sendMessage()` shape

**Decision**: Add `sendMessage(config, args: { text: string }, ctx): Promise<{ ok: boolean; error?: string }>`
to `TeamsIntegrationAdapter`, structurally parallel to `SlackIntegrationAdapter.sendMessage()`
(`slack-adapter.ts:148-166`) but simpler — no `channelRef` (single fixed webhook destination, see
R2) and no `updateRef`/in-place-update concept (Teams incoming webhooks have no message-update
API, unlike Slack's `chat.update`; every Teams send is a new card post).

**Rationale**: Matches the existing verify() implementation's transport (`fetch(url, {method:
'POST', body: JSON.stringify({text})})` — `teams-adapter.ts:22`) so the only new behavior is *not*
posting the fixed "Landfall connected ✓" test string, but the caller-supplied, already-sanitized
message text. Returns a result object (never throws) so `TeamsCommsAdapter.send()` can record an
honest `comms.message.failed` on a non-2xx response, matching Slack's `SlackSendResult` pattern.

**Alternatives considered**: None substantive — this is the minimum change that makes verify() and
send() share a transport without duplicating the `fetch` call.
