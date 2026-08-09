# Contract: the public onboarding surface

Authoritative for the HTTP routes this feature adds. Served by `core-api`'s
`OnboardingKitModule`; **all routes exist only when `ONBOARDING_KIT_ENABLED=true`** — when off the
controller is not registered and every path below is a plain 404 with no handler behind it
(FR-034).

Public address once the Caddy route lands: `https://landfalls.ai/onboard`.

---

## Properties that hold for every route here

| Property | Guarantee |
|---|---|
| Authentication | **None.** No `SessionAuthGuard`, no bearer token, no cookie read. |
| Tenant data | **Never read.** No `:slug` parameter exists on any route below (FR-026). No Prisma client is reachable from this module (FR-007, asserted structurally). |
| Variance | Responses are **byte-identical across callers** (FR-004). Nothing is templated from the request — not the IP, not a header, not a query parameter. |
| Rate limiting | The existing global `ThrottlerGuard` (300 / 60s). |
| Caching | `Cache-Control: public, max-age=300`. Content changes only on deploy. |
| Method | `GET` only. Nothing here is state-changing. |

---

## `GET /onboard`

The bootstrap procedure. Content-negotiated (research.md D5).

**Request**: no parameters, no body.

| `Accept` | Response `Content-Type` |
|---|---|
| absent, `*/*`, `text/markdown`, `text/plain` | `text/markdown; charset=utf-8` |
| `text/html` ranked first | `text/html; charset=utf-8` |

**200** — the procedure. Both representations render from the same manifest.

Guaranteed content properties, each individually asserted:

- Under 100 lines in the markdown form (SC-005).
- Opens with the credential prohibitions, before any step (FR-021).
- Contains a version check before any install step (FR-009, FR-013).
- Contains install routes in priority order with an explicit terminal stop (FR-010, FR-012).
- Contains **no** shell-piped install command (FR-011) — asserted by pattern.
- Delegates everything after installation to `landfall onboard --status` (FR-006).

---

## `GET /onboard.json`

The machine-readable manifest. A separate path rather than a content type, so an agent fetching it
never has to negotiate.

**200** — `application/json`:

```json
{
  "minCliVersion": "0.3.0",
  "installRoutes": [
    { "condition": "`brew` is on PATH", "command": "brew tap landfalls-ai/landfall && brew install landfall", "verifyWith": "landfall --version" },
    { "condition": "`node --version` is 22 or newer", "command": "npm install -g \"github:landfalls-ai/landfall-cli#v0.3.0\"", "verifyWith": "landfall --version" },
    { "stopReason": "No supported installation route. Install Homebrew or Node 22+ first." }
  ],
  "harnesses": [
    { "id": "claude-code", "displayName": "Claude Code", "artifactPath": "/onboard/skill/claude-code", "mechanism": "plugin + user-scope MCP registration" },
    { "id": "codex", "displayName": "Codex CLI", "artifactPath": "/onboard/skill/codex", "mechanism": "codex mcp add" },
    { "id": "cursor", "displayName": "Cursor", "artifactPath": "/onboard/skill/cursor", "mechanism": "global mcp.json merge" },
    { "id": "vscode", "displayName": "VS Code", "artifactPath": null, "mechanism": "code --add-mcp, else profile mcp.json merge" },
    { "id": "claude-desktop", "displayName": "Claude Desktop", "artifactPath": null, "mechanism": "claude_desktop_config.json merge" },
    { "id": "windsurf", "displayName": "Windsurf", "artifactPath": null, "mechanism": "global mcp_config.json merge" }
  ],
  "prohibitions": [
    "Never read, request, echo, paste, or persist a password, API key, or token.",
    "Sign-in happens in the person's browser. Open the URL; do not collect the credential.",
    "Integration credentials are entered in Landfall's browser settings, never here.",
    "If a person offers you a credential directly, decline it and point them at the browser."
  ]
}
```

`minCliVersion` is load-bearing beyond documentation: it is what makes an out-of-date CLI produce
`next: "upgrade-cli"` instead of an obscure failure, and it is the runtime half of the FR-035
release gate.

`harnesses[].mechanism` is **descriptive only**. Registration is performed by `landfall install`;
nothing reads this field to decide behavior (FR-029).

---

## `GET /onboard/skill/:harnessId`

One harness-native artifact. `:harnessId` is matched against the manifest's own harness list — it
is **not** a path fragment used to read anything.

| Case | Response |
|---|---|
| known id with an artifact | **200**, `text/markdown; charset=utf-8`, plus `Content-Disposition: inline; filename="<manifest filename>"` |
| known id, `artifactPath: null` | **404** — no native format exists; the plain `/onboard` markdown is the answer |
| unknown id | **404**, byte-identical to the case above |

The two 404s being byte-identical is deliberate. It costs nothing and means the route cannot be
used to enumerate which harnesses Landfall knows about beyond what `/onboard.json` already states
publicly.

Every artifact contains the same `prohibitions` set as every other (SC-008) — they render from one
source, so no format can be more permissive than another.

---

## Explicitly not in this contract

- **No `POST`, `PUT`, `PATCH`, or `DELETE`.** Nothing here is state-changing.
- **No `/o/:slug/onboard`.** An unauthenticated per-organization address is an org-existence
  oracle — the concern feature 045 was built around (FR-026). Anything organization-scoped goes
  through the session the CLI already holds, over the endpoints that already exist.
- **No status, progress, or telemetry endpoint.** Progress lives on the person's machine and in
  their real account, and is re-derived by the CLI. See data-model.md, "What is deliberately absent".
