# Feature Specification: Demo lab

**Feature directory**: `specs/20261003-040000-demo-lab`
**Created**: 2026-10-03
**Status**: Draft, awaiting the senior design review and the operator's choice of option (plan, "Decision")
**Input**: Operator, 2026-10-03: "It's important to me that we should be able to run demos, real demos, with
a couple of participants. So we should consider adding another EC2 instance with LocalStack that can
actually spin up a small Kubernetes cluster and a MySQL RDS, for example. So all participants will be able
to actually get the credentials, log in, and have an experience of working together in front of an AWS
account with deployed services."

## Why

Today's demos run against a LocalStack container on the production box: 400 MB of memory, metrics and logs
faked by a script, no real database, no cluster, and every guest shares one account with the key `test`.
That was enough for one rehearsed scenario. A prospect or design partner should instead sit in front of a
real account with real services, each with their own login, break and investigate it together in one
Landfall room, and leave with the feeling that this is their production on a bad day.

## User Scenarios & Testing

### User Story 1: The host brings the lab up and down (P1)

1. **Given** the lab is stopped, **When** the host runs `lab up`, **Then** within 15 minutes the cluster, the
   database and the demo services are running and healthy, the data is reset to a known state, and the
   command prints the lab's status.
2. **Given** a demo ended, **When** the host runs `lab down`, **Then** everything that costs per hour stops,
   and the month's idle cost stays under $10.
3. **Given** the lab was left running by mistake, **Then** a nightly schedule stops it; a budget action is a
   slower backstop; and the host can stop it from the AWS console app when away from the Mac.
4. **Given** two demos in one week, **Then** each starts from `lab reset` with a fresh demo organization and
   new invitations.

### User Story 2: Each participant gets their own access (P1)

1. **Given** a participant's name and email, **When** the host runs `lab invite`, **Then** the participant
   gets one page with: a link that opens the AWS console in the lab account (read-only, valid for the
   session), AWS CLI credentials for their own coding agent (read-only, the same lifetime), a kubeconfig
   for the cluster (read-only), and an invitation to the demo organization in Landfall.
2. **Given** a participant's access, **Then** it expires on its own within the session length (default 4
   hours) and can be revoked early by the host.
3. **Given** a participant tries to change anything outside the demo services, **Then** it is refused.
4. **Given** a participant lost their page, **Then** `lab reissue` gives them a new session and ends the old
   one.
5. **Given** a participant's credentials, **Then** they cannot read instance user data, function settings,
   the account's activity history, parameters or secrets, or anything in Kubernetes outside the demo
   namespace.

### User Story 3: Real services, real failures (P1)

1. **Given** the lab is up, **Then** a small shop runs on the cluster (checkout, catalog, payments, a load
   generator) against a real MySQL database, and its metrics and logs flow to the real CloudWatch.
2. **Given** the host runs `lab break <scenario>`, **Then** the failure happens for real: a migration drops a
   column checkout still reads; a bad configuration rollout crash-loops checkout; a long ALTER queues every
   query on a table behind a metadata lock; connections run out.
3. **Given** `lab fix <scenario>` or a participant's own fix, **Then** the shop recovers.

### User Story 4: The room investigates it together (P1)

1. **Given** the demo organization in Landfall, **Then** it is connected to the lab account (read-only AWS
   role) and, once those features exist, to the Landfall agent in the cluster with its Kubernetes and MySQL
   modules.
2. **Given** a scenario fires, **Then** an alert opens the room, every participant joins with their own
   identity and their own coding agent, Beacon investigates, and the participants share findings, contest
   and corroborate, and suggest a fix, as in any real incident.

### Edge cases

- Several participants behind one office address share Landfall's per-address request limit; the host checks
  the limit before a demo with more than four people at one address.
- A participant's coding agent with lab credentials is the normal case, not an exception: the credentials are
  read-only and short-lived by design.
- The demo organization learns from every demo: the host resets its Company second brain to a known state
  before a demo (the dry-run lesson from 2026-10-02).
- The lab never shares an AWS account, a network or credentials with production.

## Requirements

- **FR-001**: The lab lives in its own AWS account (option A in the plan; this upgrades the production account
  from AWS's Free plan, which it needs before 2027-01-30 anyway), created and governed from the existing account, with
  guardrails: one region, no IAM users or access keys, an instance-type allow-list, a monthly budget with an
  action that stops the lab.
- **FR-002a**: In the MiniStack lab, the MySQL and Kubernetes endpoints are publicly reachable over TLS with
  per-participant credentials; the emulator's own API is reachable only from Landfall and participants'
  addresses.
- **FR-002**: A small Kubernetes cluster and a MySQL 8.4 database (db.t4g.medium, the smallest class with
  Database Insights) run in that account, with real AWS
  monitoring (CloudWatch metrics and logs, RDS events, Database Insights).
- **FR-003**: `lab up`, `lab down`, `lab reset`, `lab status` manage it from the operator's Mac; `up` restores a
  known data state.
- **FR-004**: `lab invite` and `lab revoke` manage per-participant access: a console sign-in link and CLI
  credentials from a read-only role, a read-only kubeconfig, and the Landfall invitation, all expiring within
  the session length.
- **FR-005**: No participant write access in v1; fixes are rollbacks and restarts done by the host or a
  participant the host hands the keyboard to, and SQL the host runs.
- **FR-006**: `lab break` and `lab fix` drive at least four scenarios: dropped column, bad config rollout,
  metadata lock pile-up, connection exhaustion.
- **FR-007**: A guide for participants (one page) and a runbook for the host, in `demos/lab/`.
- **FR-008**: The lab's state and secrets stay on the host's Mac or in the lab account, never in the repository.

## Success criteria

- **SC-001**: `lab up` to all services healthy in under 15 minutes; `lab down` issues every stop within 1
  minute (RDS confirms later, `lab status` shows it).
- **SC-002**: Cost per 2-hour demo under $1.50; idle cost under $10 a month (measured on the bill).
- **SC-003**: Six participants each sign in with their own identity and see the same services.
- **SC-004**: A participant's credentials stop working at expiry and immediately on revoke.
- **SC-005**: Every scenario reproduces 5 times in a row from `lab reset`.
- **SC-006**: A scripted check with a participant's credentials is refused every write (`ec2 stop-instances`,
  `kubectl delete pod`, `kubectl get secret`) and reads no user data, function settings, activity history,
  parameter or secret.
- **SC-007**: A rehearsal with the guide's network rule sees no rate-limit errors.
