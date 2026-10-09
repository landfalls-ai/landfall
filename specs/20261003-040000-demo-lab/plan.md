# Implementation Plan: Demo lab

**Spec**: `spec.md`. **Review**: `review.md`.
**Status**: plan, revised after the senior design review of 2026-10-03 (7 must-fix, 12 should-fix, all
applied). Section 1a (MiniStack) and "Build v1" were added the same day; Build v1 is under senior review while it is built. Waiting
on the operator's decisions below. Next: `tasks.md`.

## Build v1 (operator decision, 2026-10-03): a MiniStack lab that is stopped between demos

The operator chose MiniStack on a dedicated EC2 instance, relaxed security for demos, and asked for a
function that cleans the lab up if it stays up. This section is what is built; the sections after it are the
reviewed analysis it came from.

| Piece | Choice |
|---|---|
| Where | the existing AWS account, its own small VPC (one public subnet, no NAT), never the production VPC |
| Machine | one `t4g.xlarge`, AL2023 arm64, 40 GB gp3, an instance role with SSM only and no other AWS permission, no production secret on it |
| Software | Docker; MiniStack (`AUTH=false`, state persisted on disk); Caddy with Let's Encrypt in front of MiniStack's API on 443; through MiniStack: RDS for MySQL 8.4 `shop-db` and an EKS cluster `lab` (k3s); the demo shop in namespace `shop` |
| Public endpoints | `lab.landfalls.ai:443` (MiniStack's AWS API, HTTPS), the MySQL port (TLS required, MySQL's own certificate), the Kubernetes API (TLS, its own CA) |
| Lifecycle | built once with Terraform (`deploy/aws/envs/demo-lab`); `lab up` starts the stopped instance, points the DNS name at its new address, re-runs the idempotent bootstrap, resets the scenario, sets Landfall up; `lab down` stops it; idle cost is the disk, about $3 a month |
| Stale cleanup | a Lambda on a 15-minute schedule stops the instance when it has run more than `max_hours` (4 by default) since its last start, or more than 45 minutes with CPU under 3% for the last 45 minutes; only the instance tagged `landfall:demo-lab` |
| Signals | a small shim on the box reads the real MySQL and the cluster and writes metrics (`AWS/RDS`-shaped for `shop-db`, `Lab/Shop` for the services) and logs (shop logs, MySQL error log, DDL lines) into MiniStack's CloudWatch, and sends CloudWatch-alarm-shaped triggers to Landfall's `POST /triggers` with the demo organization's ingest token |
| Landfall | `lab up` creates or reuses a demo organization through the API, adds the AWS connection with `endpoint: https://lab.landfalls.ai`, issues the ingest token, turns on guest join |
| Participants | one page per session: AWS CLI settings for MiniStack, a kubeconfig with a 4-hour read-only token, a read-only MySQL user, the room's guest link |
| Security | relaxed for demos by the operator's decision: endpoints public, credentials random per session; kept: no AWS permissions or production secrets on the box, its own VPC, the 4-hour stop |

### Built, 2026-10-04 (for a live demo the next day)

Built as above, with these differences, all recorded in `demos/lab/README.md`:

- **Instance type**: `m7i-flex.large` (2 vCPU, 8 GiB, x86_64). The account's Free plan refuses every type
  outside its eligible list, and that is its largest. Enough for MiniStack, the database, k3s, the shop and
  both agents (about 2 GiB in use).
- **No Caddy, no public MiniStack API.** Nothing in v1 needs MiniStack reachable from outside: Landfall reads
  the lab through its agents, not an AWS connection, so the CloudWatch shim and the trigger forwarder wait.
  The alert is the host's `lab.sh alert` (a manual trigger as the operator), which also adds the cluster and
  the database to the room and starts Beacon.
- **The agents are in**: plan phase 5 came first. The Kubernetes agent (Helm, in the lab cluster) and the
  MySQL agent (Docker, on the instance), both from ECR Public (`deploy/aws/envs/agent-registry`).
- **Scenarios**: `schema` (a Flyway migration renames the column checkout writes) and `config` (catalog
  rolled onto a port that is not there). The other database scenarios wait.
- **Found on the way**: production Beacon's Bedrock quota is 10 requests a minute on this account, and a
  request Bedrock refused ended the investigation; the Bedrock client now retries adaptively.

## Decisions for the operator

### 1. Real AWS, not LocalStack (recommended)

