# Phase 0 Research: One coherent Landfall address for the shipped CLI

**Feature**: 092-cli-instance-address
**Date**: 2026-08-10

Every finding below was verified by reading the shipped source, the live infrastructure
code, or by querying DNS. Nothing here is inferred from documentation alone.

---

## R1: What exactly is broken, and where

**Verified by reading `landfall-cli` at tag `v0.2.0`** (the exact revision the Homebrew
formula pins, confirmed by reading `Formula/landfall.rb`: it installs
`archive/refs/tags/v0.2.0.tar.gz`).

| Address | Source location | Shipped default | Reachable? |
|---|---|---|---|
| Web (sign-in handoff) | `src/auth.mjs:40` | `http://localhost:5173` | Only on a monorepo dev machine |
| API (join, resolveConfig) | `bin/landfall.mjs:80`, `:117` | `http://localhost:3001` | Only on a monorepo dev machine |
| API (hooks) | `src/hooks/declare.mjs:16` | `http://localhost:3001` | Only on a monorepo dev machine |
| API (`connect aws`) | `src/connect/commands.mjs:30` | `https://api.landfalls.ai` | **No: does not resolve** |
| Docs (failure messages) | `src/connect/aws.mjs`, `src/connect/commands.mjs` | `https://docs.landfalls.ai` | **No: does not resolve** |

**DNS verified 2026-08-10** (`dig +short`): `api.landfalls.ai`, `docs.landfalls.ai` and
`app.landfalls.ai` return nothing. The resolving hosts are `landfalls.ai` (marketing),
`dev.landfalls.ai` (web), `api-dev.landfalls.ai` (API), `docs-dev.landfalls.ai` (docs).

**Consequence worth stating plainly**: `landfall connect aws`, the newest command, has
never been able to work for anyone. It targets a host that has never existed. This
feature repairs it as a side effect rather than as separate work.

**Decision**: treat this as one defect with one cause, not five defects. The cause is the
absence of any single notion of "which instance", which let each feature invent its own
default.

---

## R2: The instance model: one address, or several?

The three endpoints do not live under one origin in Landfall's own hosted shape (web,
API and docs are three separate hosts), and `app` → `api` is not a mechanical string
transform. A single base URL with derived subdomains would therefore be a guess that
happens to work for us and breaks for a self-hoster.

**Decision**: a **named instance record** holding all three addresses, with a built-in
default, plus per-endpoint overrides retained at highest precedence.

**Precedence, highest wins:**

1. An explicit per-endpoint environment variable (`LANDFALL_WEB_URL`, `LANDFALL_BASE_URL`)
2. A nominated instance (persisted, or `--url` / `LANDFALL_URL` for one invocation)
3. The built-in hosted default

**Rationale**: level 1 is exactly what monorepo developers use today, so local development
keeps working byte-for-byte with no change to anyone's habits or scripts. Level 3 changes
from "a developer's laptop" to "the hosted service", which is the fix. Level 2 is new and
is what serves self-hosting.

**Docs address**: derived from the instance record, but a nominated custom instance falls
back to the public hosted docs. Documentation is not per-deployment; a self-hoster reads
the same guides. This avoids requiring every self-hoster to host a docs site just to make
error messages resolve.

**Alternatives rejected**:
- *Single base URL with derived subdomains*: assumes our own DNS layout is universal.
- *A discovery document served by the instance*: correct long-term and how mature tools do
  this, but it requires new server work and a new public endpoint for a fix whose whole
  point is unblocking onboarding today. Recorded as a future option, not built now.

---

## R3: Where the nomination and the session live

**Verified**: `src/auth.mjs` already writes `~/.config/landfall/credentials.json` at mode
`0600`, honouring `XDG_CONFIG_HOME`, with a stable JSON shape that already carries an
`iss` field. The directory convention and the permission discipline exist and are correct.

**Decision**: two files, one directory, deliberately separate.

- `config.json` holds the nominated instance. Not a secret. Survives sign-out.
- `credentials.json` gains a field recording **which instance the session was minted
  against**. Secret, stays `0600`.

**Rationale**: signing out must not silently discard a self-hoster's instance choice, so
the nomination cannot live in the credential file. Recording the instance inside the
credential is what makes FR-014 answerable: a stored session whose instance no longer
matches the resolved one is detectable, so the CLI can say "this session was for X, you
are now pointed at Y, sign in again" instead of failing opaquely.

