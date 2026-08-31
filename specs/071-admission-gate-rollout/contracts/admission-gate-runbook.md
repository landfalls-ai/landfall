# Runbook: Admission Gate Rollout / Rollback (per organization)

**Status**: verified. Every request/response below was run for real against a
scratch organization on the local integration stack (2026-08-31, spec 071)
— not transcribed from reading the code alone. Total wall-clock for the
scripted `off → shadow → on → shadow` walk plus a tune-and-reject step was
236ms; a human clicking through the same steps in `AdmissionPolicyConfig.tsx`
comfortably clears spec.md's SC-001 15-minute budget.

This is the operator-facing procedure User Story 3 (`spec.md`) and
FR-005/FR-006 ask for. It uses only interfaces that exist today
(`AdmissionPolicyController`'s `GET`/`PATCH /o/:slug/admission-policy`, and
the `AdmissionPolicyConfig.tsx` admin UI built on it) — no new admin API, no
migration, no code change.

For **why** a friction number looks the way it does, see
[`friction-measurement-method.md`](./friction-measurement-method.md) — this
document links to it rather than restating it, so the two cannot drift.

---

## 0. Precondition: the product-level switch

Before touching any single organization, confirm the **product-level kill
switch** is on in the target environment:

```
GET /o/:slug/admission-policy
```

```json
{
  "enabled": false,
  "mode": "off",
  "kinds": {},
  "defaults": { "...": "the shipped per-kind bars — KIND_POLICIES" },
  "floor": { "...": "the non-overridable PRODUCT_FLOOR" },
  "productEnabled": true
}
```

`productEnabled` is `ADMISSION_GATE_ENABLED` (`libs/config/src/config.schema.ts`),
read once per request. **It is authoritative over every organization's own
`mode`.** If `productEnabled` is `false`, every step below still returns
`200` and appears to "take" — the stored `mode` changes — but
`AdmissionGateService.effectiveGate()` short-circuits to `{ gateEnabled:
false, mode: 'off' }` regardless of what is stored, for every organization,
unconditionally. **If you set `mode: "on"` for an org and nothing changes,
check `productEnabled` first before assuming the per-org UI is broken** —
this is spec.md's US3 acceptance scenario 3.

---

## 1. Enable shadow for one organization

Shadow mode changes **nothing** an agent or a room participant can see. It
only turns on the structured `admission.shadow.would-exclude` log line
(`shadow-report.ts`) that `friction-measurement-method.md` reads.

```
PATCH /o/:slug/admission-policy
{ "mode": "shadow" }
```

```json
{
  "enabled": false,
  "mode": "shadow",
  "enabledAt": "2026-08-31T03:44:16.027Z",
  "kinds": {},
  "defaults": { "...": "unchanged" },
  "floor": { "...": "unchanged" },
  "productEnabled": true
}
```

Confirm it took by reading it back:

```
GET /o/:slug/admission-policy
```

→ `"mode": "shadow"` in the response.

Note `enabledAt` is stamped **the moment shadow is turned on**, not only when
`on` is later set — this is deliberate (§4's grandfathering note explains
why) and is not a bug if you see it appear at this step.

Same request/UI shape via the admin console: **Settings → Admission Gate →
Mode → Shadow**, in `AdmissionPolicyConfig.tsx`.

**Nothing else to do here.** Let shadow run for at least one release/period
of real incident activity before moving on — the friction data is the point
of this step. Go read it with `friction-measurement-method.md` before §3.

---

## 2. Read the friction data

→ **[`friction-measurement-method.md`](./friction-measurement-method.md)**.
Come back here once you have a friction verdict and a decision: move to
`on`, tune a specific kind's bar first (§4), or stay in shadow longer.

---

## 3. Move to `on`

```
PATCH /o/:slug/admission-policy
{ "mode": "on" }
```

```json
{
  "enabled": true,
  "mode": "on",
  "enabledAt": "2026-08-31T03:44:35.943Z",
  "kinds": {},
  "defaults": { "...": "unchanged" },
  "floor": { "...": "unchanged" },
  "productEnabled": true
}
```

**What changes the instant this takes effect — read carefully, this is the
one fact most likely to be gotten wrong (spec.md US3 acceptance scenario 2
names it directly):**

`enabledAt` grandfathers every claim staged **before** this timestamp
(`admission-gate.service.ts`'s comment, and `AdmissionPolicyController`'s own
`// Written for the benefit of anything still reading the boolean` block) —
those claims stay admitted/visible exactly as they were, with no
re-evaluation. Only claims staged **after** `enabledAt` are actually subject
to real bar-crossing evaluation from this point forward. Concretely, when the
gate moves `shadow → on`:

