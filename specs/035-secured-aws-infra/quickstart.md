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

2. **Enable the `vector` and `citext` Postgres extensions, then run `prisma migrate deploy`**
   against the environment's `DATABASE_URL`. The database is intentionally not publicly
   reachable (FR-008), so reach it through an SSM port-forward tunnel rather than exposing it:
   ```bash
   # one-time: brew install --cask session-manager-plugin (needs sudo — run the
   # installer.pkg it downloads yourself if brew's own sudo step can't prompt you)

   # dev: DB is a container on the app instance itself — find its docker-network IP first
   aws ssm send-command --instance-ids <instance-id> --document-name AWS-RunShellScript \
     --parameters 'commands=["docker inspect landfall-postgres-1 --format \"{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}\""]'
   # (read the output via `aws ssm get-command-invocation`)

   aws ssm start-session --target <instance-id> \
     --document-name AWS-StartPortForwardingSessionToRemoteHost \
     --parameters '{"host":["<postgres-container-ip>"],"portNumber":["5432"],"localPortNumber":["15432"]}'

   # in another shell, against the tunnel:
   cd libs/persistence
   DATABASE_URL="postgresql://landfall:<password>@127.0.0.1:15432/landfall" \
     pnpm exec prisma migrate deploy --schema prisma/schema.prisma
   printf 'CREATE EXTENSION IF NOT EXISTS vector;\nCREATE EXTENSION IF NOT EXISTS citext;\n' | \
     DATABASE_URL="postgresql://landfall:<password>@127.0.0.1:15432/landfall" \
     pnpm exec prisma db execute --stdin --schema prisma/schema.prisma
   ```
   **Prod** doesn't need this dance — RDS sits in a private subnet but isn't inside a Docker
   network, so `--document-name AWS-StartPortForwardingSession` (forwarding to the *instance's
   own* port) plus RDS's real endpoint/port works directly; the same tunnel pattern otherwise.

3. **Restart the app containers so they actually pick up the migrated schema (and any
   SSM parameter set after the instance's first boot).** `user_data` fetches secrets into `.env`
   exactly once, at first boot — later parameter changes need a manual refresh:
   ```bash
   aws ssm send-command --instance-ids <instance-id> --document-name AWS-RunShellScript --parameters 'commands=[
     "cd /opt/landfall",
     "aws ssm get-parameters-by-path --path /landfall/{env} --with-decryption --recursive --query \"Parameters[*].{Name:Name,Value:Value}\" --output text | awk -F\"\\t\" -v prefix=\"/landfall/{env}/\" \"{name=\\$1; sub(prefix,\\\"\\\",name); print name\\\"=\\\"\\$2}\" > .env",
     "docker compose up -d --force-recreate core-api gateway billing sandbox-worker"
   ]'
   ```
   **Use `docker compose up -d --force-recreate`, not `docker compose restart`** — `restart` keeps
   the existing container's already-loaded environment and will *not* pick up either the newly
   migrated schema's tables or any `.env` change; `up -d` recreates the container from the current
   compose file + `env_file`.

4. **Prod only**: import `deploy/docker/keycloak/landfall-realm.json` into the newly-running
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
