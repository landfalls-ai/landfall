# Feature Specification: Snapshot evidence and connection suggestions

**Feature directory**: `specs/20261003-010000-snapshot-connect-suggestions`
**Created**: 2026-10-03
**Status**: Draft, accepted in direction by the operator on 2026-10-03, awaiting the senior design review
**Input**: Operator, 2026-10-03: "resources that are available to edge agents of investigators but not
available to Landfall. For example an AWS account that isn't connected to the Landfall org but the edge
investigator does investigate. We should be able to share and create a static widget that relates to the
unknown resource that the investigator investigated, and Beacon should know to suggest a new connection.
For example connect your repo source code to investigate code, connect the AWS account so the Landfall org
can live trail the resource." Then: "I accept the suggestion. Prepare a plan how to implement the
suggestion to connect new resources that a widget was created for them, in static manner because the edge
agent has access and Beacon or the platform do not."

## Why

A responder's own coding agent often reaches further than the organization's connections: their AWS
profile, a repository on their laptop, a cluster in their kubeconfig. Today it can already post a
data-only snapshot card into the room (`edge.widget`), but the room cannot tell where that data came
from, nobody is told that the organization could see it live by connecting it, and the next incident on
the same account starts blind again. This feature keeps what the investigator found, says honestly what
it is (a snapshot read with a person's own access), and turns each gap into one suggestion an
administrator can act on.

Positioning check (pitch/): this strengthens the shared-context claim. The room learns what each
responder's harness can see, without Landfall ever holding that person's credentials.

## User Scenarios & Testing

### User Story 1: Share what my agent found in an account Landfall cannot see (P1)

Dana's coding agent reads CloudWatch in AWS account 111122223333 with Dana's own profile. That account is
not connected to the organization. Dana asks her agent to share the latency chart with the room.

**Independent test**: with no AWS connection for that account, share a chart from the CLI with its origin;
the room shows it as a snapshot from that account, captured by Dana's agent, not live.

**Acceptance scenarios**

1. **Given** a room and an investigator agent with access the organization lacks, **When** the agent shares
   a chart naming its origin (provider `aws`, account `111122223333`, region `eu-west-1`), **Then** the
   room shows the card with "Snapshot. Read by Dana's agent with Dana's access from AWS account ending 3333,
   eu-west-1, at 14:02. Not live." and the card never offers to refresh.
2. **Given** that card, **When** a member opens its info panel, **Then** it shows the resource the card is
   about, the origin, who captured it and when, and that the data was not verified by Landfall.
3. **Given** the agent sends words and a chart in one share, **Then** both reach the room: the chart as the
   card and the words as its note (today the words are dropped).
4. **Given** a card whose data contains a secret-shaped string or exceeds the size limit, **Then** the
   secret is redacted before it is stored, and an oversized card is refused with a message the agent can
   act on.
5. **Given** a member or an agent posts a snapshot card through the general timeline route instead of the
   share route, **Then** it is refused (today it is stored unvalidated).

### User Story 2: Beacon knows what it cannot see, and suggests connecting it (P1)

**Independent test**: after the share in story 1, the room shows one suggestion to connect AWS account
ending 3333, and asking Beacon about that account gets an answer that names the gap.

**Acceptance scenarios**

1. **Given** a snapshot whose origin no connection of the organization covers, **When** it is shared,
   **Then** within 10 seconds the room shows one suggestion card: "Landfall cannot see AWS account ending 3333.
   Dana's agent read it with her own access. Connect it so the room can follow it live." with a Connect
   button for administrators and "Ask an administrator" for everyone else.
2. **Given** the same origin is shared again in the same room, **Then** no second card appears; the
   existing card counts the extra evidence.
3. **Given** the origin IS covered (a connected AWS account, a declared member account), **Then** no
   suggestion appears and the card offers "Rebuild live with Beacon".
4. **Given** coverage cannot be decided (a provider Landfall cannot check), **Then** no suggestion appears.
5. **Given** Beacon's own query is refused because a source is not connected for the incident, **Then** the
   same reactor may suggest connecting that source, under the same limits.
6. **Given** a member asks Beacon "what is going on in account ending 3333", **Then** Beacon says it cannot query
   that account, points at the snapshot as reported by Dana's agent (unverified), and refers to the
   suggestion; it never presents the snapshot's numbers as its own observation.
7. **Given** an administrator clicks Connect, **Then** the matching connection wizard opens with the
   account (or repository) filled in; nothing is connected without the administrator completing it.
8. **Given** the connection is completed, **Then** the suggestion card shows "Connected" and every snapshot
   card for that target offers "Rebuild live with Beacon".

### User Story 3: The organization remembers its blind spots (P2)

**Independent test**: two incidents that each produce a suggestion for the same account leave one open
"connect" improvement in the Company second brain, with both incidents as evidence, which closes itself
when the account is connected.

**Acceptance scenarios**

1. **Given** a suggestion whose evidence was admitted or pinned by a person, or that a person marked
   "connect later", **Then** the Company second brain holds one open improvement of kind `connect` for that
   target, org-wide, listing every incident that hit it.
2. **Given** a person judges a suggestion "not ours" (for example a personal sandbox account), **Then** no
   later room suggests that target again and the improvement is dismissed with that reason.
3. **Given** the target becomes connected, **Then** the improvement is marked done with the connection as the
   reason.
4. **Given** the Integrations page, **Then** it lists open connect suggestions ("Seen in 3 incidents, last on
   Oct 2") above the catalog, each with its Connect button.

### User Story 4: A repository instead of an account (P2)

Same as stories 1 and 2 with origin `{provider: github, scope: repository acme/payments}`: covered when the
organization's GitHub installation includes that repository; the suggestion offers to add the repository to
the installation.

### Edge cases

- A demo or practice room never produces a suggestion or an improvement.
- An origin the agent reports is self-reported. The card and the suggestion say "reported by Dana's agent";
  connecting still goes through the provider's own verification (AWS STS, the GitHub installation), so a
  false report can at most produce a suggestion an administrator dismisses.
- At most three suggestion cards per incident; further gaps only add to the org-level list.
- A guest (share-link) investigator's snapshot: the card works; the suggestion names "a guest's agent".
- An account id inside a card is visible to everyone who can read the room. That is already true of the
  card's data today; the suggestion adds no new disclosure beyond the room.
- The AWS connection was made with access keys and has no stored account id yet: coverage reads it from the
  next successful verify; until then coverage for that provider is unknown and nothing is suggested.
- Edge desktop and the MCP Apps canvas render the same cards and must carry the same labels.

## Requirements

### Snapshot provenance

- **FR-001**: A snapshot card (`edge.widget`), a finding and a note from an investigator's agent MAY carry
  `capturedFrom {provider, scope {kind, id, label?}, region?}`; a snapshot card MAY also carry a `note` of at
  most 400 characters. Both are validated by a closed schema; unknown fields are dropped. `capturedFrom` is
  kept with the timeline for as long as the incident, visible to anyone who can read the room.
- **FR-002**: `provider` is one of `aws`, `gcp`, `azure`, `github`, `gitlab`, `kubernetes`, `datadog`,
  `other`. `scope.kind` is one of `aws_account`, `gcp_project`, `azure_subscription`, `repository`,
  `cluster`, `datadog_org`, `other`.
- **FR-003**: The card's existing optional `entity` (an `EntityRef`) is kept, and the server stamps its
  `entityKey` so the resource page lists the snapshot.
- **FR-004**: The serialized card data is limited to 256 KB and secret-shaped strings in it are redacted on
  the server, failing closed, with the same rules as Edge captures.
- **FR-005**: The general timeline route refuses `edge.widget`, every `agent.widget.*` type and the event
  types this feature adds, for every principal (member, API key, edge session, guest). They are written only
  by their own routes or by the product.
- **FR-006**: The card is labelled as a snapshot read with the contributor's own access, with origin, time
  and "not verified by Landfall", in the web app, Edge desktop and the MCP Apps canvas. (The MCP Apps canvas
  does not show agent snapshot cards today; this feature adds them there.)
- **FR-007**: A share that carries words and a card keeps both.
- **FR-008**: Beacon's room context gets each snapshot's title, entity, origin, contributor and time,
  marked unverified, and never its data.

### Coverage and suggestion

- **FR-009**: Coverage of a target is decided by a deterministic rule with three answers: covered, not
  covered, unknown. No model decides it.
- **FR-010**: AWS: an account is covered when a configured AWS connection's own account or one of its
  declared member accounts matches. The own account is read from the role ARN, or stored at verify from
  STS GetCallerIdentity.
- **FR-011**: GitHub: a repository is covered when the organization's installation includes it.
- **FR-012**: Kubernetes: a cluster is covered when a Landfall cluster agent for it is registered
  (feature `20261003-020000-k8s-cluster-agent`); until that feature ships, unknown.
- **FR-013**: Any other provider is unknown in this feature.
- **FR-014**: When a snapshot or an admitted finding names a not-covered origin, the product appends one
  `connection.suggested` event per target per incident, at most three per incident, never in a demo room.
  The third card says how many further gaps the room has seen.
- **FR-014a**: When Beacon's query is refused because a source type (for example CloudWatch) has no
  connection at all, the product may suggest connecting that source type. This is a provider-level
  suggestion with its own key, since a refused query names a source, not an account.
- **FR-015**: A person can judge a suggestion `connect_later`, `not_ours` or `dismiss`
  (`connection.suggestion.judged`, human-only).
- **FR-016**: The room renders the suggestion as a card with a Connect action for administrators that opens
  the provider's wizard prefilled, and "Ask an administrator" for others.
- **FR-017**: When a connection that covers a suggested target is made, the product appends
  `connection.covered` to each open incident holding that suggestion; the card updates to Connected and the
  snapshot cards for that target offer "Rebuild live with Beacon", pushed live to everyone in the room.
- **FR-018**: Beacon's scope text lists not-covered targets seen in the room, and its instructions say to
  name the gap and point at the suggestion instead of guessing.

### Organization level

- **FR-019**: The Company second brain gains an improvement kind `connect`, deduplicated org-wide per
  target, written when a suggestion's evidence is admitted or pinned or a person chose `connect_later`.
- **FR-020**: `not_ours` dismisses the improvement with the reason and the person's name, and suppresses
  future suggestions for the target org-wide; an administrator can reopen it from the Integrations page.
- **FR-021**: A connect improvement is marked done when its target becomes covered.
- **FR-022**: The Integrations page lists open connect improvements with their incident count and last
  seen date.

### CLI (separate pull request in `landfalls-ai/landfall-cli`)

- **FR-023**: `share_with_room` and `post_widget` accept `capturedFrom`, `entity` and `note`; the CLI's
  local widget check enforces the same size limit; its secret redaction and working-directory hold cover
  card data and the note; a share with words and a card sends both.

### Documentation

- **FR-024**: The docs site gains a page "When your agent sees more than Landfall" with annotated
  screenshots of a snapshot card, a suggestion and the Integrations list, and the Integrations Architecture
  page describes the coverage rule.

## Key entities

- **Snapshot origin** (`capturedFrom`): provider, scope, region; self-reported by the contributor's agent.
- **Coverage**: covered, not covered or unknown, for one target against the organization's connections.
- **Connection suggestion**: one per target per incident; event `connection.suggested` with target, reason,
  evidence sequence numbers and contributors; judged by a person.
- **Connect improvement**: an org-wide Company second brain improvement of kind `connect` for one target.

## Success criteria

- **SC-001**: A snapshot shared from an unconnected account is labelled with its origin and "not live" in
  every surface that renders it (web, Edge desktop, MCP Apps canvas), checked by tests and screenshots.
- **SC-002**: The suggestion appears within 10 seconds of the share in 95% of cases. A suggestion missed
  while the background worker restarts is made on the room's next contribution or the next coverage read.
- **SC-003**: The same target never produces a second card in one incident, and never more than three cards
  in one incident, under a load test of 50 shares.
- **SC-004**: No snapshot with a secret-shaped string is stored unredacted (fixtures from the gitleaks set).
- **SC-005**: Nothing outside the share route can write `edge.widget`, `agent.widget.*`,
  `connection.suggested` or `connection.suggestion.judged`, proven per principal type.
- **SC-006**: Asked about a not-covered target, in chat and in an investigation run, Beacon names the gap in
  at least 9 of 10 runs of a fixed evaluation scenario, and never states the snapshot's numbers as its own
  observation. A recorded manual gate on the local model, not a CI test.
- **SC-007**: Connecting a suggested target closes its card and its improvement without a page reload.

## Assumptions

- Agents report origin honestly most of the time; the design tolerates a false report (FR edge cases).
- An AWS account id, a repository name and a cluster name are not secret inside the organization's own room.
- One suggestion per target per incident is the right granularity; the org-level list carries the rest.
- The CLI change ships after the server change, in its own pull request, with the four-part pin move.
