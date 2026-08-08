# Quickstart: Standing Pre-Approval for Automated Escalation Pages

## Prerequisites

- `pnpm dev:up` running (Postgres + Redis).
- Story #210 landed (at least its `OnCallEscalationConfig` migration + `escalation-config` endpoints), since this feature reads that table.
- An org admin session.

## 1. Configure an escalation policy (story #210)

```bash
curl -X PUT https://localhost:3000/o/acme/oncall/escalation-config \
  -H "Cookie: <admin session>" -H "Content-Type: application/json" \
  -d '{"timeoutMinutes": 5, "fallbackResponders": [{"responderId": "r_1", "displayName": "Primary", "contactRef": "slack:primary"}]}'
```

## 2. Check approval status before granting

```bash
curl https://localhost:3000/o/acme/oncall/escalation-approval -H "Cookie: <admin session>"
```

Expect `{"status": "not-approved"}`.

## 3. Grant standing approval

```bash
curl -X POST https://localhost:3000/o/acme/oncall/escalation-approval/grant -H "Cookie: <admin session>"
```

Expect `{"status": "approved", "approvedPolicyVersion": "...", ...}`. Re-run step 2 — status is now `approved`.

## 4. Edit the policy — approval should invalidate immediately

```bash
curl -X PUT https://localhost:3000/o/acme/oncall/escalation-config \
  -H "Cookie: <admin session>" -H "Content-Type: application/json" \
  -d '{"timeoutMinutes": 3, "fallbackResponders": [{"responderId": "r_1", "displayName": "Primary", "contactRef": "slack:primary"}]}'
curl https://localhost:3000/o/acme/oncall/escalation-approval -H "Cookie: <admin session>"
```

Expect `{"status": "not-approved"}` — even though the *content* differs only by `timeoutMinutes`.

## 5. Revert the timeout back to 5 — approval should still be invalid

```bash
curl -X PUT https://localhost:3000/o/acme/oncall/escalation-config \
  -H "Cookie: <admin session>" -H "Content-Type: application/json" \
  -d '{"timeoutMinutes": 5, "fallbackResponders": [{"responderId": "r_1", "displayName": "Primary", "contactRef": "slack:primary"}]}'
curl https://localhost:3000/o/acme/oncall/escalation-approval -H "Cookie: <admin session>"
```

Expect still `{"status": "not-approved"}` — proves FR-008 (byte-identical revert does not resurrect the old approval).

## 6. Re-grant, then revoke

```bash
curl -X POST https://localhost:3000/o/acme/oncall/escalation-approval/grant -H "Cookie: <admin session>"
curl -X POST https://localhost:3000/o/acme/oncall/escalation-approval/revoke -H "Cookie: <admin session>"
curl https://localhost:3000/o/acme/oncall/escalation-approval -H "Cookie: <admin session>"
```

Expect `not-approved` after the revoke. Re-running the revoke a second time should return `{"status": "not-approved", "revoked": false}` — no error (FR-012).

## 7. (If story #210's sweep is also deployed) End-to-end integration

With approval granted per step 3, follow story #210's own `quickstart.md` steps 2-3 (page a responder, let the timeout elapse) — the escalation should now actually send, since `EscalationSweepService`'s `StandingApprovalPort` binding now resolves to this feature's real implementation instead of the `AlwaysRefuseApprovalPort` stub. Revoke approval (step 6 above) and repeat — the sweep should revert to recording a refusal instead of sending.

## 8. Non-admin rejection

Repeat step 3 with a non-admin session cookie — expect a 403-equivalent rejection and no change to the approval state (verify with step 2's GET).
