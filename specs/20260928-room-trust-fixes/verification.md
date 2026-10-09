# Verification: room trust fixes, live on production

**Date:** 2026-09-28. **Where:** production (`api.landfalls.ai`, `app.landfalls.ai`), room 160 (a real
`OtelCollectorInternalDown` alert). **Deployed:** #2279 as `fe40f8e`. **CLI:** landfalls-ai/landfall-cli#34 as
`a355ef0`, run from a local build before its merge, with an isolated room daemon (`XDG_RUNTIME_DIR=/tmp/lfrt`).
**People:** `jhonny` (owner) and `pickjonathan` (a second member, invited as responder for this run). Both are the
operator's own accounts, so this proves the mechanics, not that two different people trust each other.

## Functional requirements

| FR | Check | Result |
|---|---|---|
| FR-001 | `/cli-auth?nonce=…` in a signed-in browser | Pass. "Connect the command line?", names the account, connects nothing until "Connect as <email>"; Cancel reads "Cancelled. Nothing was connected." Found on the way: with `&org=` the router showed the org dashboard instead (pre-existing), fixed in #2280. |
| FR-002 | Claude Code and Codex on one machine | Pass. Two joins, "Claude Code" (`73faffae`, later `d451a9bf`) and "Codex" (`12983724`); the participant list shows `jhonny · Claude Code` and `jhonny · Codex`. Codex reused the room's already-redeemed share link through the daemon. |
| FR-003 | Chat for an admitted finding | Pass. #11 and #35 each render once, with "admitted by pickjonathan". |
| FR-004 | `get_brief` from both harnesses | Pass. "admitted: corroborated by pickjonathan (member): <reason>". |
| FR-005 | `get_updates` after an admission | Pass. "#51 corroborated and admitted: …" by pickjonathan, in both harnesses. |
| FR-006 | Postmortem tab | Pass. "No root cause established yet … 2 findings did", then an "Established findings" section with #11 and #35; withdrawn probes excluded. |
| FR-007 | Owner's vote on their agent's finding | Pass. Tally "1 for · 0 against", `required: 2`, the author listed as `byPosting`; jhonny's vote answered 409 "Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you."; pickjonathan's vote in the browser admitted it. |
| FR-008 | Plain http to a private address | Not exercised live: refused everywhere until the deployment sets `INTEGRATIONS_PRIVATE_HTTP_ORG_IDS` and `INTEGRATIONS_PRIVATE_HTTP_CIDRS` (operator step). |
| FR-009 | `POST …/incidents/undefined/edge/share-link` | Pass. 404 (was 500). |
| FR-010 | On-call rows during two joins, a browser session and three probe rounds | Pass. Still 10 rows, last at seq 30; the new-binary stop hook never blocked (the old one blocked on on-call and voice rows). |

## Sync latency (three probe rounds, both harnesses driven through the CLI's MCP interface, no model in the loop)

Server timestamps (the platform itself):

| Step | Time |
|---|---|
| Finding row to staged claim | 0.09 to 0.14 s |
| Corroboration to `claim.admitted` | 0.08 to 0.15 s |
| Corroboration to the interrupt pushed to the agents' sessions (`edge.interrupt.delivered`) | 0.09 to 0.10 s |

Client-observed, with polling paced at 0.7 s to stay under the edge's 60 requests per 10 s:

| Step | Time |
|---|---|
| `share_with_room` returns (queued, then sent) | 7 to 8 ms |
| The other harness sees the new finding in `get_updates` | 0.8 to 2.1 s |
| Both harnesses see the admission in `get_updates` | 1.1 to 9.8 s (median 4.7 s); the spread is the polling client and rate limiting, not the platform |
| MCP `initialize` | 0 to 7 ms (answered before the join) |
| `join_war_room` | 0.67 to 0.87 s |
| `get_brief` | 0.94 to 0.99 s |

## Running the agents (one task each: join, then say what is established, what waits on a vote, and who vouched)

| Harness | Wall time | Turns / tool calls | Tokens | Hook interruptions | Answer |
|---|---|---|---|---|---|
| Claude Code | 16.6 s | 4 turns | 72.5k cached in, 0.8k out ($0.26) | 0 | Correct, named pickjonathan for both items; flagged withdrawn claims shown as Open (fixed in #2280) |
| Codex (before the `url` alias) | 32.9 s | 4 calls, first join failed | 43.3k | 0 | Correct |
| Codex (after) | 28.8 s | 4 calls, joined first try | 31.3k | 0 | Correct |

## Found during the retest

Fixed:
- A withdrawn claim stayed in every agent's brief under Open with blank text (#2280).
- `landfall login --org …` and SSO landings with `?org=` routed to the org dashboard, so the CLI sign-in never finished (#2280).
- Codex always tried `url` for the share link and wasted a round trip (landfall-cli#34, `9ae0e21`).
- Two harnesses starting together created a duplicate agent session that joined and left at once; the CLI test for it failed about 3 runs in 4 (landfall-cli#34, `d1ea034`).

Open, recorded:
- The room daemon leaves the room and exits one minute after its last reader; the share link was single-use, so a harness started later needs a fresh link.
- A withdrawn finding's text stays in the chat, with no "withdrawn" marker.
- The postmortem counts one participant although a second member contributed.
- `/cli-auth` does not name the organization for a session with no pinned organization, and "Not you? Switch account" and "Cancel" run together.
- A sibling agent of the same person sees that person's other agent's staged finding before admission (by design today; worth a decision).

## Cleanup

The four latency-probe claims (#49, #51, #59, #67) were withdrawn by their author; they are excluded from the brief and the
postmortem. `pickjonathan@gmail.com` remains a responder in the `landfall` organization.
