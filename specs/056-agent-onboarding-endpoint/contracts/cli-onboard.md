# Contract: `landfall onboard`

Authoritative for the CLI subcommand this feature adds to `landfalls-ai/landfall-cli`. This is the
half the agent actually drives — `/onboard` only exists to get the person here.

Follows the conventions feature 049 established for `install`/`uninstall`: the command body lives
in `src/onboard/commands.mjs` with every external effect injectable, returns
`{ outcomes, exitCode }` rather than calling `process.exit`, and `bin/landfall.mjs` is the only
place that prints.

---

## `landfall onboard --status`

Emit the checklist as JSON on **stdout** and exit. Read-only: no file is written, no harness is
touched, no browser is opened (FR-016).

```
$ landfall onboard --status
```

```json
{
  "cliVersion": "0.3.0",
  "signedIn": true,
  "organizations": [{ "slug": "acme", "name": "Acme" }],
  "harnesses": [
    { "id": "claude-code", "displayName": "Claude Code", "detected": true,  "state": "configured" },
    { "id": "cursor",      "displayName": "Cursor",      "detected": true,  "state": "not-configured" },
    { "id": "codex",       "displayName": "Codex CLI",   "detected": false, "state": "not-detected" }
  ],
  "integrations": [
    { "id": "datadog", "displayName": "Datadog", "configured": false, "configureUrl": "https://landfalls.ai/o/acme/settings/integrations?provider=datadog" }
  ],
  "next": "install-harness"
}
```

`integrations` is `null` — not `[]` — whenever it cannot be read. See below.

### Where each field comes from

| Field | Source | Network? |
|---|---|---|
| `cliVersion` | the running binary | no |
| `signedIn` | `getCachedAccessToken()` — a valid, unexpired cached session | no |
| `organizations` | `GET /me/organizations` | yes, only when `signedIn` |
| `harnesses` | `inspect()` on each adapter in the existing registry order | no |
| `integrations` | `GET /o/:slug/integrations` for the sole organization | yes, conditionally |
| `next` | resolved by this command | — |

`organizations` is `[]` when signed out, and the endpoint is **not called** in that case.

`integrations` is `null` — meaning *unknown*, never *none* — whenever it cannot be read: signed
out, no organization, more than one organization (nothing here picks one, FR-020), or a **403**
because the person is not an administrator. A 403 is an expected outcome, not an error, and does
not affect the exit code (research.md D4).

When it **can** be read, each entry carries a `configureUrl`: the address where the **person**
configures that integration in their browser (FR-023). The CLI composes it from the existing web
base URL and the existing settings path — **no new endpoint produces it**. Opening it is the
agent's only permitted action towards integration setup; it is an address, never a credential
path.

Integrations deliberately never appear in `next` (FR-018). They are visible and actionable without
ever becoming a step that must be completed, which is what lets a non-administrator finish
onboarding (SC-010).

### `harnesses[].state`

`not-detected` · `not-configured` · `configured` · `conflict`

Produced by the new non-mutating `inspect()` on each adapter — an extraction of the read those
adapters already perform, not new logic (research.md D2). `conflict` means an entry exists and
differs from what landfall would write; it is reported and never overwritten, and it does **not**
block completion.

### `next`

One of `upgrade-cli` · `login` · `create-org` · `install-harness` · `null`, resolved in that
order. Full condition table in data-model.md.

**The agent must act only on this value and must not infer a step of its own** (FR-015). The
closed set is what makes that instruction followable — there is no "other" for an agent to reason
its way into.

### Exit codes

| Code | Meaning |
|---|---|
| 0 | checklist emitted (including when `next` is non-null — an incomplete setup is not a failure) |
| 1 | the checklist could not be built (e.g. the API is unreachable while signed in) |
| 2 | usage error |

An unreachable API while **signed out** is still exit 0: everything reportable is local, and
`next` is `login`.

---

## `landfall onboard`

Same computation, rendered for a human on **stdout**, one line per item in the report style
`formatOutcomeLine` already established. Intended for a person running it directly; the agent uses
`--status`.

It **acts on nothing**. Running `landfall login` or `landfall install` is the agent's or the
person's decision, and the deliberate absence of a `--fix` flag is what keeps this command safe to
run at any moment, including mid-incident.

---

## What this command never does

- **Never accepts a credential.** No flag, argument, environment variable, or prompt in this
  command takes a password, API key, or token. Asserted structurally, because FR-021's prose rule
  binds the agent while this binds the code (FR-024).
- **Never writes.** Not to a harness config, not to a landfall-owned state file — there isn't one
  (feature 049's decision, unchanged).
- **Never picks an organization.** More than one is reported as a list (FR-020).
- **Never opens a browser.** It reports `next`; the agent or person acts.

---

## Compatibility

Purely additive. `bin/landfall.mjs` gains one command branch; no existing subcommand changes
behavior. The six harness adapters are refactored to expose `inspect()`, and **the existing
`install`/`uninstall` unit tests must pass unmodified** — that is the check that the refactor
stayed a refactor (research.md D2).

Requires `minCliVersion` from `/onboard.json` to be at or below the released tag before the
endpoint is enabled anywhere. See the plan's Dependencies section — this is the FR-035 release
gate, and it is currently open.
