# End-to-end test runbook: Buzz integration (production, `app.landfalls.ai`)

Four checks, one per user story, in the order that shares setup. Everything here runs against
production (`dev` is production) with the Buzz code merged in PR #2185 and default-off, so
nothing posts anywhere until step 3 turns it on. Total time about 45 minutes with Buzz Desktop
and the Landfall CLI already installed. Each check ends with what "pass" looks like; record the
result and screenshots in `verification-deployed-<date>.md` (the tasks T028, T041, T071 to T073).

## 0. Prerequisites (5 min)

On your Mac:

```bash
brew list --versions landfall            # 0.7.4 or newer
landfall login                            # if the session is stale
/Applications/Buzz.app/Contents/MacOS/buzz --help | head -1   # Buzz 0.5.19+
cd ~/WorkSpace/landfall && git submodule update --init external/landfall-buzz-pack
/Applications/Buzz.app/Contents/MacOS/buzz pack validate external/landfall-buzz-pack   # "Valid."
```

In Landfall (`https://app.landfalls.ai`), as an org admin: open or declare a **test incident**
(any title, e.g. "Buzz e2e") and keep its war room open in a tab. From its Share control, mint a
join link of the form `https://app.landfalls.ai/j/<code>`; it is single-use, so mint a fresh one
per check.

