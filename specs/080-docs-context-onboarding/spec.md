# Feature 080 — Docs: the context-fragmentation story + CLI onboarding guide

**Branch:** `080-docs-context-onboarding` · **Target:** `dev` · **Scope:** `apps/docs` + `apps/marketing` only (static content — no backend, no migrations, no new dependencies).

## Problem

`docs-dev.landfalls.ai` (apps/docs, feature 069's integration-guide shell) has an index that
jumps straight to "connect your tools" without ever saying **what problem Landfall solves**,
and there is no onboarding path at all: nothing on the docs site or the marketing site
mentions the public `landfalls-ai/landfall-cli` repo, the Homebrew tap, `landfall login`, or
`landfall install` — the exact entry-point gap feature 056's plan documents. The marketing
site likewise never links to the docs.

## What this ships

1. **Docs site tells the "why" first.** The index leads with the problem statement:
   incident context fragmentation. During an incident every responder brings their own
   favorite edge harness (Claude Code, Cursor, Codex, VS Code, Windsurf, Claude Desktop…)
   and shares what it found by pasting Markdown, text dumps, and screenshots into Slack /
   Teams / DMs — context sharing between humans *and their agents* is now the core
   coordination problem. Landfall's answer: one live, shared, event-sourced context every
   human and agent works from.
2. **A real onboarding guide** (`/getting-started`): install via Homebrew
   (`brew tap landfalls-ai/landfall && brew install landfall`), npm-from-tag alternative,
   `landfall login`, `landfall install`, join a war room — linking to the public GitHub
   repos (`landfalls-ai/landfall-cli`, `landfalls-ai/homebrew-landfall`). Documents only
   commands present in the released tag (v0.1.1): `login`, `install`, `uninstall`, `serve`.
3. **Professional docs-site structure**, aligned with the conventions of leading docs
   sites researched for this feature (Stripe, Tailscale, Docker): grouped left sidebar
   (Get started → Guides → Integrations → Reference), an "On this page" right-rail TOC on
   long pages, copy-button code blocks, prev/next footer navigation, and a GitHub link in
   the top bar. Implemented inside the existing no-router static shell — no new deps.
4. **A CLI reference page** (`/cli`) — compact command table pointing at the GitHub README
   as the source of truth.
5. **Marketing site aligned + linked**: nav and footer gain Docs/GitHub links; a new
   "context fragmentation" problem section speaks the same language as the docs index; a
   "bring your own agent" block shows the brew install snippet and links to the docs
   quickstart and the public repo. Docs links are plain anchors — the 038 analytics canon
   (3-way mirrored `events.ts`) is deliberately untouched.

## Non-goals

- No search index / search box (no static-search dependency; revisit when page count warrants).
- No `landfall onboard` / `GET /onboard` documentation — feature 056 ships that and it is
  not in any released CLI tag.
- No new analytics events or CTA ids.
- No Terraform/deploy changes — `static_site_docs` already serves the site on dev.

## Follow-up (same feature, second PR)

**`/claude-code` — "Using Claude Code" deep-dive** (branch
`080-docs-claude-code-elaboration`): what the Edge Bridge actually does inside a session —
the user-scope MCP registration + `landfall-edge-bridge` plugin/subagent that
`landfall install` sets up for Claude Code specifically, the two join paths (share link vs.
member session), the bidirectional live loop (instant `post_finding` fan-out; in-band
update blocks appended to the next tool result, durable cursor), the ten-tool table, the
data-only sub-investigation dashboard, and the never-list (propose-only, no network
listener, single-incident tokens, room content treated as data). `landfall hooks` remains
undocumented except as a "coming in the next release" callout — it is in the repo HEAD but
not in the released v0.1.1 tag. The CLI reference gains the day-to-day commands
(`serve --link`, `join`, `note`, `leave`, `logout`), all present in v0.1.1.

## Success criteria

- `pnpm nx build docs` and `pnpm nx build marketing` succeed; lint/typecheck green.
- Docs index answers "what problem does this solve" before any product mechanics.
- Every install command shown is copy-paste-runnable against the released v0.1.1 formula.
- Marketing page links to the docs site from nav and footer; language matches the docs
  index framing (fragmentation → one shared live context).
