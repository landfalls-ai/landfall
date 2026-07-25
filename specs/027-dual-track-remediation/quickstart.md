# Quickstart: Dual-Track Remediation

How to exercise the feature end-to-end once implemented.

## Prereqs
- Dev stack up: `pnpm dev:up && pnpm nx run persistence:db:generate`
- core-api running: `pnpm nx serve core-api`
- Diagnosis + chat-reactive agent enabled: `DIAGNOSIS_DATA_SOURCE=live`, `CHAT_REACTION_ENABLED=true`

## Happy path

1. **Start an incident** (CloudFront 5xx sim scenario) and open the war room canvas.
2. **Watch both tracks appear.** As the diagnosis agent produces findings, a `w-remediation` widget renders with:
   - **Fast fix (temporary)** — e.g. "Roll origin back to previous release" + blast radius + undo + "→ follow-up: <mitigation>".
   - **Root-cause mitigation** — the root cause (or "root cause not yet determined") + recommended stable fix.
3. **Drive a refresh.** Post a human chat message that adds a finding (or `@agent` a question). The chat reactor recomputes the affected track and the widget updates within ~5s for every viewer — the prior proposal is superseded (kept in history).
4. **Approve one track independently.** Approve the fast fix (`POST …/remediation/:fastId/approve {version}`) and confirm the mitigation remains un-approved. Execute it → a **simulated** (dry-run) result is recorded; no real write.
5. **Close the incident** → the widget freezes; tracks stop updating.

## Verify the guardrails
- `GET …/remediation/tracks` always returns both lanes (each an action or an honest `kind:'none'`).
- No `remediation.executed` exists without a preceding `remediation.approved` bound to the same `version` (SC-003).
- Every proposal line shows an author + a provenance hint (or "insufficient evidence").
- Approving the fast fix does **not** approve the mitigation (FR-007).
- Posting an agent/system message does **not** trigger a reaction (loop-safe; inherited from 026).

## Tests
- `pnpm nx test dual-track` — pure unit gate tests (projection, builders, widget, provenance, supersession).
- `pnpm nx run core-api:test:integration -t dual-track` — Testcontainers: agent emits both tracks, refresh supersedes, independent approval, incident-close freeze.
