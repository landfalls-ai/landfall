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

> **Status: scaffold.** The two sections below are stubs — this file was created by
> [#417](https://github.com/landfalls-ai/landfall/issues/417) so that the sections have somewhere
> to land. The PagerDuty section is written by
> [#433](https://github.com/landfalls-ai/landfall/issues/433) and the Opsgenie section by
> [#434](https://github.com/landfalls-ai/landfall/issues/434), each once its provider's ingest
> route has settled; [#435](https://github.com/landfalls-ai/landfall/issues/435) then walks the
> finished document end to end against a running environment. **Until those land, do not follow
> this document — it will not get you to a working integration.** Delete this note when the
> sections are real.

## PagerDuty

<!-- Filled in by #433 (spec 054, T017): ingest URL + secret location, PagerDuty Webhooks v3
     subscription steps, and how to use PagerDuty's own test-event feature to verify. -->

## Opsgenie

<!-- Filled in by #434 (spec 054, T018): ingest URL + secret location, Opsgenie action-webhook
     configuration steps, and the 2027-04-05 end-of-life note. -->
