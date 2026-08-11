# Quickstart: Escalation Timer

Manual/local verification steps once this feature is implemented. Mirrors the shape of `specs/055-page-acknowledgement/quickstart.md`-style verification (fixture roster, no real PagerDuty/Slack credential required).

## Prerequisites

- `pnpm dev:up` running (Postgres + Redis).
- Story #209 (page acknowledgement) landed, so `oncall.page.acknowledged` events and `JoinState`'s "acknowledged" value exist.
- For the PagerDuty-chain path specifically: story #212 landed (else only the fallback-list path is exercisable — see below).
- Story #211 landed with a standing approval granted for the test org (else every escalation attempt should visibly refuse — this is itself one of the verification steps).

## 1. Configure a short timeout + fallback chain (no PagerDuty required)

```bash
curl -X PUT https://localhost:3000/o/acme/oncall/escalation-config \
  -H "Cookie: <admin session>" \
  -H "Content-Type: application/json" \
  -d '{"timeoutMinutes": 1, "fallbackResponders": [
        {"responderId": "r_primary", "displayName": "Primary Responder", "contactRef": "slack:primary"},
        {"responderId": "r_secondary", "displayName": "Secondary Responder", "contactRef": "slack:secondary"}
      ]}'
```

Expect `200` echoing the saved config.

## 2. Trigger an incident and page the primary responder

Follow feature 028's existing paging flow (dashboard or CLI) to page `r_primary` for a freshly opened incident. Confirm the initial page appears on the timeline.

## 3. Do nothing for > 1 minute

Neither acknowledge (skip the Slack DM link / room ack button from story #209) nor join the room as `r_primary`.

**Expected**: within ~60 seconds past the 1-minute timeout (one sweep interval, research.md R1), the timeline shows:
- An escalation page sent to `r_secondary` (level 2), carrying `escalationLevel: 2`, `chainRef: {source: "fallback-list"}`, and a `standingApprovalVersion`.
- No duplicate page to `r_primary`.

## 4. Let the secondary also go silent

**Expected**: after another timeout window with no ack/join from `r_secondary`, an `oncall.escalation.exhausted` timeline event appears (`levelsTried: 2`, `chainSource: "fallback-list"`) — loud, not silent (spec User Story 3).

## 5. Verify idempotency

Manually trigger two overlapping sweep ticks (or just observe over several minutes) — confirm the timeline never shows two escalation pages for the same level of the same round, and never two exhaustion events for the same round (SC-002/SC-003).

## 6. Verify the standing-approval gate (US4)

Revoke the org's standing approval (story #211's admin endpoint), repeat steps 2-3.

**Expected**: no escalation page is sent; instead a refusal is recorded on the timeline with a named reason (e.g. `no-standing-approval`), and this refusal is distinguishable from `oncall.escalation.exhausted` (SC-004) — re-granting the approval and letting the next sweep run should then let escalation proceed normally.

## 7. (If #212 has landed) Verify the PagerDuty-policy path

Configure the org with a PagerDuty escalation policy instead of (or alongside) the fallback list, repeat steps 2-4, and confirm the resolved chain follows the PD policy's levels (`chainRef.source: "pagerduty"`, `chainRef.policyRef` populated) rather than the fallback list.

## 8. Restart safety (SC-005)

Restart the `core-api` process (or, in a multi-replica local setup, kill the replica that sent the original page) between steps 2 and 3. Confirm escalation still fires correctly on schedule — proof that no state was lost, since it is all re-derived from the timeline on the next sweep tick.