| | Real AWS lab: k3s on one EC2, RDS MySQL (recommended) | LocalStack on an EC2 (as first proposed) | Real AWS with EKS |
|---|---|---|---|
| What participants see | the real AWS console, CloudWatch, RDS, Database Insights | no AWS console; a LocalStack resource browser | the real console |
| Their own login | yes: short-lived, read-only, per person | no: credentials are `test`/`test` and the endpoint is public, so per-person logins are not possible | yes |
| Database signals | real RDS events, logs, Database Insights, performance_schema | MySQL runs, but no RDS metrics, events, logs or insights | real |
| Cluster | k3s, a real single-node Kubernetes | EKS emulated, paid tier only | managed EKS |
| Licence | none | since 23 March 2026 every image needs an auth token; the free token is non-commercial, RDS needs Base ($39 per seat a month), EKS needs Ultimate ($89) | none |
| Per 2-hour demo | about $1.00 to $1.50 | similar compute plus the licence | about $0.40 more, or $73 a month if the cluster is kept |
| Idle per month | about $9 (about $5.50 without a fixed address) | about $4 plus the licence | plus $73 unless deleted after each demo |

LocalStack stays where it is for the first-run demo and the Demo sandbox. The production sandbox is pinned to
`localstack/localstack:4.9`, from before the licence change: it runs without a token and gets no patches.

### 1a. MiniStack, tested on 2026-10-03 (operator's question)

[MiniStack](https://github.com/ministackorg/ministack) is an MIT-licensed, free AWS emulator (Python, 4.8k stars,
version 1.5.21 released on 2026-10-03, releases every few days). It was run on the operator's Mac with access
control on (`AUTH=true`) and tested against what the lab needs.

| Check | Result |
|---|---|
| A real MySQL 8.4 database through `CreateDBInstance` | **Yes.** `mysql:8.4` container, available in 39 s, about 650 MB of memory |
| Inside that database: `performance_schema`, the error and statement summaries | **Yes.** A dropped column produced error 1054 in `events_errors_summary_global_by_error` and the failing statement's digest with its first-seen time, exactly what the MySQL plan's agent module reads. The master user only gets rights on one schema, so the lab provisions its own users as root |
| RDS events, log files, Performance Insights, `AWS/RDS` metrics | **No.** `DescribeEvents` and `DescribeDBLogFiles` are unknown actions, Performance Insights is not served, no RDS metrics are emitted |
| A real Kubernetes cluster through `CreateCluster` | **Yes.** A k3s container, active in 30 s, a Ready node, pods running, about 630 MB of memory. Its EKS-style login (`aws eks get-token` through MiniStack's webhook) failed in the test setup, probably because of the port mapping (unconfirmed); the cluster's own credentials worked |
| Read-only policies per participant | **Yes.** A participant user with a read-only policy was refused `iam:CreateUser` and `rds:CreateDBInstance` |
| Credentials | **Not a security boundary.** Unknown key IDs are refused, but **any secret is accepted for a known key ID**; the root key ID defaults to `test` |
| Exposure | MiniStack's `SECURITY.md`: "Do not expose MiniStack to the internet or any untrusted network." It holds the Docker socket and starts k3s privileged, so anyone who can reach it can run containers on the host |
| An AWS console for participants | No. A third-party web UI (StackPort) exists |
| Cost | Free; one EC2 instance in the existing account, about $0.30 per two-hour demo and about $6 a month stopped; no Organization and no paid upgrade needed now |

**Public endpoints (operator direction, 2026-10-03)**: the lab runs on a dedicated EC2 instance, and the
**MySQL and Kubernetes endpoints are publicly reachable over TLS**; MiniStack's own API is not.

| Endpoint | Exposure | How |
|---|---|---|
| `mysql.lab.landfalls.ai:3306` | public, TLS required | the RDS container's port published on the host; `require_secure_transport=ON`; a Let's Encrypt certificate for the name loaded into MySQL (TLS is negotiated inside the MySQL protocol, so a proxy cannot terminate it); per-participant read-only users with `MAX_USER_CONNECTIONS`; the root and shop users not usable from outside |
| `k8s.lab.landfalls.ai:6443` | public, TLS | the k3s API with its own CA in each kubeconfig, a TLS name for the host, ServiceAccount tokens of 4 hours |
| MiniStack API (4566) | **not public** | behind Caddy with TLS, reachable only from Landfall's production address and participants' addresses that `lab invite` adds; it ignores secrets and holds the Docker socket |
| Shop web, if wanted | public, TLS | Caddy with Let's Encrypt |

**What it would take to use it with outside participants**

- A dedicated, disposable instance with nothing else on it, an instance role with no AWS permissions beyond
  SSM, and no production secrets, because the Docker socket makes the instance itself reachable.
- The endpoint never on the open internet: reachable only from participants' addresses (a security group
  `lab invite` updates) or over a private network such as Tailscale.
