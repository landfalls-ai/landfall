import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function AutoMappingArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Architecture</div>
        <h1>Automatic architecture mapping</h1>
        <p className="lead">
          Once an organization connects its <strong>AWS</strong> account and its{' '}
          <strong>GitHub</strong> source control, Landfall derives an Architecture Map from what
          it can already read (services, the dependencies between them, and the external services
          they rely on) without a single uploaded document. This page is a{' '}
          <strong>transparency</strong> page, not a connection wizard: it explains what a mapping
          pass reads, what it infers, what additional permissions would improve it, and how to
          review or correct the result. Connecting AWS and GitHub is covered on their own setup
          pages: <a href="/integrations/aws">Connect AWS</a> and{' '}
          <a href="/integrations/github">Connect GitHub</a>.
        </p>

        <div className="callout tip">
          <span className="callout-label">Everything derived is marked inferred, not confirmed</span>
          Every element or relationship this pass writes carries an{' '}
          <span className="mono">unconfirmed</span> confidence state and names the exact provider
          read it came from. A person confirming it is the only way it becomes{' '}
          <span className="mono">established</span>; this feature never asserts confidence on its
          own.
        </div>

        <h2 id="overview">How it works</h2>
        <figure>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">AWS reads</div>
              <div className="fn">ECS clusters and services, ELB target groups</div>
            </div>
            <div className="flow-node">
              <div className="fl">GitHub reads</div>
              <div className="fn">repositories, package.json, code search</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node accent">
              <div className="fl">Score</div>
              <div className="fn">a match score from 0 to 1</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">0.9 or above</div>
              <div className="fn">written as unconfirmed</div>
            </div>
            <div className="flow-node">
              <div className="fl">Below 0.9</div>
              <div className="fn">recorded as skipped</div>
            </div>
          </div>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">A person confirms</div>
              <div className="fn">the element becomes established</div>
            </div>
            <div className="flow-node">
              <div className="fl">A rescrape misses it</div>
              <div className="fn">marked no longer observed, not deleted</div>
            </div>
            <div className="flow-node">
              <div className="fl">Budget</div>
              <div className="fn">500 provider calls per connection per pass</div>
            </div>
          </div>
          <figcaption>
            One mapping pass. Every AWS read is a List or Describe call, and every GitHub read is
            a listing, a search or a file read; nothing in either account changes.
          </figcaption>
        </figure>
        <p>
          A pass runs once daily by default, again whenever an AWS or GitHub connection changes,
          and on demand from an organization admin. Every pass is read-only against both
          providers, never a write or a remediation, and is recorded as a{' '}
          <span className="mono">MappingPass</span> row, so an operator can see when passes ran,
          what they cost, and what they covered without needing database access.
        </p>

        <h2 id="aws-reads">What it reads from AWS</h2>
        <p>
          Four read-only operations enumerate what is running:{' '}
          <span className="mono">ListClusters</span> and{' '}
          <span className="mono">ListServices</span> (ECS) discover running services;{' '}
          <span className="mono">DescribeLoadBalancers</span> and{' '}
          <span className="mono">DescribeTargetGroups</span> (ELBv2) discover routing edges, which
          are then matched by name against a discovered ECS service to infer a{' '}
          <em>routes-to</em> relationship. Every one of these is a{' '}
          <span className="mono">List*</span> or <span className="mono">Describe*</span> call. No
          mapping pass can create, modify or delete anything in a customer&apos;s AWS account,
          verified structurally, not only by observed behavior.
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
          The AWS connection wizard puts all four in an architecture-map group of permissions that
          it ticks by default. Unticking that group leaves this pass with nothing to read from AWS.
        </p>

        <h2 id="github-reads">What it reads from GitHub</h2>
        <p>
          No new GitHub operations were needed. The existing repository listing, code search and
          file-read operations already cover this:{' '}
          <span className="mono">listInstallationRepositories</span> enumerates what the
          installation can see; <span className="mono">searchCode</span> and{' '}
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
          When a GitHub repository&apos;s name confidently matches a service Landfall already
          derived from AWS (an exact or near-exact name match, the same threshold described below),
          the GitHub-side evidence is attached to that <em>same</em> element as a second
          attestation, never as a duplicate element. An engineer reviewing the result sees one
          service with two independent pieces of evidence behind it.
        </p>

        <h2 id="confidence">The match score from 0 to 1, and why 0.9</h2>
        <p>
          Every candidate is scored 0 to 1 before it is written: an exact, directly-observed AWS
          resource scores 1 (it isn&apos;t a guess: the resource genuinely exists); a GitHub name
          correlation or a target-group-to-service match uses a name-similarity score, where an
          exact case-insensitive match scores 1 and a weaker, substring match scores 0.5. Only a
          score at or above <strong>0.9</strong> is written; anything below that is recorded as a
          skipped, low-confidence observation instead of being asserted. This reuses the cutoff
          already shipped for automatic repo-to-service mapping. It was chosen because it is
          plausible, not because it is proven to hit 90% precision here. The actual bar is
          validated against a hand-verified reference topology, and the cutoff is raised if that
          measurement falls short.
        </p>

        <h2 id="multi-account">Multiple AWS accounts, multiple connections</h2>
        <p>
          An organization is not assumed to have exactly one AWS account or one GitHub
          installation. Every configured connection, and every declared member account under a
          management-account connection, is read and budgeted independently. Every derived
          element&apos;s identity carries which connection (and account) it came from, so two
          accounts&apos; identically-named services are never confused with one another.
        </p>

        <h2 id="currency">Keeping up with reality</h2>
        <p>
          A rescrape revises the map in place: an unchanged service is simply reconfirmed, a new
          one is added, and one that can no longer be found is recorded as no longer observed. It
          is never deleted on a single pass, because a transient read failure and a real
          decommission look identical in one observation. A human&apos;s correction to any derived
          element always outranks a later rescrape&apos;s contradicting guess; the contradiction
          is raised as a conflict for a human to settle, never silently overwritten.
        </p>
        <p>
          Incidents add to the same map. After an incident is resolved, the{' '}
          <a href="/architecture/org-memory">Company second brain</a>&apos;s learning pass writes
          the resources and dependencies the incident revealed as assumed from that incident, and
          for an element the map already holds it only adds the incident as evidence.
        </p>

        <h2 id="review">Where you see it: reviewing and correcting</h2>
        <ol className="steps">
          <li>
            <h3>Architecture (left menu) → Map</h3>
            <p>
              Each element row shows its type, its confidence (<span className="mono">unconfirmed</span>{' '}
              for what a pass derived, <span className="mono">established</span> once a person
              confirms it), how old it is, a <span className="mono">corrected</span> badge when a
              person has edited it, and a <span className="mono">from:</span> line naming the
              sources behind it. Open conflicts are listed above the elements.
            </p>
          </li>
          <li>
            <h3>Edit</h3>
            <p>
              An organization admin can correct an element&apos;s title and summary, or set its
              confidence to <span className="mono">established</span> to confirm it. A corrected
              element is never overwritten by a later pass.
            </p>
          </li>
          <li>
            <h3>Run a pass, read its cost and coverage</h3>
            <p>
              There is no screen for passes yet. An admin starts one with{' '}
              <span className="mono">POST /o/&lt;your-org&gt;/architecture/mapping-passes</span>,
              lists recent passes with a <span className="mono">GET</span> on the same address, and
              reads one pass, or the provider read behind one piece of evidence, by id under it.
            </p>
          </li>
          <li>
            <h3>Sources → Upload document</h3>
            <p>
              The same Architecture page is where an organization uploads its own docs and
              diagrams by hand, the manual counterpart to this page. See{' '}
              <a href="/integrations/architecture-map">Architecture map</a>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Architecture map · Sources · Upload document</div>
                </div>
                <img
                  src="/images/architecture-map/upload-dialog.jpg"
                  alt="The Upload an architecture document dialog. Its description reads: A topology diagram, a README, an infra doc: text, Markdown, PDF, or an image. It's redacted for secrets before anything is stored, then read into the map. Below are a Document file picker with no file chosen, a Domain select set to Infrastructure, and Cancel and Upload buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Uploading a document by hand. What a pass derives and what you upload end up in the
                same map, each element naming its sources.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="budget">Operational safety</h2>
        <p>
          Each connection gets its own budget (500 provider calls per pass by default), checked
          before every read. Reaching it stops that connection&apos;s reads cleanly, keeps whatever
          was already found, and records what was skipped; it never continues unbounded and never
          discards partial results. A provider read failure degrades coverage for that one read
          alone and is reported, rather than failing the whole pass.
        </p>

        <h2 id="agents">What an agent sees</h2>
        <p>
          Beacon reads the map through the same <span className="mono">query_org_memory</span>{' '}
          call it uses for the second brain, where architecture elements come back beside lessons.
          A component a person pins to an incident goes further: its dependencies and its
          confirmed repository mapping reach the investigation directly. See{' '}
          <a href="/architecture/investigation-context#component">What the investigation knows</a>.
        </p>

        <h2 id="why">Why it is built this way</h2>
        <p>
          A map nobody has to write is only useful if a reader can tell what was observed from
          what was guessed. So every derived element starts unconfirmed, names the read it came
          from, and waits for a person to establish it; a single missed observation never deletes
          anything; and a person&apos;s correction always outranks the next pass.
        </p>

        <h2 id="not-yet">What is not here yet</h2>
        <ul>
          <li>
            Managed AWS data and messaging services (RDS, ElastiCache, SQS, SNS, S3, DynamoDB) and
            Lambda are not discovered yet, because no read operation exists for them today.
          </li>
          <li>
            GitHub dependency manifests are read for <span className="mono">package.json</span>{' '}
            only.
          </li>
          <li>A screen for mapping passes. Today they are the admin API above.</li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
