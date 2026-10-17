# Quickstart: Follow-ups and Jira

## Tests

```bash
pnpm nx test follow-ups
pnpm nx test comms
pnpm nx test integrations
pnpm nx test core-api -- follow-ups
NODE_OPTIONS=--max-old-space-size=6144 pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand apps/core-api/test/integration/follow-ups.integration-spec.ts
pnpm nx test org-ui -- FollowUps
pnpm nx test warroom-ui
pnpm nx test edge -- proxy-allowlist
```

## Local walkthrough with the mock

1. Start the mock: `docker compose -f deploy/docker/docker-compose.yml up -d mock-jira`.
2. Run core-api on a free port and web from the worktree. Set `INTEGRATIONS_ALLOW_INSECURE_URL=true` for the plain-http mock.
3. In Integrations, open Jira and enter:
   - site `http://localhost:<mock port>`
   - email `you@example.com`
   - token `mock`
   - project `MOCK`
   - write enabled
   Then Verify and Save.
4. Resolve an incident that has a suggestion, then open its postmortem. Accept the candidate, assign an owner, and click "Create in Jira". `MOCK-1` appears as a link.
5. The room shows "Follow-up created" and "Created in Jira: MOCK-1". On the next sync tick, the follow-up shows "In Progress".
