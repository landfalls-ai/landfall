# Quickstart: Escalation Timer

**Revision note (2026-08-19)**: story #211 (standing approval) is no longer an external
precondition — steps 0/6 below now grant/revoke it directly through this feature's own endpoints.
Field names in example payloads corrected (`email` not `contactRef`, matching `FallbackResponder`).

Manual/local verification steps. Mirrors the shape of `specs/055-page-acknowledgement/quickstart.md`-style
verification (fixture roster, no real PagerDuty/Slack credential required).

## Prerequisites

- `pnpm dev:up` running (Postgres + Redis).
- Story #209 (page acknowledgement) landed on `dev` — confirmed shipped, so `oncall.page.acknowledged`
  events and `JoinState`'s "acknowledged" value exist.
- For the PagerDuty-chain path specifically (step 7): story #212 landed (else only the fallback-list
  path is exercisable — every other step works without it).

## 0. Grant the standing approval (formerly "story #211 landed" — now built here)

```bash
curl -s -X POST "https://localhost:3000/o/acme/oncall/escalation-approval" -H "Cookie: <admin session>"
```
Expect `201` with `"valid": true` and a `version` string.

## 1. Configure a short timeout + fallback chain (no PagerDuty required)

```bash
curl -X PUT https://localhost:3000/o/acme/oncall/escalation-config \
  -H "Cookie: <admin session>" \
  -H "Content-Type: application/json" \
  -d '{"timeoutMinutes": 1, "fallbackResponders": [
        {"responderId": "r_primary", "displayName": "Primary Responder", "email": "primary@example.com"},
        {"responderId": "r_secondary", "displayName": "Secondary Responder", "email": "secondary@example.com"}
      ]}'
```

Expect `200` echoing the saved config, with `"approvalStatus": "invalidated"` (since step 0's
approval was granted against the PRE-step-1 config) — re-grant approval (repeat step 0) before
continuing.

## 2. Trigger an incident and page the primary responder

Follow feature 028's existing paging flow (dashboard or CLI) to page `r_primary` for a freshly opened incident. Confirm the initial page appears on the timeline.

## 3. Do nothing for > 1 minute

Neither acknowledge (skip the Slack DM link / room ack button from story #209) nor join the room as `r_primary`.

**Expected**: within ~60 seconds past the 1-minute timeout (one sweep interval, research.md R1), the timeline shows:
- An escalation page **sent** (not just drafted — research.md R9) to `r_secondary` (level 2), carrying `escalationLevel: 2`, `chainRef: {source: "org-fallback"}`, and a `standingApprovalVersion`.
- No duplicate page to `r_primary`.

## 4. Let the secondary also go silent

**Expected**: after another timeout window with no ack/join from `r_secondary`, an `oncall.escalation.exhausted` timeline event appears (`levelsTried: [1, 2]` — an ascending array, not a count, `chainSource: "org-fallback"`) — loud, not silent (spec User Story 3), and rendered as a readable line in the room feed (FR-011b), not just present in raw timeline data.

## 5. Verify idempotency

Manually trigger two overlapping sweep ticks (or just observe over several minutes) — confirm the timeline never shows two escalation pages for the same level of the same round, and never two exhaustion events for the same round (SC-002/SC-003).

## 6. Verify the standing-approval gate (US4)

```bash
curl -s -X DELETE "https://localhost:3000/o/acme/oncall/escalation-approval" -H "Cookie: <admin session>"
```
Repeat steps 2-3 for a fresh incident/round.

**Expected**: no escalation page is sent; instead an `oncall.escalation.refused` event is recorded on the timeline with a named reason (`no-approval`), and this is never mistaken for `oncall.escalation.exhausted` (SC-004). Re-granting the approval (`POST` again) and letting the next sweep run should then let escalation proceed normally for that same still-outstanding round — not a permanent per-round dead end.

## 6a. Verify content-bound auto-invalidation (2026-08-19)

Grant approval (step 0), then `PUT` a different config (step 1) without explicitly revoking.
`GET /o/acme/oncall/escalation-approval` should now report
`{"valid": false, "reason": "approval-version-mismatch"}` — no explicit revoke call needed
(FR-016's automatic invalidation-on-edit).

## 7. (If #212 has landed) Verify the PagerDuty-policy path

Configure the org with a PagerDuty escalation policy instead of (or alongside) the fallback list, repeat steps 2-4, and confirm the resolved chain follows the PD policy's levels (`chainRef.source: "pagerduty-policy"`, `chainRef.policyRef` populated) rather than the fallback list.

## 8. Restart safety (SC-005)

Restart the `core-api` process (or, in a multi-replica local setup, kill the replica that sent the original page) between steps 2 and 3. Confirm escalation still fires correctly on schedule — proof that no state was lost, since it is all re-derived from the timeline on the next sweep tick.