- A random root key ID, and each participant's key ID treated as a secret, since secrets are not checked.
- Kubernetes access through ServiceAccount tokens on the k3s API, as in the real-AWS design.
- A small shim that reads the real MySQL and writes `AWS/RDS`-shaped metrics and the error, slow and DDL logs
  into MiniStack's CloudWatch, so Beacon has RDS-like signals. These are real numbers shipped by the lab, not
  AWS's own.

**What it cannot show**: the AWS console, RDS events, Performance Insights and AWS's own RDS log export, so the
MySQL plan's Layer 0 and its audit-log Layer 2 cannot be proven on it. Its Layer 1 (the agent module) can.

**Revised recommendation**: a two-step path.

1. **Now: a MiniStack lab** for the team and friendly design partners, behind an address allow-list or a private
   network, on one disposable instance in the existing account. It needs no account change, costs almost
   nothing, and runs real MySQL and real Kubernetes, which is what the cluster agent and the MySQL module need.
2. **Before prospect demos, and before 2027-01-30 anyway: the real AWS lab** above, for participants we do not
   know, the AWS console experience, and the RDS-native signals.

LocalStack is not needed for either: MiniStack covers the same ground for free, including the EKS and RDS
emulation LocalStack charges for. Moving the production sandbox (pinned to an unpatched LocalStack 4.9) to
MiniStack is a separate follow-up.

### 2. Where the lab account lives

The production AWS account (692539599137) is on AWS's **Free plan**: about $65 of credits left, and it **closes
automatically on 2027-01-30** unless it is upgraded to a paid plan. Joining AWS Organizations upgrades it
immediately, ends the extra-credit activities (the remaining credits still apply), and there is no way back.

| Option | What it means |
|---|---|
| **A. An Organization with a separate lab account (recommended)** | Do the paid upgrade now, deliberately, since it is needed before January anyway. The lab gets its own account, service control policies, its own budget, and nothing it does can touch production. The existing $200 budget gets a filter for the production account; the existing CloudTrail trail becomes an organization trail. |
| B. The lab inside the production account | No upgrade now. A separate VPC, tags and permission boundaries instead of service control policies. Participants' read-only roles would live in the production account, so every deny must be exact, and a mistake exposes production. Not recommended. |

### 3. A fresh Landfall organization per demo cycle (recommended)

A lab room is a real incident, so the Company second brain learns from it, and the API has no reset for the
architecture view. A fresh demo organization per demo cycle (`lab org new`: onboarding, the AWS connection,
invitations) keeps every demo clean and keeps the "second brain learned" moment. The alternative, marking lab
rooms synthetic, removes the need to reset and that moment together.

## Design

### The organization and the lab account (`deploy/aws/envs/shared`, option A)

- `aws_organizations_organization`, the member account `landfall-demo-lab` (its own email,
  `close_on_deletion`), and the service control policies are singletons in `envs/shared`.
