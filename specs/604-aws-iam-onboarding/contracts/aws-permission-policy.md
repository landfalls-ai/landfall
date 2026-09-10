# Contract: AWS least-privilege permission-policy generation (Story 3 / issue #607)

## `GET /o/:slug/integrations/aws/role-setup/permission-policy`

**Revised 2026-09-10 (senior design review S1/S3/S4)** — see research.md R5 for full rationale.

**Query params** (both optional):
- `logGroupArns` — comma-separated list of CloudWatch Logs group ARNs to scope the logs-read
  statement to. Each is normalized server-side to end in `:*` (appended when absent) before use.
  Omitted or empty → the logs-read statement falls back to `Resource: "*"`.
- `addons` — comma-separated list of add-on ids to include (**S3**: an id-set, not a single boolean
  — `includeAddon=true` no longer exists; this file previously disagreed with research.md, which
  always specified an extensible array). Recognized values today: `architecture-map`,
  `optional-capabilities`. An unrecognized id is ignored (forward-compatible with a client built
  against an older/newer version of this list), not a 400.

**Response 200**:

```jsonc
{
  "document": {
    "Version": "2012-10-17",
    "Statement": [
      {
        "Sid": "LandfallCloudWatchMetrics",
        "Effect": "Allow",
        "Action": ["cloudwatch:ListMetrics", "cloudwatch:GetMetricData", "cloudwatch:GetMetricStatistics"],
        "Resource": "*"
      },
      {
        "Sid": "LandfallCloudWatchLogsDiscovery",
        "Effect": "Allow",
        "Action": ["logs:DescribeLogGroups"],
        "Resource": "*"
      },
      {
        "Sid": "LandfallCloudWatchLogsRead",
        "Effect": "Allow",
        "Action": ["logs:DescribeLogStreams", "logs:FilterLogEvents"],
        "Resource": "*"
      }
    ]
  },
  "notes": [
    "CloudWatch metrics actions (ListMetrics, GetMetricData, GetMetricStatistics) do not support resource-level scoping in IAM — this is an AWS platform limitation, not a Landfall shortcut, so this statement is always account-wide.",
    "logs:DescribeLogGroups is an AWS list operation that cannot be scoped to a specific log group — this statement is always account-wide regardless of which log groups you name below.",
    "No log group was named, so the remaining logs actions above are also account-wide. Pass one or more log group ARNs to scope them to exactly those groups."
  ]
}
```

**`logs:DescribeLogGroups` is now its own always-account-wide statement** (S4) — folding it into the
same statement as `DescribeLogStreams`/`FilterLogEvents` would produce a policy that fails its own
`DescribeLogGroups` call even when "correctly" scoped to specific log groups, since AWS does not
support resource-level scoping for that list operation at all.

With `?logGroupArns=arn:aws:logs:us-east-1:692539599137:log-group:/my-app`, the
`LandfallCloudWatchLogsRead` statement's `Resource` becomes
`["arn:aws:logs:us-east-1:692539599137:log-group:/my-app:*"]` (note the appended `:*` — required for
AWS's resource-level `DescribeLogStreams`/`FilterLogEvents` permissions to actually match the
group's streams) and the third `notes` entry is omitted; `LandfallCloudWatchLogsDiscovery` and its
note are unaffected either way.

With `?addons=architecture-map`, a statement is appended:

```jsonc
{
  "Sid": "LandfallArchitectureMap",
  "Effect": "Allow",
  "Action": [
    "elasticloadbalancing:DescribeTargetHealth",
    "elasticloadbalancing:DescribeLoadBalancers",
    "elasticloadbalancing:DescribeTargetGroups",
    "ecs:ListClusters", "ecs:ListServices"
  ],
  "Resource": "*"
}
```

**S1 — why this is its own tier, pre-checked by default in the wizard** (not folded into a single
generic "additional capabilities" checkbox, as the plan's first draft had it): these five actions
are already called **unconditionally**, today, by the shipped, default-on daily architecture-mapping
background pass (`apps/core-api/src/architecture/aws-inference.service.ts` — confirmed live,
`listEcsClusters`/`listEcsServices`/`listLoadBalancers`/`listTargetGroups` calls at lines 184, 202,
250, 265; `DescribeTargetHealth` grouped in for the same target-group-derived Architecture Element).
Declining this add-on does not merely forgo an extra; it silently breaks a feature that is already
running. The wizard therefore pre-checks it by default, with copy explaining what unchecking it
costs, rather than treating it as an opt-in the way `optional-capabilities` genuinely is.

With `?addons=optional-capabilities`, a separate statement is appended:

```jsonc
{
  "Sid": "LandfallOptionalCapabilities",
  "Effect": "Allow",
  "Action": ["ecs:DescribeServices", "cloudtrail:LookupEvents"],
  "Resource": "*"
}
```

These two actions are genuinely optional: no unconditional, default-on code path calls either one
today — they are reachable only when the investigator agent chooses to use them during a live
investigation. `?addons=architecture-map,optional-capabilities` includes both statements.

**Behavior**:
- Does not require an existing draft or connection — this endpoint is a pure function of its query
  params plus the (server-side, non-secret) constant action lists; no tenant data is read at all,
  so it needs no draft to exist and no per-connection state.
- `buildPermissionPolicy` and its exported `BASE_ACTIONS` / `ARCHITECTURE_MAP_ACTIONS` /
  `OPTIONAL_ACTIONS` constants live in `libs/integrations/src/aws-policy-generator.ts`. The drift
  test that keeps them honest against `CloudWatchPlugin`'s live catalog lives in
  **`apps/core-api`** (research.md R5, senior design review S2) — not in `libs/integrations`, which
  cannot import `@landfall/signals` without an Nx dependency cycle (`libs/signals` already imports
  `@landfall/integrations`).
