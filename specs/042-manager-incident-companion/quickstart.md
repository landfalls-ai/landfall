# Quickstart: connect your assistant, and the live verification runbook

Two audiences. **§1–§3** are for a manager connecting their app. **§4–§8** are the operator runbook that makes US5 real — the part feature 030 never had, and the reason it shipped nothing.

---

## 1. What you need

- A Landfall account in your organization (email and password is fine — **no enterprise identity provider is required**).
- One of: Claude mobile, Claude desktop, ChatGPT mobile.
- Your organization's connector URL: `https://api-dev.landfalls.ai/o/{your-org-slug}/mcp`

Find it in Landfall under **Settings → Connected assistants**, which shows the URL and a copy button.

## 2. Connect (all three clients, same three steps)

1. In your assistant app, add a custom connector and paste the URL. **Exception, found
   2026-08-10**: Claude's iOS app has no add-by-URL flow — add the connector on
   **claude.ai in a desktop browser** (or Claude Desktop) first; it syncs to iOS from
   there (connectors are account-level, not per-device).
2. The app sends you to Landfall to sign in — **the same sign-in you use for the web app**.
3. Landfall asks you to approve. Check the screen carefully:
   - the app name is shown as **unverified** ("an app calling itself …") because the app chooses its own name — make sure it is the app you are actually adding;
   - the organization is the right one;
   - **"Let this app record that you've seen an incident"** is unchecked by default. Tick it only if you want to be able to acknowledge incidents from your phone.
4. Approve. Done — no download, no command line, nothing on your laptop.

## 3. Ask it things

```
What incidents are ongoing?
What's going on with Acme 42?                     ← the manager brief
What do you need from me on Acme 42?              ← what's waiting on a decision
Who's working on Acme 42?
Give me something I can send to the exec team.    ← the stakeholder paragraph
```

If you only have one ongoing incident you can skip the name. If a name is ambiguous you get a list to choose from — **it will never guess**, because a confident brief about the wrong outage is the worst thing this can do.

### Reading the answer

- **Established** — the platform can stand behind it.
- **Working theories** — someone's current best guess, not confirmed. **Do not repeat these as fact.** Each says what would make it established.
- **What we don't know yet** — read this one. Absence of a cause is stated, not implied.
- **Stakeholder update** — the only part written to be forwarded as-is.

If your organization has not enabled corroboration (the default), the brief says so, and everything about *cause* will be a working theory. That is the design: less certainty, stated plainly.

### Disconnecting

**Settings → Connected assistants → Disconnect.** Takes effect within seconds. You do not need the app to do it.

---

## 4. Enable it on live dev (operator)

> The endpoint does not exist until this is done. `MCP_GATEWAY_ENABLED` defaults to `false` and the module mounts no controller when it is false. This is the step feature 030 never took, in any environment, which is why it shipped nothing.

### 4.1 Preconditions

```bash
# PUBLIC_BASE_URL must be the API's real public URL — every metadata document
# and resource URL is built from it.
aws ssm get-parameter --name /landfall/dev/PUBLIC_BASE_URL --query Parameter.Value --output text
# expect: https://api-dev.landfalls.ai
```

