# Quickstart: verify the connector, then submit it

Two audiences, same as `specs/042-manager-incident-companion/quickstart.md`'s split:
**§1–§3** is anyone completing User Story 1 (no special access needed beyond org
membership). **§4** is the operator's submission runbook.

Nothing here requires a code change or a deploy. `MCP_GATEWAY_ENABLED` is already `true`
on `dev`; the connector has been reachable since 2026-08-10.

---

## 1. Prove it locally first (optional, but free)

```bash
pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx run persistence:db:migrate

MCP_GATEWAY_ENABLED=true \
MCP_TOKEN_SECRET="$(openssl rand -base64 48)" \
PUBLIC_BASE_URL=http://localhost:3001 \
  pnpm nx serve core-api

npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP
# URL:       http://localhost:3001/o/<your-org-slug>/mcp
```

Inspector performs discovery, dynamic client registration, and the full PKCE authorize
flow, and shows the raw protocol. Sign in with your normal password, approve, then call
`tools/call get_manager_brief {"incident": "<org> <number>"}`. This exercises the exact
same code path a phone will, against your own machine, with nothing to deploy. Loopback
redirect URIs are allowed by design specifically for this and for desktop clients.

## 2. The real-client matrix — fill this in, don't predict it

Against **live `dev`** (`https://api-dev.landfalls.ai` or `https://api.landfalls.ai` —
same box today, see `research.md` §6). Record what actually happened, including anything
a client needed that wasn't anticipated — that's the entire point of this step existing.

| Client | Connected | Signed in with | `tools/list` | Manager brief (text) | Manager brief (voice) | Notes / surprises |
|---|---|---|---|---|---|---|
| Claude — desktop browser | ☐ | | ☐ | ☐ | n/a | |
| Claude — iOS (synced from above) | ☐ | | ☐ | ☐ | ☐ | Known open question: does the account-level sync from desktop actually reach the phone cleanly? |
| ChatGPT — desktop or mobile | ☐ | | ☐ | ☐ | ☐ | If `tools/list` looks wrong, try `MCP_CHATGPT_COMPAT=true` (SSM param on dev) and re-test before concluding it's broken. |

Steps, same three for every client:

1. Add a custom connector, paste `https://api.landfalls.ai/o/<slug>/mcp` (or the org-
   agnostic `https://api.landfalls.ai/mcp`, which asks which organization once signed
   in — feature 086). **Claude iOS has no add-by-URL flow** — add it on claude.ai in a
   desktop browser first; it should sync to the iOS app's connector list automatically
   (account-level, not per-device) — confirm this, don't assume it.
2. Sign in with your normal Landfall password. Approve at the consent screen — check the
   organization shown is the right one, and leave "let this app record that you've seen
   an incident" unticked unless you specifically want that.
3. Ask a question — typed first, then (where the client supports it) the identical
   question spoken in voice mode:

   ```
   What incidents are ongoing?
   What's going on with <org> <number>?
   What do you need from me on <org> <number>?
   Give me something I can send to the exec team.
   ```

   Compare the spoken answer to the typed one. If they don't match or voice mode never
   invokes the tool at all, that's a fact about that client at this moment — record it,
   don't guess whether it will change.

## 3. The refusal battery (optional but cheap — reuses feature 042's own battery)

```bash
BASE=https://api.landfalls.ai; SLUG=<org>
curl -si $BASE/o/$SLUG/mcp | head -3                       # expect 401 + WWW-Authenticate
curl -si $BASE/o/definitely-not-an-org/mcp | head -3        # must be byte-identical in shape
```

Full battery (8 cases) is in `specs/042-manager-incident-companion/quickstart.md` §7 —
not repeated here since nothing about it changes for this feature.

---

## 4. Submission runbook (operator)

Do this **after** §2 is filled in and after the production-URL decision (`plan.md`'s
Order of Operations, step 2) is made — the portal's "Test & launch" step requires every
tool to have been personally run against the URL actually submitted.

1. Go to `claude.ai/admin-settings/directory/submissions/new` (Team/Enterprise org
   required).
2. **Connection** — the final URL from `plan.md` step 2. Confirm it's Streamable HTTP
   and the same address for every user (already true, feature 086).
3. **Tools** — auto-synced from the live server; should show clean (annotations shipped
   in PR #1312).
4. **Listing** — paste the draft from `plan.md` step 4, adjusted as the operator sees
   fit. Slug is permanent once published — double-check before confirming.
5. **Use cases** — read-only, plus the one non-destructive acknowledgement; a Landfall
   account + org membership is the only prerequisite.
6. **Company** — name, website, primary contact.
7. **Authentication** — OAuth with DCR (already true, feature 042).
8. **Data handling** — confirm the API is Landfall's own, not proxied; no health data, no
   sponsored content.
9. **Test & launch** — the guided-demo-seeded test org (FR-008) plus reviewer
   instructions, and the "every tool personally run" checkbox — true only if §2 above is
   actually filled in against the submitted URL, not against `dev` if the URL changed.
10. **Compliance** — the 7 acknowledgments; see `specs/086-global-connector-entry/
    directory-submission.md` for the working notes, re-verify against Anthropic's current
    Directory Terms/Policy pages before checking any of them.
11. **Review**, then submit.

Record the outcome (SC-003) in this file's own changelog-equivalent — `plan.md`'s
Changelog section — when it arrives.

### Then, separately: ChatGPT

Independent submission, independent timeline, via OpenAI's developer portal (see
`https://help.openai.com/en/articles/12515353-build-with-the-apps-sdk`). Reuses the same
server. If §2's ChatGPT row showed `MCP_CHATGPT_COMPAT` was needed, flip it (SSM param,
`deploy/aws/envs/dev/main.tf:293`) and re-verify the tool list before submitting — it's a
naming alias only, no new capability, safe to toggle either direction.
