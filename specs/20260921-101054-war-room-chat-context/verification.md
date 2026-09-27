# Verification: War-Room Chat and Context Upgrade

**Feature**: `20260921-101054-war-room-chat-context` · **Date**: 2026-09-21
**Branch**: `20260921-101054-war-room-chat-context` · **PR**: #2265 (open against `dev`)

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

## Review round (2026-09-21, after the PR opened)

The repo's own `/code-review high` pass over this diff terminated on the account's monthly spend
limit. Two automated review passes were posted on PR #2265 instead, and they covered that gap
properly: between them they raised nine blocking findings. Every one was verified against the
source before anything was changed, and every one was real. All nine are fixed, with twelve
non-blocking items taken in the same pass. The reply on the PR lists them individually.

**The finding that mattered most was filed as non-blocking.** One review noted that
`room-context.service.ts`'s `past_incident` ref resolution read inside `withTenant` but without an
explicit `tenantId` predicate, unlike every sibling case, and that no test proved the boundary
held. Writing that test showed the boundary did NOT hold: attaching another organization's incident
id from a room returned `201`. The read is now `findFirst` with the tenant in the `where`, RLS
stays the outer guard, and both the integration suite and the unit fake assert it. A second finding
was equally consequential for the product rather than for security: `ChatStream` declared the four
card-control props and `RoomPanel` passed none of them, so memory proposals, related-incident
judging, repo-mapping confirmation and the staged-review link rendered read-only for every viewer.
Four of this feature's own headline requirements had no controls in the shipped product.

CI's `verify` job is green on the branch tip (run 35605485911). The constitution's mandatory
senior design review ran earlier, at the plan stage; its 18 findings are recorded at the end of
`research.md`.

`origin/dev` moved three commits ahead during implementation (the canvas widget-identity work) and
was merged in; seven files conflicted. The resolutions kept both sides everywhere they added
different things, and one real interaction needed care: dev's "Ask Beacon about this widget"
prefill targeted the old `<input>`, which this feature replaced with a `<textarea>`, so the effect
was repointed at the new ref and now also sets the caret state the mention picker reads.

## Design correction (2026-09-21, operator review of the built room)

The operator's words: so much information at the top that it made the chat itself small. Measured
before changing anything, against an 874px panel: four stacked strips above the first message
totalling **261px** (roster 92, a second copy of the context chips 93, search 33, filter 43),
leaving the conversation **426px, 49%**. Chrome and conversation were almost exactly even in a
product whose premise is that the conversation is the hero.

The information was right; its weight was wrong. It is reference consulted occasionally, not text
read continuously. It is now one **34px** room bar of chips, each opening a popover that holds the
detail: stacked avatars for who is here, a Beacon chip with its state and current step, and a scope
chip that absorbed both the Sources group and the entire duplicate top context strip. Search
collapses to an icon that expands inline; the filter joins the same row. The chips above the
composer stay, because that is where the control that creates them lives.

Measured after: **chrome 41px, stream 681px, 78% of the panel.**

`FR-001` and `FR-023` had mandated the rejected layout, so both are amended in `spec.md` with the
measured reason, and a new `FR-001a` makes the conversation outranking its chrome a testable
requirement rather than a matter of taste.

## A conflicting PR silently blocks CI (recorded 2026-09-21)

After a push, only the push-triggered `Verify Feature Branch` ran; the `CI` workflow did not fire
at all, with no skipped or cancelled run to show for it. Cause: `dev` had moved again and put the
PR into a CONFLICTING state, and GitHub cannot build the merge commit a `pull_request`-triggered
workflow runs against, so it runs nothing. Not a flake, and re-running or re-pushing the same
commit would never have helped. The fix is to merge the base in and resolve; CI fired within
seconds of the PR going MERGEABLE again. Worth knowing because the absence of a run reads like a
queue delay rather than a blocked state.

## The CLI follow-up (done, 2026-09-26)

`landfalls-ai/landfall-cli#33`, merged as `8f4ecf28`. `get_brief` decodes and renders the four
fields the frame has carried since this feature merged and the CLI was throwing away: the scope a
human pinned (led by the line that makes it worth sending, "read within it unless the person says
otherwise"), the organization's instructions, the run's focus, and the explicit case where Beacon
has stopped answering chat. Three decisions worth keeping:

- `Listening` is a `*bool`, not a `bool`. A server older than this feature omits the field, and
  Go's zero value would have reported every such room as one where Beacon had gone quiet.
- The instructions body renders whole and is never truncated; a silently cut instruction is worse
  than a long brief. Component sections arrive already filtered by the server to the components
  pinned in this room, so the CLI renders what it is given rather than re-deriving that rule.
- **No `set_context` tool** (closing research R20). `context.attached`, `context.detached`,
  `steer.recorded` and `beacon.listening.changed` are all in the server's
  `HUMAN_ONLY_EVENT_TYPES`, so an agent principal is refused at the append. A tool here would
  have been a verb that always failed, and the underlying rule is right: the room's scope is a
  decision the people in it make about their own room, not their agents'.

A wire-decode test in `internal/client` pins the four json tags against a payload transcribed
from the server's frame type. That is the failure mode the CLI could not otherwise see: a tag
typo compiles, passes every render test written against a Go literal, and silently empties the
block.

Not verified live: the local CLI credentials have expired and `POST /auth/cli-refresh` rejects
the stored refresh token, so a real `get_brief` against a room with something pinned needs
`landfall login` from the operator first.

The submodule pin moved with it (monorepo side): the pointer, `CLI_PINNED_COMMIT` and the
fixture's `source.pin`. Tool counts unchanged at 17 / 19 / 12 / 20, re-verified at the new pin
rather than assumed — the only `tools.go` edit is `get_brief`'s description string.

## Owed by the operator

- Screenshots for the two new docs pages (`/architecture/war-room-chat`,
  `/architecture/investigation-context`), per the quickstart's capture recipe.
- A deployed walkthrough on `app.landfalls.ai` after merge.
- A decision on the stale OpenAPI contract: retire it or restore it as a CI-checked artifact
  (research R21).
- A decision on the OpenFGA readiness race in integration setup (research R22).
- Pinned chat rows in the postmortem record are a `libs/scribe` follow-up (research R15).