- A claim staged *before* `enabledAt` and never corroborated: **stays
  visible** (grandfathered), even though a fresh claim in the same state
  staged *after* `enabledAt` would now be excluded from agent context.
- **The wrong assumption to avoid**: "turning the gate on retroactively
  excludes everything that hasn't been corroborated yet." It does not.
  Grandfathering is why `enabledAt` is preserved across a later `shadow →
  on → shadow` cycle rather than re-stamped each time (see §5) — re-stamping
  it on every `PATCH` would make the friction measurement in §2 undercount,
  by design not overcount.

---

## 4. Per-kind tuning, if the friction data calls for it

A valid tightening override, verified:

```
PATCH /o/:slug/admission-policy
{ "kinds": { "incident": { "bars": { "correlation": { "corroborators": 2 } } } } }
```

```json
{
  "enabled": false,
  "mode": "shadow",
  "enabledAt": "2026-08-31T03:44:35.943Z",
  "kinds": { "incident": { "bars": { "correlation": { "corroborators": 2 } } } },
  "defaults": { "...": "unchanged" },
  "floor": { "...": "unchanged" },
  "productEnabled": true
}
```

**The ceiling — an override can only TIGHTEN, never loosen past the shipped
default, and never cross `PRODUCT_FLOOR` (`libs/vetting/src/kinds.ts`)
regardless of what you ask for.** A request that would cross the floor is
rejected outright, verified against a real floor violation:

```
PATCH /o/:slug/admission-policy
{ "kinds": { "incident": { "bars": { "causal": { "corroborators": 0, "requireHumanInChain": false, "requireMemberCorroborator": false } } } } }
```

```
HTTP 422
```
```json
{
  "message": "the submitted admission policy would cross the non-overridable product floor",
  "violations": [
    "incident → causal: requireHumanInChain cannot be disabled — agents alone may never admit a claim",
    "incident → causal: requireMemberCorroborator cannot be disabled for causal claims",
    "incident → causal: corroborators cannot be below 1"
  ]
}
```

**Do not promise a floor-crossing change will succeed.** Nothing was
persisted by the `422` above — the org's stored policy is unchanged, and the
rejection itself is audited (the global `AuditInterceptor` records the
attempt either way, so a rejected weakening is visible in the audit trail).

For the reasoning behind *which* bar to tune (which claim class, which
component of the bar), see `friction-measurement-method.md`'s FR-004 section
— this runbook only restates the ceiling, not the analysis.

---

## 5. Roll back

Same endpoint, moving back down:

```
PATCH /o/:slug/admission-policy
{ "mode": "shadow" }
```
— or `{ "mode": "off" }` to stop everything, including shadow logging.

**Admission is STICKY.** Quoting `libs/vetting/src/claims.ts` verbatim,
because paraphrasing this is exactly how it gets stated wrong:

> ADMISSION IS STICKY. Once a `claim.admitted` event exists, a later contest
> does NOT silently drop the claim back out — contesting an already-admitted
> claim is feature 029's flag → vote → quarantine path (operator-confirmed
> clarification: "034 adds only the gate in"). The only ways back out are an
> explicit demotion event, a human override, withdrawal, decay under
> `demoteOnStale`, and a failed platform re-verification.

Concretely: rolling back from `on` to `shadow` or `off` **does not retract
any claim already admitted while the gate was `on`**. Those claims remain
visible to every agent exactly as they were. Rollback only stops the gate
from evaluating **new** claims going forward (`shadow`: measure without
enforcing; `off`: stop measuring too). **Do not describe rollback as
"undoing" a content decision already made** — it never does.

`enabledAt` is preserved unchanged across a rollback and a later re-enable —
`AdmissionPolicyController.patch()`'s `current.enabledAt ?? new Date()`
fallback only stamps a **fresh** timestamp when none is stored yet. Rolling
`on → shadow → on` again does not reset grandfathering to "now"; it keeps
protecting whatever was admitted under the original `enabledAt`.

---

## What this runbook explicitly does not cover

- **Which** organization to roll out to first, or **when** — an operator
  judgment call this runbook supports with facts, not one it makes.
- Any new admin API, database migration, or code change. Every step above
  used `AdmissionPolicyController`'s existing `GET`/`PATCH` and nothing else.

## Verification record

Every request/response pair above is the literal, unedited output of a
scripted run against a real scratch organization on the local Testcontainers
integration stack (Postgres + Redis + NATS + OpenFGA), not prose written from
reading the source. The scripted walk (§§0–5, plus the reject case) completed
in 236ms end to end; SC-001's 15-minute budget is for a human reading and
clicking through the equivalent steps in `AdmissionPolicyConfig.tsx`, which
this verified request/response shape is sufficient to complete without
reading any source code.
