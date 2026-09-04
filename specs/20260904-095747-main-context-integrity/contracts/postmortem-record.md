# Contract: Postmortem record

`GET /o/:slug/incidents/:incidentId/postmortem` (and the markdown export) — fields added or
changed:

```json
{
  "rootCauseEstablished": true,
  "rootCause": { "statement": "…", "confidence": 0.7 },        // present only when established
  "summary": "…",                                              // opens with "No root cause was established." when not
  "consideredHypotheses": [
    { "statement": "…", "confidence": 0.7, "reason": "waiting: needs 2 corroborations, one an org member" }
  ],
  "mainContext": { /* built with the org's real gate mode and the room's real roster */ }
}
```

Rules:
- A hypothesis is headline-eligible only if a claim whose provenance points at it
  (`sourceType: "hypothesis"`, `sourceSeq` = the hypothesis event seq) is admitted and not
  quarantined at the time of the read. The summary reads "No root cause was established." on a
  closed incident and "No root cause has been established yet." on an open draft.
- `consideredHypotheses[].reason` is the staged claim's shortfall text, "never proposed to the
  main context" when no claim exists, or the rejection/quarantine reason.
- `mainContext` and `consideredNotAdmitted` are built from one claims projection with the
  organization's real gate. Entry reasons in `mainContext` use the organization's real gate mode (`gate-off`,
  `gate-shadow`, `bar-met`, `majority`, `human-override` with reason, `grandfathered`,
  `auto-verified`), and proposal bars use the room's real joined-human count.

The draft (open incident) and the closed record follow the same rules.
