# Quickstart: On-Call Escalation Loop

Manual/local end-to-end validation. Assumes `pnpm dev:up` (Postgres + Redis + NATS) is running and
`pnpm nx serve core-api` is up, with an org that has an open incident and an active paging round
(feature 028's existing on-call flow — page a responder first, e.g. via the demo scenario harness).

1. **Configure escalation** — as an org admin:
   ```bash
   curl -s -X PUT "http://localhost:3000/o/<slug>/oncall/escalation-config" \
     -H "Content-Type: application/json" -b cookies.txt \
     -d '{"timeoutMinutes": 1, "fallbackResponders": [{"responderId":"u2","displayName":"Backup Responder","email":"backup@example.com"}]}'
   ```
   Expect `200` with the config echoed back and `"approvalStatus": "unchanged"` (or `"invalidated"`
   if an approval already existed for a different config).

2. **Grant the standing approval**:
   ```bash
   curl -s -X POST "http://localhost:3000/o/<slug>/oncall/escalation-approval" -b cookies.txt
   ```
   Expect `201` with `"valid": true` and a `version` string.

3. **Page the primary responder** through the existing feature-028 flow (unchanged by this
   feature) and do NOT acknowledge or join the room.

4. **Wait past the configured timeout** (1 minute in step 1, plus up to 60s for the next sweep
   tick) and check the incident timeline:
   ```bash
   curl -s "http://localhost:3000/o/<slug>/incidents/<id>/timeline" -b cookies.txt | jq '.[] | select(.type | startswith("oncall."))'
   ```
   Expect a new `oncall.escalation.paged` event with `level: 1`, `resolutionSeq` matching the
   current round, and `chainSource: "org-fallback"`. The backup responder should have received a
   page (check the simulated-egress outbox in dev, or the real Slack DM if egress is enabled).

5. **Revoke the approval** and repeat steps 3-4 for a fresh incident/round:
   ```bash
   curl -s -X DELETE "http://localhost:3000/o/<slug>/oncall/escalation-approval" -b cookies.txt
   ```
   Expect the next sweep tick to append an `oncall.escalation.refused` event with
   `reason: "approval-revoked"` instead of a page — and NO `oncall.escalation.exhausted` event (the
   refusal must not be mistaken for exhaustion, FR-009).

6. **Re-grant approval mid-timeout** (`POST` again) and confirm the very next sweep tick escalates
   normally for that same still-outstanding round (Acceptance Scenario 4.2 — not a permanent
   per-round dead end).

7. **Exhaust the chain** — with only one fallback responder configured, let the escalated page also
   go unanswered past the timeout. Expect exactly one `oncall.escalation.exhausted` event on the
   next sweep tick, and confirm a repeated tick after that does NOT append a second one.

8. **Edit the config after approval** (`PUT` with a different `timeoutMinutes`) and confirm
   `GET /o/:slug/oncall/escalation-approval` now reports
   `{"valid": false, "reason": "approval-version-mismatch"}` without any explicit revoke call
   (FR-002's automatic invalidation-on-edit).

9. **Restart core-api** (or scale to a second replica) between a page being sent and its timeout
   elapsing, and confirm escalation still fires correctly on schedule — no timer state was lost
   (SC-005).

10. **Confirm no UI regression**: the existing feature-055 one-click ack from the Slack DM and the
    room still resolves the paging round the same way it did before this feature (this feature adds
    no new ack path — it only reads the existing one).
