import React from 'react';

export function AutoMappingArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Architecture</div>
      <h1>Automatic architecture mapping</h1>
      <p className="lead">
        Once an organization connects its <strong>AWS</strong> account and its{' '}
        <strong>GitHub</strong> source control, Landfall derives an Architecture Map from what it
        can already read — services, dependencies between them, and the external services they
        depend on — without requiring a single uploaded document. This page is a{' '}
        <strong>transparency</strong> page, not a connection wizard: it explains what a mapping
        pass reads, what it infers, what additional permissions would improve it, and how to
        review or correct the result. Connecting AWS/GitHub itself is covered on their own setup
        pages (<span className="mono">/integrations/aws</span>,{' '}
        <span className="mono">/integrations/github</span>).
      </p>

      <div className="callout tip">
        <span className="callout-label">Everything derived is marked inferred, not confirmed</span>
        Every element or relationship this pass writes carries an <span className="mono">
          unconfirmed
        </span>{' '}
        confidence state and names the exact provider read it came from. A human confirming it is
        the only way it ever becomes <span className="mono">established</span> — this feature
        never asserts confidence on its own.
      </div>

      <h2 id="overview">What a mapping pass does</h2>
      <p>
        A pass runs once daily by default, again whenever an AWS or GitHub connection changes, and
        on demand from an organization admin. Every pass is read-only against both providers —
        never a write, never a remediation — and is itself recorded as a{' '}
        <span className="mono">MappingPass</span> row, so an operator can see when passes ran, what
        they cost, and what they covered without needing database access.
      </p>
      <div className="flow">
        <div className="flow-node">
          <div className="fl">AWS reads</div>
          <div className="fn">ECS clusters/services, ELB target groups</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">Score + attribute</div>
          <div className="fn">Match-quality heuristic, ≥0.9 to write</div>
        </div>
        <div className="flow-arrow">←</div>
        <div className="flow-node">
          <div className="fl">GitHub reads</div>
          <div className="fn">Repos, dependency manifests, code search</div>
        </div>
      </div>

      <h2 id="aws-reads">What it reads from AWS</h2>
      <p>
        Four read-only operations enumerate what is running: <span className="mono">
          ListClusters
        </span>{' '}
        and <span className="mono">ListServices</span> (ECS) discover running services;{' '}
        <span className="mono">DescribeLoadBalancers</span> and{' '}
        <span className="mono">DescribeTargetGroups</span> (ELBv2) discover routing edges, which
        are then matched by name against a discovered ECS service to infer a{' '}
        <em>routes-to</em> relationship. Every one of these is a <span className="mono">
          List*
        </span>{' '}
        or <span className="mono">Describe*</span> call — no mapping pass can ever create, modify,
        or delete anything in a customer's AWS account, verified structurally, not only by
        observed behavior.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>IAM action</th>
              <th>Used for</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <span className="mono">ecs:ListClusters</span>
              </td>
              <td>Enumerate clusters</td>
            </tr>
            <tr>
              <td>
                <span className="mono">ecs:ListServices</span>
              </td>
              <td>Enumerate running services per cluster</td>
            </tr>
            <tr>
              <td>
                <span className="mono">elasticloadbalancing:DescribeLoadBalancers</span>
              </td>
              <td>Discover load balancers</td>
            </tr>
            <tr>
              <td>
                <span className="mono">elasticloadbalancing:DescribeTargetGroups</span>
              </td>
              <td>Discover target groups, feeding the routing-relationship inference</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        <strong>Known gap, not silently narrowed:</strong> managed AWS data/messaging services
        (RDS, ElastiCache, SQS/SNS, S3, DynamoDB) and Lambda are not yet discovered — no read
        operation exists for them today. This is real follow-on work, not an oversight, and will
        widen this page's coverage table when it ships.
      </p>

      <h2 id="github-reads">What it reads from GitHub</h2>
      <p>
        No new GitHub operations were needed — the existing installation-repository listing, code
        search, and file-read operations already cover this: <span className="mono">
          listInstallationRepositories
        </span>{' '}
        enumerates what the installation can see; <span className="mono">searchCode</span> and{' '}
        <span className="mono">getFileContents</span> find and read dependency manifests (
        <span className="mono">package.json</span> today) and scan for recognizable vendor SDK
        imports and environment-variable references. A manifest entry is the strongest signal
        (a declared, intentional dependency); an import or env-var reference is weaker (it could
        be dead code) and is scored accordingly.
      </p>
      <p>
        A monorepo is never flattened into one service: a match is attributed to the nearest
        directory containing its own manifest file, so a repository with several independently
        deployable services is mapped as several elements, not one.
      </p>

      <h2 id="one-element-two-attestations">The same real thing, seen twice</h2>
      <p>
        When a GitHub repository's name confidently matches a service Landfall already derived
        from AWS (an exact or near-exact name match, the same threshold described below), the
        GitHub-side evidence is attached to that <em>same</em> element as a second attestation —
        never written as a second, duplicate element. An engineer reviewing the result sees one
        service with two independent pieces of evidence behind it.
      </p>

      <h2 id="confidence">The 0–1 match score, and why 90%</h2>
      <p>
        Every candidate is scored 0 to 1 before it is written: an exact, directly-observed AWS
        resource scores 1 (it isn't a guess — the resource genuinely exists); a GitHub name
        correlation or a target-group-to-service match uses a name-similarity score, where an
        exact case-insensitive match scores 1 and a weaker, substring match scores 0.5. Only a
        score at or above <strong>0.9</strong> is written; anything below that is recorded as a
        skipped, low-confidence observation instead of being asserted. This reuses the same
        cutoff value already shipped for the platform's one other example of this kind of
        inference (automatic repo-to-service mapping) — reused for plausibility, not because it
        is proven in advance to hit exactly 90% real-world precision on this feature's own
        evidence types. The actual bar is validated against a hand-verified reference topology,
        and the cutoff is raised if that measurement falls short.
      </p>

      <h2 id="multi-account">Multiple AWS accounts, multiple connections</h2>
      <p>
        An organization is not assumed to have exactly one AWS account or one GitHub
        installation. Every configured connection — and every declared AWS member account under a
        management-account connection — is read and budgeted independently, and every derived
        element's identity carries which connection (and account) it came from, so two accounts'
        identically-named services are never confused with one another.
      </p>

      <h2 id="currency">Keeping up with reality</h2>
      <p>
        A rescrape revises the map in place: an unchanged service is simply reconfirmed, a new one
        is added, and one that can no longer be found is recorded as{' '}
        <em>no longer observed</em> — never deleted automatically on a single pass, because a
        transient read failure and a genuine decommission look identical in one observation. A
        human's correction to any derived element always outranks a later rescrape's contradicting
        guess; the contradiction is raised as a conflict for a human to settle, never silently
        overwritten.
      </p>

      <h2 id="budget">Operational safety</h2>
      <p>
        Each connection gets its own budget — 500 provider calls per pass by default — checked
        before every read. Reaching it stops that connection's reads cleanly, keeps whatever was
        already found, and records what was skipped; it never continues unbounded and never
        discards partial results. A provider read failure degrades coverage for that one read
        alone and is reported, rather than failing the whole pass.
      </p>

      <h2 id="review">Reviewing and correcting what was inferred</h2>
      <p>
        An organization admin can trigger a pass on demand and inspect any pass's cost and
        coverage without database access. Every derived element's evidence — which provider,
        which read, what was actually seen — is available by id, so an engineer using the{' '}
        <a href="/integrations/architecture-map">Architecture map</a> viewer can always answer "why
        does Landfall think this?" without asking Landfall's own operators. That same viewer is
        also where an org uploads its own docs and diagrams by hand — the manual counterpart to
        everything on this page.
      </p>
    </div>
  );
}
