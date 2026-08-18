# Quickstart: Beacon Real-Time Chat & Code-Context Investigator

Manual/integration verification scenarios for this feature, one per user story. Each assumes a running `core-api` + `apps/web` against a tenant with an open incident (and, for US4/US5, a connected GitHub App per `specs/20260818-github-repo-integration`).

## US1 — Real answer to a direct question

1. Open an incident with a concluded initial investigation (at least one finding/hypothesis already on the timeline).
2. In chat, send `Beacon, check whether the deploy that landed before this started also touched the config file.` — a question requiring genuinely new evidence, not a rephrase of anything already found.
3. **Expect**: a reply appears attributed as a live agent turn (not a template badge), citing at least one piece of evidence not present in the timeline before the question (`groundedIn` non-empty).
4. Send an ordinary human-to-human message in the same incident ("anyone on this yet?"). **Expect**: no agent reply.
5. Send 8+ Beacon-directed messages within one minute. **Expect**: replies beyond the configured `maxPerMin` are visibly deferred/coalesced, not silently dropped, and the room is told this is happening.

## US2 — Address-by-name works

1. Send `Beacon: pull the latest CloudWatch numbers for this service.` (leading token, no `@agent`, no trailing `?`). **Expect**: triggers a reply, same as `@agent` would.
2. Send `I think Beacon already covers this case in its usual sweep` (mid-sentence mention, not leading token, no `@agent`, not a question). **Expect**: no real agent turn triggered by the mention alone — per the senior-review-corrected FR-002/FR-004, only an explicit leading-token "Beacon" or literal `@agent` triggers a real turn; a bare question no longer independently qualifies under this feature.
3. Look for the war room's in-room guidance (first-run hint or persistent short copy). **Expect**: it explains addressing Beacon directly and separately clarifies Grandbo/Org Memory is a different, non-chat surface.

## US3 — Beacon inside a sub-investigation

1. Open a sub-investigation via `?sub=<humanActorId>` (an investigator's own trail).
2. Address Beacon directly within that view.
3. **Expect**: a real, freshly-grounded reply appears, filterable into that same investigator's trail (`filterChatEvents` still shows it under that `subTab`), and the evidence it cites is scoped to that sub-investigation rather than blended with unrelated parent-room findings.

## US4 — Code-finding widget

1. Trigger (or have a joined edge agent post) a finding carrying a `codeRef` (file + line range in a connected repo).
2. **Expect**: a dedicated `codeFinding` widget appears on the canvas (not only the existing chat-message badge), showing the snippet, the cited line range, and a link that opens the exact commit/file/line.
3. Post a finding with no `codeRef`. **Expect**: no `codeFinding` widget is created for it.

## US5 — Automatic repo mapping on GitHub connect

1. As an org admin with at least one known service and no manual repository mapping configured, complete the GitHub App connection flow.
2. Within a few minutes, check Org Memory / the integration's mapping view. **Expect**: an automatic mapping attempt has run; confident matches show as `confirmed`, ambiguous ones show as `pending-confirmation` and are visually distinct.
3. Start a new investigation on a service with a confirmed automatic mapping. **Expect**: the agent resolves the correct repository on the first attempt — no guess-and-404 against GitHub.
4. Manually map a different service first, then re-run/verify the automatic pass does not overwrite that manual entry.
