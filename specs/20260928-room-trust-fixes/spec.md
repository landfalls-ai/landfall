# Room trust fixes: what the first two-harness run on production found

**Date:** 2026-09-28
**Branch:** `20260928-room-trust-fixes` (monorepo), `20260928-per-harness-sessions` (`landfalls-ai/landfall-cli`)
**Source:** the two-harness run in production room 160 (a real `OtelCollectorInternalDown` alert). Claude Code staged a
host-stall finding (claim #11), Codex CLI checked it independently (claim #15), a second org member corroborated #11,
and it was admitted: the first admission on production. The flow worked; the run also surfaced the defects below.

This is a defect record, not a new capability. Every item traces to something observed live on 2026-09-28.

## Findings and requirements

| # | Observed | Requirement |
|---|---|---|
| F1 | `/cli-auth` approved the CLI sign-in on page load for whichever account the browser was signed in to, with no confirmation and no sign of which account. A link opened in the wrong window silently connected the wrong account. | **FR-001** The page shows the signed-in email and organization and connects nothing until the person presses "Connect as &lt;email&gt;". It offers "Not you? Switch account" and "Cancel". A mismatched `?org=` is warned about. |
| F2 | Claude Code and Codex on one machine shared one agent session: same `agentInstanceId`, same label "edge-agent". The room showed them as one agent, and each harness dropped the other's events as its own echo. | **FR-002** Each harness on a machine joins as its own agent session, labelled by harness ("Claude Code", "Codex", ...), so attribution and echo suppression are per harness. |
| F3 | An admitted finding rendered twice in the war-room chat: the `edge.finding` row and the admitted `claim.staged` row with the same text. | **FR-003** A claim staged from a finding renders once, on the finding's row, with its state (waiting, admitted by X, ruled out). Claims with no source row in the stream still render on their own. |
| F4 | `get_brief` listed the admitted finding as established without saying who vouched for it; Codex guessed and credited the wrong claim. | **FR-004** Each admitted brief item carries `admission`: trigger, the corroborators whose votes counted (never the author or the author's own human), or the admin and reason on a direct admission. The CLI renders it. |
| F5 | An admission reached an agent only as "+1 routine" in `get_updates`; hook cursors were shared across harnesses in one directory, so one harness's hook marked events read for the other. | **FR-005** `claim.admitted` is substantive in the delta, summarized as "#N corroborated and admitted: &lt;statement&gt;" by the counted corroborators. Hook and update cursors are per harness. |
| F6 | The postmortem read "Root cause: None established" although a finding had been admitted. | **FR-006** The postmortem has an "Established findings" section, and the no-root-cause wording points to it when findings were admitted. |
| F7 | A human's vote on their own agent's claim returned 2xx and was silently ignored. | **FR-007** Posting a finding IS the author's vote for it (operator directive, 2026-09-28): the tally starts at "1 for", the voter list shows the author as "posted it", and `required` is the class bar plus the author. The bar itself is unchanged: the author's vote can never admit the claim alone, so a claim still needs a voice other than its author. A second vote by the author (or by the human behind the authoring agent) is refused with 409 and "Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you."; vote buttons on one's own claim are disabled with the same words, and a refusal is shown beside them. |
| F8 | The room could not read the organization's own Prometheus, Loki or Grafana: the connections are plain http to private hosts and the credential proxy allows https only. Prometheus and Grafana were also unreachable from the app host at the network level. | **FR-008** An org admin can allow plain http on a Prometheus, Loki, Grafana or remote-source connection, only to private or unique-local addresses (never loopback, link-local, CGNAT or public), audited. Terraform opens 9090 and 3000 on the observability host to the app security group only. |
| F9 | A share-link mint for incident id `undefined` returned 500. | **FR-009** A malformed incident id answers 404, globally (Prisma P2023) and at the incident existence check. |
| F10 | `oncall.schedule.resolved` was appended on every on-call panel mount (seven times in an afternoon on an open room), and the stop hook treated each one, and voice recording toggles, as news from investigators. | **FR-010** An unchanged schedule resolution is not appended again. The CLI counts only investigator news (an allow-list mirroring the server's delta classifier) toward hooks. |

## Out of scope

- Beacon's own findings bypassing the admission gate (`diagnosis.service.ts:835`, `:873`). Recorded in the investor Q&A as an
  open product decision; not changed here.
- Rotating or changing any production credential, and the Buzz and MDM items owed elsewhere.

## Definition of done

Unit suites for every touched project green; the monorepo PR merged to `dev` with CI green and deployed; the CLI PR merged
and the submodule pin moved (the four-part edit); then the two-harness run repeated on production with every FR checked
live and recorded in `verification.md`.
