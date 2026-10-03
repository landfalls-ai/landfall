# Paging tool setup

How to point your paging tool at Landfall so that a page opens — or attaches to — a Landfall
incident automatically.

**Audience: an administrator of a Landfall organization**, working in their own PagerDuty or
Opsgenie account. It assumes no knowledge of how Landfall is built. Every step should be
followable without opening the source tree; if a step here needs you to read code, that is a bug in
this document.

These are **push**-based integrations: your paging tool calls Landfall. That makes them different
from the pull-based integrations configured on the in-app integrations page (where Landfall calls
out to a provider using a credential you paste in), and it is why they need setup steps on the
provider's side as well as inside Landfall.

Each section below covers the same three things:

1. where to find your organization's ingest URL and its secret;
2. the exact steps in that provider's own UI;
3. how to send a test alert and confirm it arrived.

> **Status: written, not yet walked.** Both sections below are real and can be followed
> ([#433](https://github.com/landfalls-ai/landfall/issues/433),
> [#434](https://github.com/landfalls-ai/landfall/issues/434)), and both are accurate to the
> shipped code as of 2026-08-10. Neither has yet been confirmed against a live round trip —
> [#435](https://github.com/landfalls-ai/landfall/issues/435) walks this document end to end
> against a running environment. Until it has, expect provider-UI wording to have drifted; the
> Landfall-side URLs, headers and responses are read from the source and are exact. Delete this
> note once #435 has passed.

## PagerDuty

Landfall accepts **PagerDuty Webhooks v3**. When a PagerDuty incident is triggered, escalated or
resolved, PagerDuty calls Landfall, and Landfall opens a war room for it — or attaches the update
to the room that PagerDuty incident already opened.

You will do this in three passes, and **the order matters**: PagerDuty only shows you the signing
secret once, at the moment you create the subscription, so you create the subscription first and
bring the secret back to Landfall second.

### What you need before you start

- **Admin access to your Landfall organization** — the integrations page is admin-only.
- **Permission to manage webhook subscriptions in PagerDuty** (Admin, Global Admin or Account
  Owner on the PagerDuty side).
- **A PagerDuty REST API token** with read access. Landfall's PagerDuty connection requires one
  before it will save, because the same connection also powers the on-call read used elsewhere in
  the product. Create it in PagerDuty under **Integrations → API Access Keys**.

### Step 1 — find your organization's ingest URL

Your ingest URL is your Landfall API host followed by `/triggers/pagerduty/` and your
**organization slug**:

```
https://<your-landfall-api-host>/triggers/pagerduty/<your-org-slug>
```

Your organization slug is the `slug` in the address bar while you are signed in to Landfall — for
example, in `https://app.landfalls.ai/?integrations=1&slug=acme` the slug is `acme`.

On Landfall's own `dev` environment the API host is `api-dev.landfalls.ai`, so an organization
with the slug `acme` would use:

```
https://api-dev.landfalls.ai/triggers/pagerduty/acme
```

If you are unsure of the API host for your environment, it is the same host the Landfall web app
makes its API calls to — ask whoever operates your Landfall deployment.

> **The slug in that URL is not a password.** It only selects which organization's secret the
> request is checked against. The signature is what authenticates the call, so treat the URL as
> non-secret and the signing secret in step 2 as the credential.

### Step 2 — create the webhook subscription in PagerDuty

1. In PagerDuty, go to **Integrations → Generic Webhooks (v3)** and choose **+ New Webhook**.
2. **Webhook URL** — paste the ingest URL from step 1.
3. **Scope Type** — choose **Service** and pick the service whose incidents should reach Landfall,
   or **Account** to send every service's incidents. Start with a single service; you can widen it
   later.
4. **Event Subscription** — select these three event types:
   - `incident.triggered`
   - `incident.escalated`
   - `incident.resolved`

   You may leave others selected if you prefer; Landfall accepts and ignores every event type it
   does not handle, and answers `200` so PagerDuty does not retry them. Sending only the three
   above keeps the traffic down.
5. Save the webhook. PagerDuty now shows you a **signing secret** (at the time of writing it is
   presented once, prefixed `pdus+_`). **Copy it now** — PagerDuty will not show it again. If you
   lose it, delete the subscription and create a new one.

### Step 3 — give the secret to Landfall

1. In Landfall, open the integrations page: **`https://<your-landfall-web-host>/?integrations=1&slug=<your-org-slug>`**
   (or use the in-app navigation to Integrations).
2. Find **PagerDuty** and open its connection.
3. Fill in:
   - **REST API token** — the token from "What you need" above (required).
   - **Webhook v3 signing secret** — the value you copied in step 2.
4. Save.

Until that signing secret is set, Landfall **refuses every PagerDuty delivery for your
organization**. There is no separate on/off switch — setting the secret is what turns the ingest
URL on, and clearing it is how you turn it off.

**Rotating the secret:** create a new subscription in PagerDuty, paste the new secret into
Landfall, then delete the old subscription. Landfall accepts a delivery signed with **any** secret
currently configured on any of your PagerDuty connections, so doing it in that order means no
delivery is dropped mid-rotation. A cached secret can take up to a minute to take effect.

### Step 4 — send a test event and confirm it arrived

1. In PagerDuty, open the webhook subscription you created and use **Send Test Event**. PagerDuty
   sends a sample `incident.triggered` payload to your ingest URL.
2. PagerDuty shows the response it got. **`201` or `200` means Landfall accepted it.**
3. In Landfall, open your organization's incident list. A test event that Landfall accepted as a
   new incident appears as a new war room.

A more realistic end-to-end check is to trigger a real test incident on the scoped PagerDuty
service and then resolve it: you should see one war room open on the trigger, and the resolution
land on that same room rather than opening a second one.

### What the responses mean

If you are reading PagerDuty's delivery log, this is how to read Landfall's answers:

| Status | Meaning | What to do |
|---|---|---|
| `201` | A new war room was opened for this PagerDuty incident. | Nothing. |
| `200` | Accepted. Either it attached to the room this PagerDuty incident already opened, it was a redelivery of something already recorded, or it was an event type Landfall does not act on. | Nothing. |
| `401` | Landfall could not verify the signature. | The signing secret in Landfall does not match the subscription's, is not set at all, or the org slug in the URL is wrong. Re-check steps 1 and 3. |
| `400` | The body was not a PagerDuty v3 webhook envelope. | Check the URL is pointed at Landfall and not at something else, and that the subscription is a v3 Generic Webhook. |

`401` is deliberately identical for every authentication failure — a wrong secret, an unset secret
and an unknown organization slug all look the same from outside, so the endpoint cannot be used to
discover which organizations exist. The specific reason is recorded in Landfall's audit log, so
ask your Landfall operator if you need to know which of the three it was.

### Limits worth knowing

- **Request size:** bodies over **512 KB** are refused. Real PagerDuty payloads are a few KB.
- **Rate:** the endpoint accepts up to **120 requests per minute** from a given source address
  (PagerDuty delivers from its own egress addresses, so the budget is not per-organization in
  practice). Well above a busy day's paging volume.
- **Redeliveries are safe.** PagerDuty retries when it does not get a timely answer. A redelivered
  event attaches to the existing war room; it does not open a second one.

## Opsgenie

Landfall accepts **Opsgenie action webhooks**. When an alert is created, acknowledged or closed in
Opsgenie, Opsgenie calls Landfall, and Landfall opens a war room for that alert — or, for an alert
that already has one, records the acknowledgement or closure on the room that alert already opened.

> **Read this before you adopt it: Opsgenie reaches end of life on 2027-04-05.** Atlassian has
> announced that Opsgenie will stop being sold and then stop operating, with that date as the end
> of support. This integration exists because a large number of teams are still on Opsgenie today
> and should not be dark to Landfall in the meantime — not because Opsgenie is a good place to be
> standing in 2027. If you are choosing a paging tool now rather than migrating off one, use the
> PagerDuty section above instead. If you are already on Opsgenie, this is fully supported and
> nothing here is a stopgap; just go in knowing the clock is running, and plan the migration on
> your own timetable rather than Atlassian's.

You will do this in three passes, and **the order matters**: Landfall shows you the webhook secret
exactly once, when you issue it, and Opsgenie needs that value while you are creating the
integration. So you issue the secret in Landfall first and carry it into Opsgenie second.

### What you need before you start

- **Owner or admin on your Landfall organization** — issuing the webhook secret is an admin-only
  action. A member cannot do it.
- **Permission to add integrations in Opsgenie** (Account Admin, or a team admin for a
  team-scoped integration).
- **A terminal with `curl`**, or any other way to make an authenticated HTTP request. Unlike
  PagerDuty, **there is no control on Landfall's integrations page for this yet** — the secret is
  issued through the API. Step 2 gives you the exact command; you do not need to read any code.

### Step 1 — your ingest URL

Every organization posts to the **same** URL. There is no slug and no per-organization path:

```
https://<your-landfall-api-host>/triggers/opsgenie
```

On Landfall's own `dev` environment that is:

```
https://api-dev.landfalls.ai/triggers/opsgenie
```

If you are unsure of the API host for your environment, it is the same host the Landfall web app
makes its API calls to — ask whoever operates your Landfall deployment.

> **This differs from PagerDuty in a way worth pausing on.** The PagerDuty URL carries your
> organization slug and the signature authenticates the call. Here **the secret is the only thing
> that identifies your organization at all** — Landfall works out which organization a delivery
> belongs to by looking up the secret you present, and it deliberately never reads a tenant out of
> the request body. So the URL is completely non-secret and shared by everyone, and the secret in
> step 2 is the whole credential. Treat it accordingly.

### Step 2 — issue your organization's webhook secret

Run this against your Landfall API host, replacing `<your-org-slug>` and `<your-session-token>`:

```bash
curl -s -X POST \
  https://<your-landfall-api-host>/o/<your-org-slug>/triggers/opsgenie-secret \
  -H "Authorization: Bearer <your-session-token>"
```

Your **organization slug** is the `slug` in the address bar while you are signed in to Landfall —
for example, in `https://app.landfalls.ai/?integrations=1&slug=acme` the slug is `acme`.

Your **session token** is the token the web app is already using on your behalf. To read it: sign
in to Landfall, open your browser's developer tools, and in the Console run
`localStorage.getItem('landfall.accessToken')`. Copy the value without the surrounding quotes. It
is a short-lived credential for *you* — do not paste it anywhere but this one command, and do not
put it in Opsgenie.

The response is the secret, and this is the **only** time it is shown:

```json
{ "secret": "9f2c…64 hex characters…a71b" }
```

**Copy it now.** Landfall stores only a hash of it, so it cannot be read back — a lost secret is
re-issued, never recovered. Re-running the command issues a *new* secret and **immediately
invalidates the old one**, so do not re-run it to "check" the value.

Until a secret has been issued, Landfall **refuses every Opsgenie delivery for your
organization**. There is no separate on/off switch — issuing the secret is what turns the ingest
URL on for you.

### Step 3 — create the webhook integration in Opsgenie

1. In Opsgenie, go to **Settings → Integrations → Add integration** and choose **Webhook**.
2. Give it a name you will recognize later, e.g. `Landfall`.
3. **Webhook URL** — paste the ingest URL from step 1.
4. **Headers** — add one custom header. This is what authenticates the call, so it is the step to
   get exactly right:

   | Name | Value |
   |---|---|
   | `X-Landfall-Opsgenie-Secret` | the 64-character secret from step 2 |

5. **Alert actions** — enable the actions that should reach Landfall. Landfall acts on exactly
   three:
   - **Create** — opens a war room, or attaches to the one this alert already opened.
   - **Acknowledge** — records the acknowledgement on that room.
   - **Close** — records the closure on that room.

   You may leave others enabled if you prefer; Landfall accepts every other action (`AddNote`,
   `AddTag`, `AssignOwnership`, …) and does nothing with it, answering `202` so Opsgenie does not
   retry. Enabling only the three above keeps the traffic down.
6. Save the integration, and make sure it is **enabled** — Opsgenie creates integrations in a
   disabled state in some plans.

> **If your Opsgenie plan does not let you add custom headers to a webhook integration, this
> integration cannot be configured.** The header is the only credential the endpoint accepts;
> there is no query-parameter or body-field alternative, deliberately — a secret in a URL would be
> written in plaintext into access logs on both sides.

### Step 4 — send a test alert and confirm it arrived

The most direct check does not involve Opsgenie at all. From your terminal, using the secret from
step 2:

```bash
curl -i -X POST https://<your-landfall-api-host>/triggers/opsgenie \
  -H "X-Landfall-Opsgenie-Secret: <your-secret>" \
  -H "Content-Type: application/json" \
  -d '{"action":"Create","alert":{"alertId":"landfall-setup-test","message":"Landfall setup test","priority":"P3"}}'
```

You should get `202` with `{"outcome":"opened","incidentId":"…"}`, and a new war room appears in
your organization's incident list. Run the **same command a second time**: it should answer
`{"outcome":"attached"}` with the *same* `incidentId` — one alert, one room, which is the whole
point of the integration.

Then confirm the round trip through Opsgenie itself: create a test alert in Opsgenie on a team the
integration is scoped to, and acknowledge it. You should see one war room open on creation, and
the acknowledgement land on that same room rather than opening a second one.

Clean up the `landfall-setup-test` room afterwards the way you would any other incident.

### What lands in the war room

Landfall maps a handful of Opsgenie fields and keeps the entire original payload alongside them,
so nothing is lost even where the mapping is coarse:

| War room field | Comes from | If absent |
|---|---|---|
| Title | `alert.message` | `Opsgenie alert` |
| Severity | `alert.priority` — `P1` → SEV-1, `P2` → SEV-2, `P3`/`P4`/`P5` → SEV-3 | SEV-3 |
| Affected entity | the first entry in `alert.tags`, else `alert.source` | `unknown` |
| Signal | `alert.source` | `opsgenie-alert` |
| Time of the action | Opsgenie's own `updatedAt`/`createdAt` | the time Landfall received it |

`alert.alertId` is the one field Landfall genuinely requires: it is how a later Acknowledge or
Close finds the room the alert already opened. A delivery without it is accepted and dropped.

**Closing an Opsgenie alert does not resolve the Landfall incident.** A `Close` is recorded on the
timeline as a fact — Opsgenie considers its alert closed — and nothing more. Whether the war room
is resolved stays a human decision inside Landfall.

### What the responses mean

If you are reading Opsgenie's delivery log, this is how to read Landfall's answers:

| Status | Meaning | What to do |
|---|---|---|
| `202` `opened` | A new war room was opened for this alert. | Nothing. |
| `202` `attached` | This alert already has an open war room; the delivery changed nothing. | Nothing. |
| `202` `recorded` | An Acknowledge or Close was appended to this alert's war room. | Nothing. |
| `202` `ignored` | Accepted, nothing to act on: an action Landfall does not handle, an Acknowledge/Close for an alert that never opened a room, or a body with no `alert.alertId`. | Nothing, unless you expected a room — then check the action types in step 3 and that the payload carries an alert id. |
| `401` | Landfall could not match the secret. | The header is missing, misspelled, or holds a stale secret. Re-check step 3's header name and re-issue in step 2 if needed. |
| `400` | The body was not parseable JSON. | Check the URL is pointed at Landfall and not at something else. |
| `413` | The body was over 512 KB. | See the limits below. |
| `429` | Too many deliveries in one minute. | See the limits below. |
| `503` | A Landfall-side failure — the room was *not* opened, or the event *not* recorded. | Nothing; this is the one answer that asks Opsgenie to retry, and it will. If it persists, contact your Landfall operator. |

Note that almost every authenticated outcome is a `2xx`, **including ones where Landfall did
nothing**. That is deliberate: Opsgenie retries a non-2xx delivery with backoff and eventually
disables the integration outright, so answering `4xx` to an odd-but-authenticated payload would be
asking for the same payload again forever, and eventually losing the integration.

`401` is deliberately identical for every authentication failure — a missing header, a malformed
one and a well-formed secret belonging to no organization all look the same from outside, so the
endpoint cannot be used to discover which organizations exist or which have configured Opsgenie.
The specific reason is recorded in Landfall's audit log, so ask your Landfall operator if you need
to know which of the three it was.

### Limits worth knowing

- **Request size:** bodies over **512 KB** are refused. Real Opsgenie payloads are a few KB, even
  with description, details and extra properties attached.
- **Rate:** this endpoint accepts up to **60 requests per minute** from a given source address, on
  top of the global throttle and the per-IP limit at the edge. Opsgenie delivers from its own
  egress addresses, so in practice this budget is shared across every Landfall organization your
  Opsgenie region delivers to — it is well above a busy day's paging volume either way.
- **Redeliveries are safe.** A repeated `Create` attaches to the existing war room; it does not
  open a second one. A repeated `Acknowledge` or `Close` records the fact once.
- **Action names are matched exactly.** `Create`, `Acknowledge`, `Close` — as Opsgenie spells
  them. A lower-cased `create` is not recognized and takes the ignored path.

### Rotating the secret

There is one secret per organization, so rotation is a brief cutover rather than an overlap:
issue a new secret (step 2), then immediately update the header value on the Opsgenie integration
(step 3). Deliveries in the gap are refused with `401`, and Opsgenie retries them — but keep the
gap short. A newly-issued secret can take up to a minute to take effect.

If you have more than one Opsgenie integration pointed at Landfall, they all present the same
organization secret, so all of them need the new value.
