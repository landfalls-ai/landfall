# Quickstart: Buzz Integration via ACP

Four paths, one per story. Paths 1 and 2 need a Mac with Buzz Desktop 0.5.19+. Paths 3 and 4
run fully locally against the mock relay; the real relay is used only in the deployed
walkthrough.

## 0. Prerequisites
```bash
pnpm install && pnpm dev:up            # now also starts mock-buzz-relay (MockServer)
pnpm nx run persistence:db:generate
pnpm nx serve core-api                 # PORT=3002 if the operator's own core-api holds 3001
git submodule update --init external/landfall-buzz-pack
```

## 1. Story 1: the persona pack in Buzz (Desktop by hand; `buzz install` does not exist on 0.5.19)
```bash
/Applications/Buzz.app/Contents/MacOS/buzz pack validate external/landfall-buzz-pack
/Applications/Buzz.app/Contents/MacOS/buzz pack inspect  external/landfall-buzz-pack
brew list --versions landfall   # must be ≥ 0.7.4; `landfall login` done
```
Buzz Desktop → Agents → New agent → name "Landfall", paste the persona body from
`pack inspect`, MCP command `landfall serve`, respond-to as you like → Save.
Then in a channel: `@Landfall https://app.landfalls.ai/j/<code>` (mint the link from a war
room's Share). Expect an `edge.participant.joined` on the timeline and a thread reply naming
the incident.

## 2. Story 2: attach through Landfall Edge
```bash
pnpm nx serve edge                      # daemon + panel; dev shim puts landfall-edge on PATH
landfall-edge --version
```
Panel → Attach → Buzz Desktop → pick the channel → Edge opens Buzz's create-agent form
prefilled; set **Agent command** `landfall-edge` and **args** `acp`, leave MCP empty → Save.
The panel flips to "verified". In Buzz: `@Landfall https://…/j/<code>`. Expect the thread reply,
`edge.capture.summarized` entries per turn, and a refusal line when you ask it to delete
something the guardrail denies. Quit Edge and @mention again: the agent still answers and the
thread shows the one-line "capture and guardrail are off" notice.

Headless check without Buzz: `pnpm nx run edge:test -- us7` runs the fake `buzz-acp` client.

## 3. Story 3: outbound to a channel (local, simulated by default)
1. Settings → Integrations → Chat → Buzz → relay `http://localhost:1080` (mock) or the real
   relay, channel id → Connect. Copy the shown `npub` and the `add-member` command.
2. Approve the message templates (standing approval) and paste the owner attestation tag
   when the channel is closed. Real egress stays OFF: declare an incident and check the
   timeline for the `comms.message.*` chain plus `buzz.post.recorded {simulated:true}` carrying
   the rendered text. `SELECT status,kind FROM buzz_deliveries` shows `simulated`.
3. Turn real egress on (Settings → On-call → Real egress; the gate now accepts a configured
   Buzz connection without Slack) with the mock relay: rows become `sent`, MockServer's
   dashboard at `http://localhost:1080/mockserver/dashboard` shows the signed `POST /events`
   bodies; run `pnpm nx test buzz-bridge` for the NIP-98 and tag-layout contract tests.
4. Canvas: add a widget in the war room; within 30 s a `canvas` delivery appears with the
   markdown block between `<!-- landfall:start -->` / `<!-- landfall:end -->`.

## 4. Story 4: a Buzz message opens an incident
```bash
SECRET=$(curl -sS -X POST "$API/o/$SLUG/triggers/buzz-secret" -H "cookie: $SESSION" | jq -r .secret)
curl -sS -X POST "$API/triggers/buzz/$SLUG" -H "x-landfall-buzz-secret: $SECRET" \
  -H 'content-type: application/json' \
  --data @apps/core-api/test/fixtures/buzz-workflow/reaction-added.json
# → {"outcome":"opened","incidentId":"…","workspaceUrl":"…"}; re-run the same body → attached/recorded, never a second incident
```
Integration test: `pnpm nx run core-api:test:integration -- trigger-buzz` (one suite at a
time locally, heap flag per the repo note).

## 5. Deployed walkthrough (real relay, operator's Landfall community)
Recorded in `verification-deployed-<date>.md`. Steps that touch the real relay or the
operator's identity are confirmed one by one: the read-only message capture
(`buzz messages get`, `buzz messages thread`) that seeds `recordings/buzz-*.json` and the
mock relay; `add-member --role bot` for the org's generated `npub`; a real `/j/` join from a
Buzz thread; one workflow `call_webhook` delivery captured to the fixture.
