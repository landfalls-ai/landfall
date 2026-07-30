# Quickstart: Secured AWS Infrastructure (Terraform)

## Prerequisites

- An AWS account with the `landfalls.ai` domain's registrar ready to accept new nameservers
  (Route 53 delegation).
- AWS credentials for Terraform (an IAM user/role with the permissions this feature's modules
  need — least-privilege, not account-admin).
- Terraform installed locally (or run via CI — out of scope for this feature to decide, see
  `tasks.md`).
- Values for every secret listed in `contracts/endpoints.md` / `data-model.md`'s Managed Secret
  table (same list `deploy/env.deploy.example` already documents for the Fly.io path).

## Standing up an environment

```bash
cd deploy/aws/envs/dev   # or envs/prod
terraform init
terraform plan   -var-file=dev.tfvars   # review before applying — this is where budget-relevant
                                         # resource choices (instance size, RDS vs containerized DB)
                                         # are visible before anything is created
terraform apply  -var-file=dev.tfvars
```

On first apply to `prod`, delegate `landfalls.ai` to the nameservers Terraform's Route 53 module
outputs (one-time registrar-side step — Terraform cannot do this for you, it doesn't own the
domain registration itself).

After apply, follow these manual follow-ups (validated end-to-end against a real `dev` deploy —
research.md Decision 14 has the full story behind each one):

1. **Build and upload the static sites.** Terraform provisions the S3 bucket + CloudFront +
   ACM cert + DNS record, but does **not** build or upload the SPA itself:
   ```bash
   VITE_API_BASE="https://api-dev.landfalls.ai" pnpm nx build web --skip-nx-cache
   aws s3 sync apps/web/dist/ s3://landfall-{env}-web/ --delete
   aws cloudfront create-invalidation --distribution-id <dist-id> --paths "/*"
   ```
   **`VITE_API_BASE` (and `VITE_WS_BASE`, if it should differ) must be set at build time** — it's
   inlined into the JS bundle, not read at runtime. Omitting it silently ships a build that calls
   `http://localhost:3001` from every visitor's browser. Prod additionally needs
   `apps/marketing` built and synced to `landfall-prod-marketing` the same way (no `VITE_API_BASE`
   needed there — it just links to `app.landfalls.ai`). `--skip-nx-cache` matters if you've built
   the same app before with different env vars in this checkout — Nx doesn't know the env var
   changed and will happily serve you the stale cached output otherwise.

2. **Start (or restart) the app containers.** `core-api`'s entrypoint
   (`deploy/docker/core-api-entrypoint.sh`) now runs `prisma migrate deploy` against
   `DATABASE_URL` — including enabling the `vector`/`citext` extensions, both created by their
   own migration files (`0001_init`, `0007_pgvector`) — every time the container boots, before
   the app starts (038). A fresh deploy's first boot migrates the database itself; no separate
   manual migration step is needed.
   ```bash
   aws ssm send-command --instance-ids <instance-id> --document-name AWS-RunShellScript --parameters 'commands=[
     "cd /opt/landfall",
     "aws ssm get-parameters-by-path --path /landfall/{env} --with-decryption --recursive --query \"Parameters[*].{Name:Name,Value:Value}\" --output text | awk -F\"\\t\" -v prefix=\"/landfall/{env}/\" \"{name=\\$1; sub(prefix,\\\"\\\",name); print name\\\"=\\\"\\$2}\" > .env",
     "docker compose up -d --force-recreate core-api gateway billing sandbox-worker"
   ]'
   ```
   **Use `docker compose up -d --force-recreate`, not `docker compose restart`** — `restart` keeps
   the existing container's already-loaded environment and won't pick up an `.env` change (and
   never re-runs the entrypoint at all); `up -d --force-recreate` recreates the container from the
   current compose file + `env_file`, running the entrypoint (and therefore the migration check)
   fresh.

   > **Note**: to run or inspect a migration *without* restarting the container (rare — the
   > entrypoint already covers routine deploys), tunnel to the database via SSM port-forwarding
   > (`AWS-StartPortForwardingSessionToRemoteHost`, targeting the `postgres` container's
   > docker-network IP for dev, or RDS's endpoint directly for prod — it isn't inside a Docker
   > network there) and run `prisma migrate deploy` / `prisma migrate status` against the tunnel
   > from `libs/persistence`, same as the entrypoint does. One-time local prerequisite:
   > `brew install --cask session-manager-plugin` (needs sudo — run the installer.pkg it downloads
   > yourself if brew's own sudo step can't prompt you).

3. **Prod only**: import `deploy/docker/keycloak/landfall-realm.json` into the newly-running
   Keycloak (Admin → Realm → Import), or recreate the `landfall` realm with the `landfall-core`
   (confidential) and `landfall-cli` (public, PKCE S256) clients — same step `deploy/DEPLOY.md`
   documents for Path A. Set the redirect/web origins to `https://app.landfalls.ai`. Dev skips this
   entirely — it has no Keycloak (research.md Decision 0).

5. **Verify.** `curl https://api-{env}.landfalls.ai/health/live` should return
   `{"status":"ok",...}`; `docker compose logs core-api` (via SSM RunCommand, as above) should show
   `"Nest application successfully started"` with no repeating crash loop.

## Verifying it worked (maps to spec.md Success Criteria)

- **SC-001**: `curl -I https://dev.landfalls.ai` from any external network — expect a 200.
- **SC-002**: open `https://landfalls.ai` in a browser, click "Create your organization," confirm
  it lands on `https://app.landfalls.ai`'s sign-in screen (same check already scripted for the
  local `apps/marketing` ↔ `apps/web` pairing — this just points it at real URLs).
- **SC-005**: `nmap` (or similar) against the environment's public IP/domains — only 80/443 (app
  instance) and CloudFront's IPs should respond; the RDS endpoint should not be reachable at all
  from outside the VPC.

## Tearing down an environment

```bash
cd deploy/aws/envs/dev   # or envs/prod
terraform destroy -var-file=dev.tfvars
```

Per the resolved budget assumption (FR-006), this is an expected, supported operation — the
infrastructure is not designed to run forever on the $200 credit, and teardown must stay a plain
`terraform destroy` with no manual cleanup required (SC-004).

## Relationship to other deploy paths

This is **Path C**, additional to what `deploy/DEPLOY.md` already documents:
- **Path A** — Vercel (web) + Fly.io (services) + managed data. Unaffected by this feature.
- **Path B** — Kubernetes (`deploy/helm/landfall` + `deploy/argocd/`). Unaffected by this feature,
  and the eventual target once the application actually needs to scale.
- **Path C** (this feature) — AWS via Terraform only, dev + prod, budget-capped, no scaling.
