# Quickstart: Manager Connector — Closed-Investigation History & Org-Wide Memory Access

**Feature**: 081 | **Date**: 2026-08-10

## 1. Local verification (no cloud, no phone)

```bash
pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate

# Pure-lib tests: catalog + write gate, dispatch, closed-list fold, brief ordering
pnpm nx test mcp-gateway

# Integration (Testcontainers): full OAuth handshake + new capabilities
pnpm nx run core-api:test:integration --testPathPattern=mcp-connector
```

The integration spec's new cases, in the order they matter:

1. **Archived-demo defect**: seed an org whose only incident is archived (036's path)
   → `list_incidents` returns the empty-list note, not the demo incident. This is the
   one place an existing assertion changes (SC-009).
2. **Closed listing**: seed ongoing + resolved + closed + archived incidents with
   `status.changed` closes at known times → `list_closed_incidents` returns exactly
   the closed/resolved set, newest-closed first, with display ids, durations, and the
   window echo; `days: 7` excludes an older close; `includeArchived: true` adds the
   archived one labeled `archived`.
3. **Outcome-first brief**: `get_manager_brief` on the closed incident → first key is
   `outcome` with `closedAt`/`how`; on an ongoing incident → byte-identical to the
   pre-081 brief.
4. **Memory reads**: seed 054 entries (one established, one unconfirmed, one
   quarantine-downgraded) → `query_org_memory` returns the two admitted ones with
   mapped confidence and display-id sources; the downgraded one never appears
   (SC-006); unknown topic → the fixed nothing-on-record note; `get_org_memory_summary`
   returns counts only.
5. **Incident-scoped grant**: mint an incident-pinned grant → memory tools return the
   fixed refusal; `list_closed_incidents` shows at most the pinned incident; refusal
   bytes equal the existing not-permitted shape.
6. **Write gate unchanged**: the existing gate test extended with the three new names
   (read-only: true) and re-asserting the non-read-only set is exactly
   `acknowledge_incident` (SC-007).
7. **Old-incident resolution (D4)**: seed 30+ incidents → exact number and distinctive
   phrase both resolve an incident outside the 25 most recent.
8. **Alias merge**: with compat on, `search` for a phrase matching a closed incident
   and a memory subject returns both kinds; with compat off, `search` refuses exactly
   as today.

### SC-009 confirmation — what changed in existing tests, and why (recorded per T022)

All pre-existing 042/054 suites pass with exactly three conscious re-locks, each a
deliberate tripwire that exists to force review when the surface changes, none a
behavior regression:

1. `tools.spec.ts` — the "exactly the seven reads" catalog pin became "exactly the
   ten reads" (the three new names appended to the exhaustive list), and the
   incident-argument rule now names the four deliberately incident-less capabilities.
2. `mapping.spec.ts` — the `presentationRules` byte pin gained the one new memory
   rule line.
3. `mcp-connector.integration-spec.ts` — the advertised-catalog pin (same ten-read
   re-lock over the wire).

The archived-demo assertion (SC-003) is NEW test surface in a NEW org
(`connector-initech`); no existing assertion encoded the old archived-as-ongoing
behavior, so nothing needed weakening — the defect was untested, which is itself
part of the defect.

Two suite-hygiene fixes rode along, both to pre-existing hazards this feature's
additions exposed (verified locally: 37/37 with them, flaky without):

- `DEMO_AWS_ENDPOINT_URL` pinned to a dead address at module load — on a dev
  machine running `pnpm dev:up`, the 036 demo seed otherwise succeeds against
  the local LocalStack and shifts every `{Org} N` display id the suite asserts
  (recorded as a cross-suite hazard in `specs/OPEN-WORK.md`).
- The socket-keyed global throttle bucket is drained between blocks (the exact
  #1162/#1165 opsgenie medicine) — the file's request total now exceeds the
  300/min budget, so trailing blocks drew 429s for reasons of file order.

## 2. What ships live automatically

Merging to `dev` deploys core-api with the new capabilities active wherever
`MCP_GATEWAY_ENABLED=true` already is (dev today). No Terraform change, no new secret,
no flag flip required for Stories 1–2.

## 3. Live smoke (operator, ~5 minutes, MCP Inspector — no phone needed)

```bash
npx @modelcontextprotocol/inspector
# connect to https://api-dev.landfalls.ai/o/<slug>/mcp → OAuth sign-in → consent
# tools/list         → the three new reads are advertised
# list_closed_incidents {}                → past incidents, none ongoing, none archived
# query_org_memory {"topic":"<a subject>"} → entries or the nothing-on-record note
# get_manager_brief {"incident":"<closed one>"} → outcome block first
```

## 4. ChatGPT compatibility rollout (operator decision, deliberate)

1. `deploy/aws/envs/dev/main.tf`: `MCP_CHATGPT_COMPAT = "true"`.
2. Config-only rollout per CLAUDE.md:
   `terraform plan/apply -target='module.app_instance.null_resource.redeploy_compose'`.
3. Re-run §3; additionally `search` returns merged incident+memory kinds.

## 5. What this feature does NOT discharge

Feature 042's live three-client matrix (its quickstart §6: Claude mobile, Claude
desktop, ChatGPT mobile — tasks T059–T067) is still open and still 042's runbook. It
needs an operator with a phone. This feature adds the capabilities those sessions were
missing; run that matrix after this merges so it exercises the full surface once.