Migration **`0021_mcp_oauth`** must be applied. (The plan and data-model say `0018`; `0018`–`0020` were taken by features 043 and 037 between planning and implementation, and `main`'s head is `0020_org_sso_policy`. Prisma applies migrations in lexical order, so renumbering was the only correct resolution.)

```bash
# From the deploy host, against the dev database:
pnpm --filter @landfall/persistence exec prisma migrate deploy
# expect: `0021_mcp_oauth` applied, `All migrations have been successfully applied.`
```

### 4.2 Parameters

```bash
# A DISTINCT secret. Startup FAILS if it is absent or equal to AUTH_SESSION_SECRET —
# that check is the enforcement of the credential-family separation, not a nicety.
aws ssm put-parameter --name /landfall/dev/MCP_TOKEN_SECRET --type SecureString \
  --value "$(openssl rand -base64 48)"

aws ssm put-parameter --name /landfall/dev/MCP_GATEWAY_ENABLED  --type String --value true
aws ssm put-parameter --name /landfall/dev/MCP_DCR_ENABLED      --type String --value true
aws ssm put-parameter --name /landfall/dev/MCP_DCR_MAX_CLIENTS  --type String --value 500
aws ssm put-parameter --name /landfall/dev/MCP_GATEWAY_RATE_LIMIT --type String --value 60
aws ssm put-parameter --name /landfall/dev/MCP_CHATGPT_COMPAT   --type String --value false   # until §6 says otherwise
```

`MCP_TOKEN_SECRET` is also wired as a Terraform variable (`deploy/aws/envs/dev/variables.tf`), so it can be supplied through the normal `terraform apply` path instead of a manual `put-parameter`. Either way it MUST differ from `auth_session_secret`.

Then `terraform apply` in `deploy/aws/envs/dev` — this adds the Caddy `mcp_connector` rate-limit zone (20 req/10 s per IP, tighter than the 60/10 s API zone) and the `MCP_*` environment — and redeploy core-api.

Finally flip the switch: set `MCP_GATEWAY_ENABLED = "true"` in `deploy/aws/envs/dev/main.tf` (it ships `"false"`), apply, redeploy.

### 4.3 Confirm it is actually there

```bash
curl -s https://api-dev.landfalls.ai/.well-known/oauth-authorization-server | jq .
# issuer MUST be https://api-dev.landfalls.ai — NOT a Keycloak realm URL.
# A Keycloak URL here means the old code path is live and dev cannot sign in.

curl -si https://api-dev.landfalls.ai/o/{slug}/mcp | head -5
# expect 401 + WWW-Authenticate: Bearer resource_metadata="…"
# 404 means the gateway is still disabled.
```

## 5. Verify with a real MCP client (the fast loop, before real phones)

### 5.0 What is already proven, and by what

Before touching live, the whole handshake is exercised **against a real listening
server by the real `@modelcontextprotocol/sdk` client** — the same library Claude
and the Inspector are built on — in
`apps/core-api/test/integration/mcp-connector.integration-spec.ts`:

```
pnpm exec jest --config apps/core-api/jest.integration.config.ts \
  --rootDir apps/core-api apps/core-api/test/integration/mcp-connector.integration-spec.ts

Tests:       25 passed, 25 total
```

That covers discovery → dynamic client registration → authorize → consent →
PKCE token exchange → `initialize` → `tools/list` → `tools/call`, the refusal
battery, revocation, incident scoping, and the scoped write. **It found two
defects that nothing short of a real client could have found** — see §11.

It does **not** replace §6: it cannot tell you what Claude iOS's connector UI
requires, and that is exactly the class of thing feature 030 assumed and got
wrong.

### 5.1 The MCP Inspector

```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP
# URL:       https://api-dev.landfalls.ai/o/{slug}/mcp
```

Inspector performs discovery, dynamic client registration, and the full authorization-code + PKCE flow, and shows the raw protocol. Expect: a browser opens to the Landfall consent screen → sign in with **email and password** → approve → `tools/list` returns exactly the six reads (plus `acknowledge_incident` only if you ticked the box).

Then `tools/call get_manager_brief { "incident": "Acme 42" }`.

## 6. The real-client matrix (SC-002) — record what actually happened

Each client, against **live**. **Record observed behaviour, including anything a client needed that we did not anticipate.** This table is a deliverable; fill it in during verification rather than predicting it now.

| Client | Connected | Signed in with | `tools/list` | Manager brief | Notes / surprises |
|---|---|---|---|---|---|
| Claude mobile | ☐ | | ☐ | ☐ | **2026-08-10 finding**: the iOS app has NO "add custom connector by URL" flow — its connector settings show only a synced list. §2 step 1 as written ("in your assistant app, add a custom connector") is FALSE for this client. The connector must be added on **claude.ai in a desktop browser** (Settings → Connectors → Add custom connector), which then syncs to the iOS app's connector list (account-level, not per-device) — still unverified whether it then appears/toggles correctly on iOS; the actual `tools/list`/brief exchange on the phone is still unrun. |
| Claude desktop | ☐ | | ☐ | ☐ | |
| ChatGPT mobile | ☐ | | ☐ | ☐ | needed `search`/`fetch`? → if yes, enable `MCP_CHATGPT_COMPAT` and re-test |

> Claude **desktop** deliberately uses this same remote connector, not the local `landfall` CLI bridge. A manager on a desktop is the same person as a manager on a phone and should not install a command-line tool. The stdio bridge (feature 012) is unchanged and remains the engineer's write-capable path.

## 7. The refusal battery (SC-016) — 8 of 8, against **live**

```bash
BASE=https://api-dev.landfalls.ai; SLUG=<org>

# 1  no credential
curl -si $BASE/o/$SLUG/mcp | head -3                       # 401 + WWW-Authenticate

# 2  expired connector token
curl -si -H "Authorization: Bearer $EXPIRED" $BASE/o/$SLUG/mcp | head -3

# 3  token for org A used at org B
curl -si -H "Authorization: Bearer $TOKEN_ORG_A" $BASE/o/$OTHER/mcp | head -3
#    MUST be byte-identical to the response for a non-existent org:
curl -si $BASE/o/definitely-not-an-org/mcp | head -3

# 4  a Landfall SESSION token presented to the connector  → 401 (proves SC-010)
curl -si -H "Authorization: Bearer $SESSION_JWT" $BASE/o/$SLUG/mcp | head -3

# 5  unknown capability          → tool error, reader never touched
# 6  a write name from the local bridge (post_finding / propose_action / approve)
#                                → tool error, and NO state change
# 7  malformed registrations     → 400 invalid_client_metadata for each
curl -s -X POST $BASE/mcp/register -H 'content-type: application/json' \
  -d '{"redirect_uris":["http://evil.example.com/cb"]}'         # non-loopback http → 400
curl -s -X POST $BASE/mcp/register -H 'content-type: application/json' \
  -d '{"redirect_uris":["javascript:alert(1)"]}'                # dangerous scheme  → 400
curl -s -X POST $BASE/mcp/register -H 'content-type: application/json' \
  -d '{"redirect_uris":["https://x/cb"],"token_endpoint_auth_method":"client_secret_post"}'  # 400
curl -s -X POST $BASE/mcp/register -H 'content-type: application/json' \
  -d '{"redirect_uris":["https://x/cb"],"grant_types":["implicit"]}'        # 400
# …and the POSITIVE half of the same check — loopback MUST be accepted, or no
# desktop client and no conformance tool can ever connect:
curl -s -X POST $BASE/mcp/register -H 'content-type: application/json' \
  -d '{"redirect_uris":["http://127.0.0.1:6274/oauth/callback"]}'           # 201

# 8  burst — throttled at BOTH the Caddy per-IP zone and the per-identity throttle
```

Then the log scan (SC-014):

```bash
aws logs filter-log-events --log-group-name /landfall/dev/core-api \
  --filter-pattern '"Bearer "' --max-items 20      # expect: nothing
```

## 8. Turning it off (SC-017)

```bash
aws ssm put-parameter --name /landfall/dev/MCP_GATEWAY_ENABLED --type String --value false --overwrite
# redeploy core-api
curl -si https://api-dev.landfalls.ai/o/{slug}/mcp | head -3     # expect 404 — the surface is gone
```

One action removes the endpoint, the discovery documents, and registration. This is the documented emergency stop, and it is verified by observing the endpoint before and after — not inferred from the parameter value.

---

## 9. Local development

```bash
pnpm dev:up && pnpm nx run persistence:db:generate && pnpm nx run persistence:db:migrate
MCP_GATEWAY_ENABLED=true \
MCP_TOKEN_SECRET="$(openssl rand -base64 48)" \
PUBLIC_BASE_URL=http://localhost:3001 \
  pnpm nx serve core-api
npx @modelcontextprotocol/inspector    # → http://localhost:3001/o/{slug}/mcp
```

Two things are worth knowing:

- **Loopback redirect URIs are allowed** (`http://127.0.0.1:*`, `http://[::1]:*`, `http://localhost:*`) — this is what Inspector and desktop assistant applications use, and refusing it would make the feature unusable from a desktop and unverifiable anywhere (research D4). Every **other** unencrypted target is refused, as are `javascript:`/`data:`/`file:` schemes. Do not "tidy up" this rule into a blanket http refusal — feature 030 had exactly that rule, and it is one of the reasons nothing ever connected.
- **RLS is inert against a superuser database connection**, which is what dev uses. The explicit tenant filter in every query is therefore the *operative* isolation locally and on dev, not a redundancy. Do not remove one because "RLS covers it" — on the only environment we can verify against, it does not.


---

## 10. Status of this runbook

**§1–§3, §5.0, §9 and §11 are done and verified locally.** §4, §5.1, §6, §7 and
§8 require an operator with AWS credentials and a phone; they are written to be
run as-is, and the tasks they correspond to (T059–T067) are deliberately left
unchecked in `tasks.md` rather than marked done on the strength of code that
compiles. That distinction is the entire lesson of feature 030.

### What a human must do, in order

1. `terraform apply` in `deploy/aws/envs/dev` with `mcp_token_secret` set to a
   fresh `openssl rand -hex 32` that is **not** `auth_session_secret`. This adds
   the Caddy zone and the `MCP_*` environment while the gateway is still off.
2. Apply migration `0021_mcp_oauth` to the dev database (§4.1).
3. Confirm `PUBLIC_BASE_URL` is `https://api-dev.landfalls.ai` (§4.1). Every
   metadata document and every credential's `resource` claim is built from it;
   if it is wrong, clients will discover endpoints that do not answer. This is
   not hypothetical — it is one of the two defects §11 records.
4. Set `MCP_GATEWAY_ENABLED = "true"`, apply, redeploy core-api.
5. Confirm by **observation**, not by configuration (§4.3): the metadata
   document's `issuer` must be `https://api-dev.landfalls.ai`, and
   `/o/{slug}/mcp` must return 401 rather than 404.
6. Run the MCP Inspector against live (§5.1) and record the transcript.
7. Run the three-client matrix (§6) and fill it in with what each client
   *actually did*, including anything unanticipated. If ChatGPT needs the
   `search`/`fetch` names, set `MCP_CHATGPT_COMPAT=true` and re-test — aliases
   only, no new capability.
8. Run the refusal battery against live (§7) and record 8 of 8.
9. Scan the live logs for credential material (§7).
10. Verify the kill switch by observation (§8), then re-enable.

---

## 11. Two defects the SDK-client harness found, and why they matter

Recorded because both are invisible to every cheaper form of verification, and
both are the same *shape* as the defect that made feature 030 undeliverable.

**1. The Express mount-path bug.** Each SDK auth handler is itself an
`express.Router` that registers its logic on `'/'`. Express normally strips a
router's mount path before dispatching into it; invoking the handler directly
from a Nest route skips that step, so the inner router saw `/mcp/authorize`,
matched nothing, called `next()`, and **the request hung until the client gave
up**. The route existed, typechecked, and returned 200 to nothing. Only a client
that waits for an answer notices. Fixed in `runHandler`.

**2. `PUBLIC_BASE_URL` overwritten by the integration bootstrap**, so the server
advertised OAuth metadata pointing at a port nothing was listening on. Every
in-memory (supertest) spec passes regardless, because none of them ever follows
an advertised URL — they address the server directly. Fixed by making the
bootstrap's assignment `??=`.

The general lesson: **a self-referential surface cannot be verified by a client
that does not follow its own references.** Discovery metadata, redirect URIs and
resource URLs are all promises about where things are; a test that bypasses them
tests everything except the promise.
