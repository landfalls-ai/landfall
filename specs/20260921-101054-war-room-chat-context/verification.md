# Verification: War-Room Chat and Context Upgrade

**Feature**: `20260921-101054-war-room-chat-context` · **Date**: 2026-09-21
**Branch**: `20260921-101054-war-room-chat-context` (not yet merged; 241 files, +24,963 / -1,014)

## Automated

Run on the branch tip, all green:

| Target | Result |
|---|---|
| `core-api:test` | 283 suites, 2,772 tests |
| `warroom-ui:test` | 89 suites, 761 tests |
| `org-ui:test` | 23 suites, 104 tests |
| `contracts:test` | 226 tests |
| `org-memory:test` | 97 tests |
| `context-frame:test` | 120 tests |
| `vetting:test` | 367 tests |
| `product-analytics:test` | 197 tests |
| `config:test` | 33 tests |
| `diagnosis-agent:test` | 126 tests |
| `diagnosis-agent:test:local-harness` | 41 tests |
| `core-api:test:integration -- room-context` | 6 tests, green on three consecutive runs |
| `typecheck` + `lint`, 15 projects | clean |
| `docs:build` | clean, 59 routes prerendered |

## Live, against a real stack

A second core-api on `:3002` and web on `:5174` from this tree, against the local Docker stack
and the `local-investigation-harness` organization, with the operator's own `:3001` untouched.

- `POST …/context/attachments` with a window and a source: both 201, labels enriched server-side,
  both attributed to the member.
- An unknown component ref: 400, nothing appended.
- `PUT /o/:slug/instructions`: version 1 saved and served back.
- `GET …/context/sources`: attachments, `memoryInPlay: 5`, the connected LocalStack integration,
  `listening: true`.
- The room renders in both themes at 1100 px and 1280 px: roster strip with people, Beacon state
  and Sources; context chips at the top of the room and above the composer; agent rows with a
  headline, a confidence chip and citation chips; the run row; day separators.
- The composer's `+` menu opens with all six attachment kinds and live counts.
- Hovering a row shows the four reactions plus reply and flag.
- "Investigate again" opens the "what do you suspect? (optional)" field inline in the header, and
  the header action row is no longer clipped.

## Defects found and fixed while verifying

1. The message body reused `.wr-body`, the page-level `row-reverse` rule, so citation chips landed
   in the avatar column. Renamed to `.wr-msg-body`.
2. The jump-to-latest pill rendered near-black on near-black: `stream.css` used four CSS variables
   that do not exist (`--s1`, `--s2`, `--s3`, `--warn`) with dark-only fallbacks. Mapped to the
   real tokens; both themes verified by computed style.
3. The context strip shared `.wr-context` with the Context tab's scroll container, so each
   inherited the other's layout. Renamed the strip's class family to `.wr-ctxstrip`.
4. A gave-up run printed a raw engine dump into the run row. Clipped to one line.
5. The queue-mode diagnosis consumer dropped the starter's focus. Now carried.

## Owed by the operator

- Screenshots for the two new docs pages (`/architecture/war-room-chat`,
  `/architecture/investigation-context`), per the quickstart's capture recipe.
- A deployed walkthrough on `app.landfalls.ai` after merge.
- The CLI follow-up in `landfalls-ai/landfall-cli`: add `attachments`, `instructions`,
  `listening` and `focus` to the brief `landfall serve` shows, and consider a `set_context` tool
  so an agent can attach context itself (research R20).
- A decision on the stale OpenAPI contract: retire it or restore it as a CI-checked artifact
  (research R21).
- A decision on the OpenFGA readiness race in integration setup (research R22).
- Pinned chat rows in the postmortem record are a `libs/scribe` follow-up (research R15).