**Alternatives rejected**: one combined file (sign-out wipes the nomination); an OS
keychain (new dependency, and the nomination is not a secret).

---

## R4: Failure behaviour, and the trap in it

Today the sign-in command prints an address, opens a browser, and waits. When the address
is unreachable the CLI reports nothing at all, because from its own point of view it
succeeded. The user is left reading a browser error page.

**Decision**: a reachability preflight before the browser is opened, with failure
classified rather than uniform.

- **DNS failure or connection refused**: unambiguous. Fail immediately, name the address
  and the correction, do not open the browser, exit non-zero.
- **Timeout**: ambiguous (slow network, proxy, captive portal). Warn, and continue to the
  browser handoff rather than blocking a user whose network is merely slow.
- **Reached but not a Landfall deployment**: fail, and say the address answered but did
  not look like Landfall, which is a different correction than "unreachable".
- **A local address with nothing listening**: name it as the local-development default and
  point at the nomination mechanism, because this is the exact case the operator hit.

**Rationale**: a uniform "could not connect" would trade one unhelpful message for
another. The classification is what makes the message actionable, which is the
requirement (FR-007).

**Trap identified**: an over-eager preflight becomes its own outage. A strict check that
fails on timeout would block sign-in for anyone on a slow link, turning a network hiccup
into "the product is broken". Hence timeouts warn rather than block.

---

## R5: DNS and certificate mechanics for the three new names

**Verified by reading the Terraform.** The work is smaller than expected because the
module already supports it.

**`app.landfalls.ai` and `docs.landfalls.ai`** (CloudFront-backed static sites):
`modules/static_site` already accepts `additional_aliases`, and already threads it through
all three places that matter, verified in `modules/static_site/main.tf`:
- ACM certificate `subject_alternative_names` (line 55)
- CloudFront `aliases` via `local.all_aliases` (lines 12, 95)
- One Route53 ALIAS record **per alias** (lines 210 onward, whose own comment records that
  an earlier version created a record only for the primary name and silently failed to
  resolve the others)

This is the same mechanism already carrying `www.landfalls.ai` on the marketing site, so
it is proven in this account, not theoretical. The change is one `additional_aliases`
entry per site.

**`api.landfalls.ai`** (EC2 + Caddy, not CloudFront): needs two things.
- A Route53 **A** record to the instance's Elastic IP, reusing `modules/dns/record`, which
  exists precisely for this and is already used for `api-dev` and the sandbox host.
- Caddy must serve the new name. `templates/Caddyfile.tftpl` has a single `${api_domain} {`
  site block, so this needs the template to accept more than one name.

**Ordering constraint, and why it is load-bearing**: Caddy obtains certificates
automatically over ACME HTTP-01, which validates by the CA reaching the instance **at** the
hostname, so the name must already resolve to that box. DNS must therefore exist *before*
Caddy is asked to serve the name, and the CLI release must come after both. This is the
ordering FR-015 encodes.

**Corrected during implementation**: this environment does **not** use Let's Encrypt, as
this section originally assumed. `Caddyfile.tftpl`'s global block pins
`acme_ca https://acme.zerossl.com/v2/DV90`, and its in-file comment records why: repeated
instance replacements, before the persistent cert-cache volume existed, tripped Let's
Encrypt's production rate limit and left Caddy serving an untrusted *staging* certificate
until the cooldown expired. ZeroSSL is a separate CA with its own rate-limit bucket.

The ordering constraint is unchanged, because HTTP-01 validation works the same way at any
CA. The consequence of getting it wrong is milder than first written: a failed issuance
consumes ZeroSSL's budget rather than Let's Encrypt's, and this environment has already
been burned once by exactly that class of mistake, which is why the DNS-before-Caddy step
is a hard task dependency (T009 gates T010) rather than a note.

**Verified, not assumed**: the template was rendered with both hostnames through
`templatefile()` in a throwaway harness. The site block comes out as
`api-dev.landfalls.ai, api.landfalls.ai {`, which is Caddy's documented multi-name site
address form, and the rest of the file is unchanged.

**Found during the live apply, and not anticipated by this research**: updating the
Caddyfile is not enough to change what Caddy serves. The SSM parameter updated and the
compose redeploy wrote the new file to the instance (confirmed on the box:
`api-dev.landfalls.ai, api.landfalls.ai {`), but Caddy itself reported `Up 3 days` and kept
serving the previous configuration from memory, so `api.landfalls.ai` answered with a TLS
`internal error` for ten minutes while the certificate was never requested.

