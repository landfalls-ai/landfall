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

> **Status: partially written.** The PagerDuty section below is real and can be followed
> ([#433](https://github.com/landfalls-ai/landfall/issues/433)). **The Opsgenie section is still a
> stub — do not follow it yet**; it is written by
> [#434](https://github.com/landfalls-ai/landfall/issues/434).
> [#435](https://github.com/landfalls-ai/landfall/issues/435) then walks the finished document end
> to end against a running environment; until it has, treat the PagerDuty section as accurate to
> the shipped code but not yet confirmed against a live round trip. Delete this note once both
> sections are real and #435 has passed.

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
example, in `https://dev.landfalls.ai/?integrations=1&slug=acme` the slug is `acme`.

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
- **Rate:** the endpoint accepts up to **120 requests per minute** per organization. Well above a
  busy day's paging volume.
- **Redeliveries are safe.** PagerDuty retries when it does not get a timely answer. A redelivered
  event attaches to the existing war room; it does not open a second one.

## Opsgenie

<!-- Filled in by #434 (spec 054, T018): ingest URL + secret location, Opsgenie action-webhook
     configuration steps, and the 2027-04-05 end-of-life note. -->