In Buzz Desktop: pick or create a **test channel** you own, and note its channel id
(`buzz channels list` shows ids, or copy it from the channel's settings).

## 1. Story 1: the persona pack agent joins a war room (10 min)

1. Print the persona and create the agent by hand:
   ```bash
   /Applications/Buzz.app/Contents/MacOS/buzz pack inspect external/landfall-buzz-pack
   ```
   Buzz Desktop → Agents → New agent → name **Landfall** → paste the persona body (everything
   after the frontmatter in `external/landfall-buzz-pack/agents/landfall-investigator.persona.md`)
   → **MCP command** `landfall serve` → respond-to: owner-only is fine → Save. Add the agent to
   the test channel.
2. In the channel post exactly: `@Landfall https://app.landfalls.ai/j/<fresh code>`.
3. **Pass**: within one agent turn the thread gets a reply naming the incident and the first
   line of the brief; the war-room timeline shows `edge.participant.joined` for the agent and,
   if it found anything, a staged claim in the admission queue (Governance panel), never an
   auto-admitted one. Ask it in the thread to "propose a fix" for something: the reply must say it
   is a proposal for a human and the timeline shows a proposal, never an execution.
4. Negative: post the same (already used) link again. **Pass**: one clear "link not usable, send
   a fresh one" reply, no retry loop.

## 2. Story 2: the same agent through Landfall Edge (10 min)

Needs Edge running on this Mac (`pnpm nx serve edge` from the repo until a packaged build exists;
the dev shim puts `landfall-edge` on PATH). Confirm `landfall-edge --version` prints.

1. Edge panel → Attach → **Buzz Desktop** → pick the test channel. Edge opens Buzz's
   create-agent form prefilled; set **Agent command** `landfall-edge`, **args** `acp`, leave the
   MCP command empty → Save. Edge's card flips to **verified** (it reads only the agent's public
   key and command from Buzz's config). If Buzz's form has no agent-command field, use
   Buzz Desktop → Agents → edit the drafted agent → Advanced.
2. Do NOT join anything in Edge first. In the channel post `@Landfall https://app.landfalls.ai/j/<fresh code>`.
3. **Pass**: the reply names the incident (the join went through Edge's daemon); a second
   message like "what is the current severity?" is answered with facts from the room the message
   itself did not contain (context injection); the timeline gains `edge.capture.summarized`
   entries for the turns; asking it to delete or restart something produces a visible refusal
   from the local guardrail in the thread.
4. Quit Edge, post another question. **Pass**: the agent still answers, and the thread carries a
   one-line notice that capture and the guardrail are off for this session.
5. Edge → Detach Buzz. **Pass**: the card shows the owner step `buzz agents archive <pubkey>`;
   the next @mention gets a one-line "this machine is not attached to Buzz" reply.

## 3. Story 3: incident updates and canvas in the channel (10 min)

1. Landfall → Settings → Integrations → Chat → **Buzz**: relay
   `https://landfall.communities.buzz.xyz` (or your relay), the test channel id → Connect. Copy
   the shown `npub` and the `add-member` command.
2. In Buzz (as channel owner):
   ```bash
   /Applications/Buzz.app/Contents/MacOS/buzz channels add-member --channel <channel-id> --pubkey <bot pubkey hex> --role bot
   ```
   If the channel is closed, also produce the owner attestation for the bot pubkey and paste the
   `["auth", …]` tag into the panel's attestation field. Press **Verify**: pass = "member".
3. Tick the standing approval for the message templates (v1). Leave **real egress OFF** for the
   first pass: declare a new test incident. **Pass**: its timeline shows a `comms.message.*`
   chain and `buzz.post.recorded {simulated: true}` carrying the rendered text; nothing appears
   in Buzz.
4. Settings → On-call → **Real egress** on. Declare another test incident, change its status,
   admit one claim (share something from the agent, then admit it in Governance), resolve it.
   **Pass**: a root message in the channel (title, severity, link) within 60 s, every later update
   as a reply in that thread, the admitted claim posted verbatim, staged ones never; the channel
   canvas gains a `<!-- landfall:start -->` section listing the widgets with a live-canvas link,
   and text you wrote outside that section is untouched.
5. Rotate the identity from the panel. **Pass**: the panel shows a new `npub` and
   "needs membership"; after `add-member` for the new key and Verify, the next post for an open
   incident starts a new root.

## 4. Story 4: a Buzz reaction opens a war room (10 min)

1. Settings → Integrations → Buzz → **Issue trigger secret**; copy it.
2. In Buzz, on the test channel (owner or admin), create the workflow from the docs page
   `https://docs.landfalls.ai/triggering/buzz` (reaction `🚨` → `call_webhook` to
   `https://api.landfalls.ai/triggers/buzz/<org-slug>` with header `x-landfall-buzz-secret`).
   ```bash
   /Applications/Buzz.app/Contents/MacOS/buzz workflows create --channel <channel-id> --yaml "$(cat workflow.yaml)"
   ```
3. Post a message like `checkout is down` and react to it with 🚨.
4. **Pass**: a new incident titled "Buzz: checkout is down" appears at sev2 with the message as
   its first timeline entry and a Buzz link; react again to the same message: no second incident
   (the timeline shows a repeat instead). With step 3 connected, the war-room link arrives as a
   reply under that Buzz message.
5. Negative, from a terminal:
   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://api.landfalls.ai/triggers/buzz/<org-slug> \
     -H 'x-landfall-buzz-secret: wrong' -H 'content-type: application/json' \
     --data '{"channel_id":"x","message_id":"0000000000000000000000000000000000000000000000000000000000000000","text":"x"}'
   ```
   **Pass**: `401` with the body `{"error":"unauthorized"}` and no incident; the org's audit log
   shows one aggregated `buzz.rejected` entry.

## 5. Captures to bring back (5 min)

While the agent and channel exist, take the two read-only captures the placeholder fixtures are
waiting for (T071, T072), with your Desktop identity:

```bash
/Applications/Buzz.app/Contents/MacOS/buzz messages get --channel <channel-id> --limit 20 > buzz-messages-sample.json
/Applications/Buzz.app/Contents/MacOS/buzz messages thread --channel <channel-id> --event <a reply's event id> > buzz-thread-sample.json
```

and point the workflow's `call_webhook` once at a request bin to capture the exact delivery
body. Hand me those three files; I redact them, replace the placeholder fixtures, reseed the
mock relay, and re-run the contract tests.

## What I can drive for you

Everything on the Landfall side (declaring incidents, admitting claims, reading timelines and
audit entries, the curl checks, verifying posts through the connector) I can run and record
while you do the Buzz Desktop clicks, since those and the channel-owner commands need your
identity. Say when the test channel exists and I'll start with step 1.
