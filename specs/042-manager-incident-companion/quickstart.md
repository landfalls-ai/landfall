# Quickstart: connect your assistant, and the live verification runbook

Two audiences. **§1–§3** are for a manager connecting their app. **§4–§8** are the operator runbook that makes US5 real — the part feature 030 never had, and the reason it shipped nothing.

---

## 1. What you need

- A Landfall account in your organization (email and password is fine — **no enterprise identity provider is required**).
- One of: Claude mobile, Claude desktop, ChatGPT mobile.
- Your organization's connector URL: `https://api-dev.landfalls.ai/o/{your-org-slug}/mcp`

Find it in Landfall under **Settings → Connected assistants**, which shows the URL and a copy button.

## 2. Connect (all three clients, same three steps)

1. In your assistant app, add a custom connector and paste the URL.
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

Migration `0018_mcp_oauth` must be applied.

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

Then `terraform apply` in `deploy/aws/envs/dev` for the Caddy rate-limit block, and redeploy core-api.

### 4.3 Confirm it is actually there

```bash
curl -s https://api-dev.landfalls.ai/.well-known/oauth-authorization-server | jq .
# issuer MUST be https://api-dev.landfalls.ai — NOT a Keycloak realm URL.
# A Keycloak URL here means the old code path is live and dev cannot sign in.

curl -si https://api-dev.landfalls.ai/o/{slug}/mcp | head -5
# expect 401 + WWW-Authenticate: Bearer resource_metadata="…"
# 404 means the gateway is still disabled.
```

## 5. Verify with the MCP Inspector (the fast loop, before real clients)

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
| Claude mobile | ☐ | | ☐ | ☐ | |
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
