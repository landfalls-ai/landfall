# Next spec (seed for /speckit-specify) — 018 real-integrations

Promote `specs/018-real-integrations/BRIEF.md` into a full spec. Connect REAL third-party integrations
(PagerDuty, Opsgenie, Slack, Teams, Telegram, Datadog, Coralogix, Google Cloud, Azure + extensible),
each with: (1) a mandatory per-provider **API research note** before implementing it (auth model,
endpoints, the verify/health-check endpoint, rate limits — from current official docs); (2) an
**Integrations page** with a **config wizard per provider** (schema-driven, secrets via the vault path);
(3) a post-configure **health check against the real API** with UI **approve (connected ✓) / deny**.

Decompose: 018a framework (adapter registry + Integration port + config-schema-driven wizard rendering +
health-check engine + the Integrations page shell), then provider adapters in waves. Guardrail: the
autopilot builds the framework/adapters/UI/health-checks; its gate uses provider CONTRACT TESTS +
recorded fixtures/mocks — it NEVER enters real credentials, performs OAuth, or calls real external APIs.
Real creds are entered by a USER in the wizard at runtime; the health check runs then. Reuse feature-002
read plugins / 009 comms / 011 paging / 007 AWS behind one registry + UI. specs/018/{spec,tasks}.md
(promote the BRIEF) before implementation.

Start 018a with the pure, gate-testable core: the Integration adapter port + a provider registry + a
config-schema type + a health-result type, with unit tests — then the Integrations page + wizards.
