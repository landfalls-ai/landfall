# Quickstart: First-Run Guided Demo

Manual end-to-end verification against the real dev environment (`https://dev.landfalls.ai` /
`https://api-dev.landfalls.ai` / `https://sandbox-dev.landfalls.ai`, per 035). This feature has no
LocalStack-in-CI path (research.md Decision 1) — verification is a real deploy + a real walkthrough,
matching how feature 022's CTF flow is already validated.

## 1. Create a brand-new organization

1. Sign up / register a new account against `https://dev.landfalls.ai` (native email+password, 037).
2. Create a new organization (US1's trigger point — `OrganizationsService.create()`).
3. **Expect**: within a few seconds, `GET /o/:slug/demo` returns `200` with an `incidentId` and
   `status: "active"`. If it 404s, check core-api logs for a `demo-seed:` warning (best-effort — a
   failure here must not have blocked step 2 from succeeding).

## 2. See the wizard

1. Land in the war room / dashboard for the new org.
2. **Expect**: the guided-demo wizard is presented (US2), explaining that this is a demo incident and
   that it needs two connections before the investigation starts.
3. **Expect**: the demo incident does NOT appear in any org-wide metrics/count widget (FR-013) — spot
   check any dashboard that aggregates incident counts.

## 3. Connect the CLI to the hosted LocalStack

1. Copy the exact setup commands the wizard shows (FR-010) — an `aws configure` block plus
   `--endpoint-url https://sandbox-dev.landfalls.ai`.
2. Run them in a real terminal.
3. Run `aws sts get-caller-identity --endpoint-url https://sandbox-dev.landfalls.ai` — expect a
   (dummy-credential) success response.
4. **Expect**: the wizard's LocalStack step shows connected/reachable within its poll interval (its own
   `/_localstack/health` check succeeding — this is a reachability signal, not proof of *your* CLI
   specifically, per research.md Decision 3).
5. Sanity-check the planted scenario is really there:
   ```
   aws s3 cp s3://landfall-ctf-config/web-edge/production.env - --endpoint-url https://sandbox-dev.landfalls.ai
   ```
   should print the seeded env file with `DB_POOL_MAX=0`.

## 4. Connect the coding agent

1. Copy the agent share link/instructions the wizard shows (same instruction block as the existing
   "Share" action, feature 021).
2. Paste into a real MCP-capable coding agent (Claude Code, etc.) and let it call `join_war_room`.
3. **Expect**: the wizard's agent step flips to connected within its poll interval — verify via
   `GET /o/:slug/incidents/:incidentId/edge/presence` directly if needed (non-empty roster).

## 5. Investigation starts

1. **Expect**: only now (both gates green) does the investigator/diagnosis agent begin — confirm via
   the incident timeline showing `agent.*` events starting after both `edge.joined` and the LocalStack
   gate were satisfied, not before.
2. **Expect**: the wizard narrates what's happening (US2) as findings come in.

## 6. Complete or skip

1. Either let the wizard run to its natural end (US4) or explicitly skip it.
2. **Expect**: `POST /o/:slug/demo/:incidentId/finish` fires, and `GET /o/:slug/demo` now reports
   `status: "archived"`.
3. **Expect**: the incident stays excluded from org metrics (FR-013) even after archiving — re-check the
   same dashboard from step 2.

## 7. Regression check — real incidents unaffected

1. Trigger a real (non-demo) incident through the normal path.
2. **Expect**: it is NOT tagged `synthetic`, appears normally in metrics, and its remediation flow is
   completely unaffected by anything above (Constitution V / FR-004 — no new mechanics on the real path).