Two causes compounding:

1. `docker compose up -d` does not recreate a service whose own definition is unchanged.
   The Caddyfile changing on disk is invisible to compose.
2. The usual escape hatch, `caddy reload`, is unavailable here: the Caddyfile's global
   block sets `admin off`, which is the correct posture for a public box but removes the
   API that a reload goes through.

The fix is `docker compose up -d --force-recreate caddy`; the certificate issued within 15
seconds. **Any future change to this Caddyfile needs the same force-recreate**, or it
applies cleanly and changes nothing, which is the worst shape a deployment step can take.
Recorded on T011 so the next person does not spend the same ten minutes.

**Certificate note**: adding a SAN to an existing ACM certificate forces re-issue and
re-validation, and the CloudFront distribution update takes roughly 5 to 15 minutes to
propagate. Non-destructive, but not instant, and worth doing before anything depends on it.

**CORS checked, and it is a non-issue**: `apps/core-api/src/main.ts:73` sets
`app.enableCors({ origin: true, credentials: true })`, which reflects any origin. A web app
served from `app.landfalls.ai` calling either API hostname is fine. This was worth checking
because a stricter allowlist would have made the new web hostname fail in a way that looks
like the feature is broken.

**The existing `*-dev` names are kept.** Nothing currently pointing at them breaks. They
become the environment-specific alias; the new names become the stable public address.

---

## R6: Buy vs build (Principle I)

**Decision: no new dependency, in either repo.**

The CLI has exactly one runtime dependency (`socket.io-client`) and a deliberate
near-zero-dependency discipline, verified in its `package.json`. Everything this feature
needs is Node built-ins already imported by the file being changed: `http`/`https` for the
preflight, `fs` and `path` for the config file, both already used by `src/auth.mjs`.

Evaluated and rejected: a configuration library (`conf`, `cosmiconfig`) for the nomination
file, and a URL-validation library. Both would add supply-chain surface to a program
customers install with elevated trust, to replace roughly thirty lines of built-in usage.
For the infrastructure side, the existing Terraform modules already do the work; no new
provider or module is introduced.

---

## R7: Constitution Principle VI, and the standing deviation

The CLI lives in a separate public repository, which Principle VI (one monorepo) does not
permit on its face. This is **not a new deviation**: spec 050 moved it there deliberately
and recorded the justification in its own Complexity Tracking, because a publicly
installable artifact cannot be served from a repository that must stay private.

This feature inherits that deviation rather than creating one, and it is re-recorded in
this plan's Complexity Tracking for traceability. No new deviation is introduced.

---

## R8: Blast radius, checked rather than assumed

**Users already in the wild are not made worse off.** An installed `v0.2.0` points at
`localhost` and is already non-functional for a customer. It is unaffected by DNS changes
and remains broken until upgraded, which is the honest situation and is why FR-013 puts
the release in scope.

**Other references to the not-yet-existing hostnames**, found by searching the monorepo:
- `deploy/aws/README.md:183` refers to `https://docs.landfalls.ai/integrations/aws`. This
  becomes correct for free once the alias exists.
- `apps/docs/index.html` deliberately points its canonical and social-card metadata at
  `docs-dev.landfalls.ai`, with an in-file comment recording *why*: the prod-shaped name
  did not exist and pointing crawlers at it meant no link preview could ever be fetched.
  Once `docs.landfalls.ai` resolves, that constraint is lifted and the canonical should
  move. Sequenced explicitly as a task rather than left as a silent inconsistency, since a
  canonical URL pointing at an environment-specific host is exactly the kind of thing that
  ossifies.

---

## Open risks carried into implementation

| Risk | Mitigation |
|---|---|
| Let's Encrypt rate limits if the Caddy config is applied repeatedly while DNS is still wrong | Apply DNS first and confirm resolution before touching Caddy; the ordering is a task dependency, not advice |
| The preflight makes sign-in feel slower | Short timeout, and timeouts warn rather than block (R4) |
| A self-hoster's deployment does not expose all three endpoint kinds | Per-endpoint overrides remain available at highest precedence (R2), and docs fall back to the hosted site |
| The release is manual and operator-gated, so the fix can sit merged and undelivered | FR-013 makes the release part of Done; the plan sequences it explicitly and it is the last task |