- Service control policies on the lab account: deny every region but us-east-1 through `aws:RequestedRegion`
  with the `NotAction` exemptions for global services (AWS's own example); deny `iam:CreateUser` and
  `iam:CreateAccessKey`; an instance-type allow-list through `ec2:InstanceType` on `RunInstances` and
  `ModifyInstanceAttribute` and `rds:DatabaseClass` on `CreateDBInstance`, `ModifyDBInstance` and restores;
  deny leaving the organization. Each policy under 5,120 bytes, at most 5 per target.
- The existing budget `landfall-combined` gains a `LinkedAccount` filter for the production account; the trail
  `landfall-account-trail` becomes an organization trail so the lab's activity lands in the main bucket.

### The lab (`deploy/aws/envs/demo-lab`, `modules/demo_lab`)

- **Providers**: `aws` assumes `OrganizationAccountAccessRole` in the lab account; `aws.main`, without
  assuming, writes the lab's DNS records in the existing zone through `modules/dns/record`. State in the
  existing bucket, key `demo-lab/terraform.tfstate`. No image build happens on apply (unlike `envs/dev`).
- **Network**: a VPC with one public subnet for the instance and two private subnets for RDS; no NAT gateway.
- **Instance**: `t4g.xlarge` (4 vCPU, 16 GB, $0.1344 an hour; `m7g.xlarge` if CPU credits run out), the
  standard AL2023 arm64 image, IMDSv2, SSM, no SSH. **No secret in user data**: everything is fetched from SSM
  at boot with the instance role, as `modules/observability` does. k3s single node with `--tls-san
  k8s.lab.landfalls.ai`; only port 6443 is public, with token authentication. No public web ingress in v1
  (only the load generator calls the shop), so no certificates and no ports 80 and 443.
- **Database**: RDS for MySQL 8.4 on **`db.t4g.medium`** ($0.065 an hour; Database Insights is not supported on
  micro and small), private, single-AZ, 20 GB gp3, a parameter group with `performance_schema=1` (automatic
  management is not supported on t4g.medium), `log_output=FILE`, the slow log on; error, slow and audit logs
  exported to CloudWatch Logs; the MariaDB audit plugin attached at creation (adding it later may cause an
  outage) with `QUERY_DDL` only and `rdsadmin` excluded. The password in Secrets Manager or SSM, read by the shop
  through `secretKeyRef` only.
- **Monitoring**: the plain CloudWatch agent for node metrics and container logs from `/var/log/pods` (not
  Container Insights, which is billed per metric); the shop emits metrics through OpenTelemetry's `awsemf`
  exporter with dimensions `namespace`, `deployment`, `service` and nothing per route, to keep the metric count
  low and match the cluster agent's hint labels.
- **Stopping**: a nightly EventBridge Scheduler job stops the instance and the database at a fixed hour
  (`lab up` disables it, `lab down` enables it); an hourly job re-stops RDS after AWS's 7-day automatic start;
  a $30 budget with an action in the lab account (reusing `modules/budget/action`, automatic approval) as a
  slow backstop, since budgets update up to three times a day; an SSM Automation document `lab-down` the host
  can run from the AWS console app when away from the Mac.

### The shop (`demos/lab/shop/`, Helm chart, images on ECR Public)

Small services in namespace `shop`: `checkout-api`, `catalog`, `payments`, `loadgen`, and a Flyway `migrations`
Job (configured never to print its connection URL). Images are arm64, published to ECR Public, so the cluster
needs no registry credentials. Names avoid words a participant might use as a working folder (the CLI holds
any shared text that contains the working directory's name).

### Participant access (`lab invite`, `lab reissue`, `lab revoke`)

- **Roles in the lab account**: `lab-viewer` trusts the host's IAM user in the main account directly, so the
  host's call is one hop from long-term keys and is not role chaining (role chaining caps a session at one
  hour and forbids a longer console session). `MaxSessionDuration` 5 hours, so a 4-hour session is valid.
- **What `lab-viewer` can read**: `ViewOnlyAccess`, plus CloudWatch Logs reads scoped to `/lab/shop/*` and
  `/aws/rds/instance/<lab>/*`, plus the `pi:` reads. **Explicit denies**: `ec2:DescribeInstanceAttribute`,
  `ec2:GetConsoleOutput`, `ec2:GetConsoleScreenshot`, `lambda:*`, `cloudtrail:LookupEvents`,
  `ssm:GetParameter*`, `secretsmanager:*`. Without these, `ViewOnlyAccess` reads instance user data, Lambda
  environment variables (the alert forwarder's token) and the account's CloudTrail history.
- **Console**: a federated sign-in URL from `lab-viewer` with a 4-hour session, made at hand-out time (it must
  be opened within 15 minutes). **CLI**: the same session's credentials as an AWS profile snippet for the
  participant's coding agent. Session names are opaque (`p01`, `p02`), never emails.
- **Kubernetes**: a ServiceAccount per participant with a RoleBinding to `view` in `shop` only (not
  cluster-wide, which would show `kube-system`), plus a small ClusterRole for `nodes`, `namespaces` and
  `metrics.k8s.io` reads; a 4-hour token from `kubectl create token`.
- **No operator role in v1.** RBAC cannot limit what a created Job runs, so "run prepared fix jobs only" would
  be "run anything in `shop`". The scenarios' fixes are `rollout undo` and `rollout restart` (possible later
  through a narrow Role with a ValidatingAdmissionPolicy), and SQL the host runs.
- **Landfall**: an invitation to the current demo organization, or a guest share link.
- **Delivery**: one page per participant, written on the host's Mac and sent through the call's private chat
  or a Landfall direct message, never email. `lab reissue` gives a participant a new session and denies the
  old one.
- **Revoke**: delete the ServiceAccount (its tokens stop working), and add a deny on `aws:userid` =
  `<role id>:<session name>` to `lab-viewer` (the whole-role "revoke sessions" would cut everyone). Inline
  policies are capped at 10,240 characters, so `lab down` clears the denies.

### Scenarios (`lab break`, `lab fix`, `lab reset`)

| Scenario | Break | What the room should find | Fix |
|---|---|---|---|
| Bad config rollout (first) | a ConfigMap change rolls `checkout-api` with a pool size of 0 | CrashLoopBackOff, rollout history, events, the alarm | `rollout undo` |
| Dropped column | the migrations Job drops `orders.legacy_price` | 1054 errors since the migration, the Flyway row, the audit log line | the host runs the restoring migration, or `rollout undo` to a version that does not read it |
| Metadata lock pile-up | a held transaction, then `ALTER TABLE orders` | queries waiting on a metadata lock, the blocking session | the host ends the blocker |
| Connection exhaustion | `loadgen` leaks connections | `Threads_connected` at `max_connections` | `rollout restart` of the leaking deployment |

`lab reset` restores the schema and seed data by SQL and re-applies the chart.

### Landfall side

- **Alerts**: CloudWatch alarm, then SNS, then a forwarder Lambda that reads the ingest token from SSM at invoke
  time and calls `POST /triggers` with it (the documented CloudWatch path; `/triggers/aws-sns` is for
  Landfall's own monitoring only). The alarm's dimensions become the incident's hints.
- **The demo organization**: the AWS connection to the lab account with the standard read-only role (never the
  management-account connection, which would put production behind the demo organization), the alert path,
  invitations. Later the Landfall agent with its Kubernetes and MySQL modules.
- **On the day** (from the live-session kit, reused): no merges to `dev`; agents run from a neutral folder;
  check the demo organization's second brain at T-45; `governance off` if the session needs it.
- **Several participants at one address** share the API's limit of 60 requests per 10 seconds; one browser tab
  alone has made about 50. Until a per-session limit exists, the guide requires separate networks (a phone
  hotspot is enough) for more than two people at one address.

### The host's tools (`demos/lab/lab.sh`, state in `~/.landfall-lab/`)

`up`, `down`, `status`, `reset`, `org new`, `invite <name>`, `reissue <name>`, `revoke <name>`,
`break <scenario>`, `fix <scenario>`, `cost`, and from the live-session kit `check` and `governance on|off`.
Uses the host's main-account profile for the role trust and DNS, and the lab profile for everything else; never
runs from CI.

## Phases

The first demo needs only the first scenario; the rest follows.

| Phase | Delivers |
|---|---|
| 0. Decisions | real AWS; option A or B; a fresh organization per cycle |
| 1. Account | the paid upgrade, the Organization, the lab account, service control policies, budget filter, org trail |
| 2. A first demo | instance with k3s, RDS on db.t4g.medium with logs exported, the shop with ECR Public images, the bad-config scenario, `lab up/down/status/invite/revoke`, the nightly stop, the AWS connection and one alarm path, a rehearsal with two people |
| 3. Database scenarios | the audit plugin, Flyway, dropped column, metadata lock, connection exhaustion, `lab reset` |
| 4. Hardening | the leak check, `reissue`, the SSM `lab-down`, `org new`, the guide and runbook from the live-session kit |
| 5. Landfall features in the lab | the cluster agent and the MySQL module installed, when they exist |

## Risks

- **External participants with real credentials**: a separate account, read-only roles with explicit denies,
  RoleBindings in one namespace, 4-hour sessions, per-person revoke, and a scripted leak check. The shop's data
  is fake.
- **The Kubernetes API open to the internet**: token authentication, 4-hour tokens, optionally a source address
  list per demo.
- **Cost drift**: metric count capped by design, the audit log limited to DDL, a 30 GB root volume, the nightly
  stop.
- **The paid upgrade** ends the Free plan's extra-credit activities; it is needed before 2027-01-30 regardless.
