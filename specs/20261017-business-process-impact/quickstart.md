# Quickstart: verifying business-process impact

Prerequisites: `pnpm install`, `pnpm dev:up`, `BUSINESS_IMPACT_ENABLED=true` in the core-api environment, migration `0078` applied.

## 1. Pure logic (no infrastructure)

```
pnpm nx test architecture-map -- impact
pnpm nx test mcp-gateway -- brief-business-impact
```
Must cover: chain of 3 hops reaches the process; cycle terminates; shortest path wins; depth cap, node cap and 25-process cap set `truncated`; ordering is stable across 100 shuffled input orders; `at-risk` without evidence; `observed` only from a member report or an admitted observation claim on the process itself; an unconfirmed process or edge is never established; withdrawn report removes `observed`; byte-identical output twice; absent input leaves the brief unchanged (snapshot).

## 2. Integration (Testcontainers; one suite at a time with the heap flag)

```
NODE_OPTIONS=--max-old-space-size=4096 pnpm nx run core-api:test:integration -- business-impact
```
Scenarios: two tenants with the same process name stay separate under `FORCE RLS` with the least-privilege role; a non-admin cannot create, confirm or link; a business document upload creates established processes and links with the document as source; a document containing instruction-shaped text creates nothing beyond what it states; the questionnaire creates only `unconfirmed` candidates; a quarantined claim adds neither evidence nor links; the diagnosis agent's architecture context is identical with and without processes; with the flag off the routes 404 and the brief equals the pre-feature fixture.

## 3. By hand (SC-001)

1. Create `Checkout` and link it to `payments-api`; `payments-api` already depends on `orders-db`.
2. Open an incident whose canvas entity is `orders-db`. The brief and the `w-business-impact` widget show Checkout as `At risk (working theory)` with path `Checkout → payments-api → orders-db`.
3. As a member press "Report as affected" on Checkout. It becomes `Affected`; because the process and path are established, the stakeholder paragraph gains `Business areas affected: Checkout.`
4. Withdraw the report. It returns to at-risk and leaves the paragraph.
