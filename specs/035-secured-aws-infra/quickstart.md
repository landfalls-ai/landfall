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

After apply, follow the same manual follow-ups the existing Fly.io path already documents in
`deploy/DEPLOY.md` (they're a property of the application, not this infra path):
1. Enable the `vector` and `citext` Postgres extensions once.
2. Run `prisma migrate deploy` against the environment's `DATABASE_URL` (Terraform output).
3. **Prod only**: import `deploy/docker/keycloak/landfall-realm.json` into the newly-running
   Keycloak (Admin → Realm → Import), or recreate the `landfall` realm with the `landfall-core`
   (confidential) and `landfall-cli` (public, PKCE S256) clients — same step `deploy/DEPLOY.md`
   documents for Path A. Set the redirect/web origins to `https://app.landfalls.ai`. Dev skips this
   entirely — it has no Keycloak (research.md Decision 0).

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
