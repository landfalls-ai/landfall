import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function SentryDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Sentry to Landfall</h1>
        <p className="lead">
          Connect Sentry so Beacon, the room&apos;s AI agent, can read your issues and their error
          events during an investigation.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> a Sentry Internal Integration token, pasted into Landfall.
          </li>
          <li>
            <strong>As a trigger:</strong> your organization&apos;s trigger ingest token; see{' '}
            <a href="#trigger">Opening incidents from Sentry</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Sentry</div>
            <div className="fn">Internal Integration token</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Context sources</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>
            A Sentry account that can create an Internal Integration, and your organization&apos;s
            slug, shown in the URL after sign-in (for example{' '}
            <span className="mono">sentry.io/organizations/&lt;org-slug&gt;/</span>).
          </li>
          <li>An admin on your Landfall organization, to save the connection.</li>
          <li>
            If you host Sentry yourself, your instance&apos;s base URL. Landfall calls the same{' '}
            <span className="mono">/api/0/…</span> API on any origin.
          </li>
        </ul>

        <h2 id="create-token">1. Create an Internal Integration token in Sentry</h2>
        <p>
          Landfall only reads from Sentry. An Internal Integration&apos;s token is the narrowest
          option, tied to one integration you create and name.
        </p>
        <ol className="steps">
          <li>
            <h3>Sentry → Settings → Developer Settings</h3>
            <p>
              Create an Internal Integration and name it something you will recognize later, for
              example{' '}
              <span className="mono">landfall-integration</span>. Under permissions, set{' '}
              <strong>Issue &amp; Event</strong> to <span className="mono">Read</span> and{' '}
              <strong>Organization</strong> to <span className="mono">Read</span>. Nothing else is
              needed. Every call Landfall makes to Sentry is a read, so it never resolves, assigns or
              changes an issue.
            </p>
          </li>
          <li>
            <h3>Save, then copy the token</h3>
            <p>
              When you save, Sentry creates the integration&apos;s auth token. Copy it now; you paste
              it into Landfall in the next step. You can create more tokens or revoke one later under
              Settings → Developer Settings → your Internal Integration.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Sentry</h3>
            <p>
              Fill in <strong>Auth token</strong> and <strong>Organization slug</strong>. Two fields
              are optional: <strong>Default project slug</strong>, used when a read names no project,
              and <strong>API base override</strong>, which you leave blank for Sentry Cloud and set
              only for a self-hosted Sentry.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Sentry</div>
                </div>
                <img
                  src="/images/sentry/connect-panel.jpg"
                  alt="Landfall's Sentry panel, Not connected, with the Auth token shown as dots, Organization slug acme, Default project slug web and an empty API base override."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Sentry panel filled in, before Test connection: the auth token is masked,
                the organization slug is <span className="mono">acme</span> and the default project is{' '}
                <span className="mono">web</span>. The panel still reads Not connected. The token in
                this picture is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls Sentry&apos;s organization details API with the token. When the token
              works and the slug is right, the panel shows <strong>connected</strong> and the line:
            </p>
            <p className="mono">Sentry organization &quot;&lt;slug&gt;&quot; verified</p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Saving runs the same check again, and a token Sentry refuses is never saved. The token
              goes to Landfall&apos;s secrets store and is never shown again. The Sentry tile now
              reads <strong>Configured</strong>.
            </p>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          With Sentry configured, Beacon can list a project&apos;s unresolved issues and read an
          issue&apos;s events during an investigation. Each read through the signal catalog is
          recorded in your organization&apos;s audit log.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Operation</th>
                <th>What comes back</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">listIssues</td>
                <td>
                  A project&apos;s issues, by default <span className="mono">is:unresolved</span>, with
                  optional search, sort and time period. Uses the default project slug when the read
                  names no project.
                </td>
              </tr>
              <tr>
                <td className="mono">listIssueEvents</td>
                <td>
                  An issue&apos;s error events: stack traces, tags and breadcrumbs, not performance or
                  tracing data. With <span className="mono">full=true</span> it returns the complete
                  event payload, which can include request and user context.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Both return Sentry&apos;s response exactly as Sentry sends it, never filtered. These
          operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and <span className="mono">query_signals</span>.
          See <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Sentry</h2>
        <p>
          A Sentry issue alert can also open a war room, through Landfall&apos;s shared trigger
          endpoint and your organization&apos;s ingest token. Sentry&apos;s webhook cannot add that
          token by itself, so read the setup before you rely on it. See{' '}
          <a href="/triggering/sentry">Opening a war room from a Sentry alert</a>. Reading and
          triggering are independent.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              <span className="mono">Sentry organization &quot;&lt;slug&gt;&quot; not found (404)</span>:
              the organization slug does not match the one in your Sentry URL. A typo is the most
              common cause.
            </li>
            <li>
              <span className="mono">Sentry auth token rejected (401)</span>: the token is wrong, was
              revoked, or the Internal Integration was removed since you copied it.
            </li>
            <li>
              <span className="mono">Sentry auth token lacks required scope (403)</span>: the token
              needs <span className="mono">Read</span> on <strong>Organization</strong> at minimum.
            </li>
            <li>
              Self-hosted Sentry: the API base override should be the origin only. Landfall adds{' '}
              <span className="mono">/api/0/…</span> itself.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              The test only checks organization access. If the token lacks{' '}
              <span className="mono">Issue &amp; Event: Read</span>, issue and event reads fail with
              a permission error even though the tile reads Configured. Add the permission to the
              Internal Integration in Sentry.
            </li>
            <li>
              <span className="mono">listIssues</span> needs a project. Set a default project slug,
              or name the project when you ask Beacon.
            </li>
          </ul>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Panel</td>
                <td>Integrations → Context sources → Sentry</td>
              </tr>
              <tr>
                <td>Auth token</td>
                <td>
                  Required. A Sentry Internal Integration token or Organization Auth Token, sent as{' '}
                  <span className="mono">Authorization: Bearer</span>
                </td>
              </tr>
              <tr>
                <td>Organization slug</td>
                <td>Required. Your Sentry organization&apos;s slug, from the URL after sign-in</td>
              </tr>
              <tr>
                <td>Default project slug</td>
                <td>Optional. Used when a read names no project</td>
              </tr>
              <tr>
                <td>API base override</td>
                <td>Optional. Blank for Sentry Cloud (<span className="mono">sentry.io</span>); set only for a self-hosted Sentry</td>
              </tr>
              <tr>
                <td>Permissions</td>
                <td>
                  Issue &amp; Event: Read and Organization: Read (<span className="mono">event:read</span>{' '}
                  and <span className="mono">org:read</span>)
                </td>
              </tr>
              <tr>
                <td>Verified with</td>
                <td>
                  <span className="mono">GET /api/0/organizations/&lt;slug&gt;/?detailed=0</span>, on
                  Test connection and again on Save
                </td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">listIssues</span>, <span className="mono">listIssueEvents</span>
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only. Landfall makes only GET calls to Sentry.</td>
              </tr>
              <tr>
                <td>Secret storage</td>
                <td>Landfall&apos;s secrets store, never a database column, and never shown back</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>Revoke the token in Sentry under Settings → Developer Settings → your Internal Integration</td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST {API_URL}/triggers</span> with the ingest token; see{' '}
                  <a href="/triggering/sentry">the triggering page</a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
