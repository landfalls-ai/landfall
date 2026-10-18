import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

// specs/20261003-030000-mysql-signals (integration DoD item 1): the setup guide for the
// Landfall MySQL agent, a standalone product installed next to the databases it reads. The
// commands match core-api's cluster-agents/agent-token.ts and the panel's MYSQL_USER_SQL; the
// settings, chart values and grants come from the agent's own repository
// (landfalls-ai/landfall-mysql-agent). Screenshots are from a test run with token details blurred.
export function MysqlDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting MySQL to Landfall</h1>
        <p className="lead">
          The Landfall MySQL agent is a small program you run next to your databases. It dials out to
          Landfall, reads each database with a read-only user whose password never leaves your network,
          and answers questions only for an incident the database is part of.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> an agent token Landfall mints for the agent, plus a read-only
            MySQL user you create on each database. The user's password stays with the agent.
          </li>
          <li>
            <strong>As a trigger:</strong> not yet. See <a href="#trigger">Opening incidents from MySQL</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Agent beside your databases</div>
            <div className="fn">docker run, or its own Helm chart</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">a job on this agent's queue</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Room</div>
            <div className="fn">Beacon, your agents, widgets</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <ul>
          <li>
            <strong>Outbound only.</strong> Landfall never connects to a database. The agent holds a long
            poll on its own job queue in Landfall, runs each read it is given, and posts the answer back.
          </li>
          <li>
            <strong>Quiet until involved.</strong> A database is read only for an incident it is part of.
            Until then the agent keeps its snapshots in its own memory and sends nothing.
          </li>
          <li>
            <strong>No rows, no statement text.</strong> The agent reads metadata and{' '}
            <span className="mono">performance_schema</span> summaries only. Statements appear as MySQL's
            normalized digests, with literals already replaced by <span className="mono">?</span>. It never
            reads a table row, statement samples, lock data, column defaults or comments.
          </li>
          <li>
            <strong>Read-only, checked.</strong> Every hour the agent reads its user's grants. If the user
            holds anything beyond the published set, the database reads as degraded, naming the extra
            grant, and the agent refuses to read it.
          </li>
          <li>
            <strong>Standard parts.</strong> The agent is an OpenTelemetry Collector distribution: the
            upstream MySQL receiver and SQL query receiver do the collecting.
          </li>
        </ul>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            MySQL 8.0 or later (RDS for MySQL, Aurora MySQL, or your own) with{' '}
            <span className="mono">performance_schema</span> on. On RDS it is a parameter-group setting, and
            the micro and small burstable classes cannot run it.
          </li>
          <li>
            Somewhere to run a container that can reach the database and{' '}
            <span className="mono">api.landfalls.ai</span> over HTTPS: a VM, a container service, or any
            Kubernetes cluster.
          </li>
          <li>An administrator on each database, to create the agent's user.</li>
          <li>An admin on your Landfall organization.</li>
        </ul>

        <h2 id="connect">1. Add the agent in Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → MySQL → Add agent</h3>
            <p>
              In the left menu, open <strong>Integrations</strong> and choose <strong>MySQL</strong> under
              Context sources. Under <strong>Agent name</strong>, type the name the room will use (for
              example <span className="mono">orders-prod</span>) and click <strong>Add agent</strong>.
              Landfall mints the agent's token and shows three things under Run the agent: the database
              user to create, a <span className="mono">docker run</span> command and a{' '}
              <span className="mono">helm install</span> command. Copy what you need now. The token is
              shown once. Then click <strong>I have copied it</strong>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · MySQL</div>
                </div>
                <img
                  src="/images/mysql/run-command.png"
                  alt="The MySQL agents panel right after adding orders-prod-eu, reading 1 of 2 connected: Run the agent with the database user SQL, a Docker command and an Or Kubernetes helm command, each with a Copy button, and I have copied it."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Taken against a local test server, so the API address and the token are blurred, and the
                commands carry an allow-insecure line that a connection to Landfall over HTTPS does not
                need. The agent names are examples.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="database-user">2. Create the agent's user on each database</h2>
        <CodeBlock title="SQL">
          {`CREATE USER 'landfall'@'%' IDENTIFIED BY '<password>'
  REQUIRE SSL WITH MAX_USER_CONNECTIONS 10;
GRANT PROCESS, REPLICATION CLIENT, REFERENCES ON *.* TO 'landfall'@'%';
GRANT SELECT ON performance_schema.* TO 'landfall'@'%';
GRANT SELECT, EXECUTE ON sys.* TO 'landfall'@'%';

-- Optional, per migration history table, so applied migrations show with their time:
GRANT SELECT ON shop.flyway_schema_history TO 'landfall'@'%';`}
        </CodeBlock>
        <p>
          <span className="mono">REFERENCES</span> lets the agent see every table's columns and indexes
          without reading a row. Pick the password yourself; Landfall never sees it.
        </p>

        <h2 id="run">3. Run the agent</h2>
        <h3>With Docker, one database</h3>
        <CodeBlock title="Terminal">
          {`docker run -d --name landfall-mysql-agent --restart unless-stopped \\
  -v landfall-mysql-agent:/var/lib/landfall \\
  -e LANDFALL_API_URL=https://api.landfalls.ai \\
  -e LANDFALL_CONNECTION_ID=orders-prod \\
  -e LANDFALL_TOKEN=lfa_... \\
  -e LANDFALL_AGENT_NAME='orders-prod' \\
  -e LANDFALL_MYSQL_NAME=orders-prod \\
  -e LANDFALL_MYSQL_ENDPOINT=orders.abc123.eu-west-1.rds.amazonaws.com:3306 \\
  -e LANDFALL_MYSQL_PASSWORD=<the landfall user's password> \\
  -e LANDFALL_MYSQL_TLS=required \\
  public.ecr.aws/r9i3z7v6/landfall-mysql-agent:0.1.0`}
        </CodeBlock>
        <p>
          The volume keeps the agent id the token binds to, so a replaced container reconnects as the same
          agent. For several databases (a primary and its replica, say), set{' '}
          <span className="mono">LANDFALL_MYSQL_TARGETS</span> to a JSON list of{' '}
          <span className="mono">{'{"name","endpoint","tls","role"}'}</span> and give each password as{' '}
          <span className="mono">LANDFALL_MYSQL_PASSWORD_&lt;NAME&gt;</span> (upper case, dashes as
          underscores).
        </p>
        <h3>With Kubernetes</h3>
        <CodeBlock title="Terminal">
          {`helm install landfall-mysql-agent oci://public.ecr.aws/r9i3z7v6/charts/landfall-mysql-agent \\
  --namespace landfall --create-namespace \\
  --set landfall.apiUrl=https://api.landfalls.ai \\
  --set landfall.connectionId=orders-prod \\
  --set token=lfa_... \\
  --set mysql.name=orders-prod \\
  --set mysql.endpoint=<host:3306> \\
  --set mysql.password=<the landfall user's password> \\
  --set mysql.tls=required`}
        </CodeBlock>
        <p>
          The chart keeps the token, the agent id and each password in one Secret (or use{' '}
          <span className="mono">existingSecret</span>), gives the agent no Kubernetes permissions, and lists
          several databases under <span className="mono">mysql.targets</span>.
        </p>

        <h2 id="watch">4. Watch it connect</h2>
        <p>
          Within a minute the agent reads <strong>Connected</strong> in the same panel, and each database
          shows its own state from the agent's heartbeat: Connected, Sign-in refused, Unreachable, or
          Degraded with the reason.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · Integrations · MySQL</div>
            </div>
            <img
              src="/images/mysql/agent-connected.png"
              alt="The MySQL agents panel reading 1 of 1 connected: the agent orders prod Connected, last heard from 3 s ago, agent 0.1.0, with its database orders-prod Connected, the token ending and the agent it is bound to, and Rotate token, Revoke token, Re-bind to a new agent and Remove."
              loading="lazy"
            />
          </div>
          <figcaption>
            A test agent with one database. The token ending and the agent it is bound to are example
            values.
          </figcaption>
        </figure>

        <h2 id="result">What it looks like</h2>
        <p>
          Once a person adds the agent to an incident, the room's chat shows a card saying MySQL{' '}
          <em>name</em> is part of this investigation, with a <strong>Remove from investigation</strong>{' '}
          button. On a real run, a migration that dropped <span className="mono">orders.legacy_price</span>{' '}
          while the app still read it showed up as four pieces at once: the dropped column between two
          snapshots, Flyway's V2 with its time, a spike of 1054 errors, and the app's own statement leading
          the errors ranking. The <span className="mono">ALTER</span> waiting behind a long transaction
          showed as a metadata lock wait.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · War room</div>
            </div>
            <img
              src="/images/mysql/room-card.png"
              alt="A war room's chat: Sam Rivera declared the incident checkout 500s: Unknown column in orders at SEV2, then two rows from Sam Rivera, MySQL orders prod is part of this investigation and Cluster staging-us is part of this investigation, each with a Remove from investigation button."
              loading="lazy"
            />
          </div>
          <figcaption>
            A test room with both agents added. The MySQL card adds that agents can read its databases for
            this incident only, never a table row. The author is a test account.
          </figcaption>
        </figure>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          A database answers only for an incident its agent is part of. The room has no control for adding
          one yet. A member of the organization adds the agent with one call to Landfall's API, using a
          personal API key from <a href="/administration#api-keys">Your settings → API keys</a>. The
          connection id is the <span className="mono">LANDFALL_CONNECTION_ID</span> value in the run
          command. An agent's own session is refused.
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST https://api.landfalls.ai/o/<your-org>/incidents/<incident id>/agents/mysql/<connection id>/involve \\
  -H "Authorization: Bearer lf_key_..."`}
        </CodeBlock>
        <p>
          An agent cannot be added to a resolved incident, and adding one twice is refused. Remove from
          investigation on the room's card takes it out at once.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Operation</th><th>What comes back</th></tr>
            </thead>
            <tbody>
              <tr><td className="mono">mysql.schema_changes</td><td>Tables created, altered or dropped, columns and indexes before and after, from 60 s snapshots, plus rows applied in Flyway, Liquibase, Prisma, Django, Atlas, Knex or goose history tables</td></tr>
              <tr><td className="mono">mysql.error_spikes</td><td>Errors raised over the window by number, for example 1054 "Unknown column", with a 30 s series</td></tr>
              <tr><td className="mono">mysql.top_statements</td><td>The statements that did the most work, as digests: calls, time, errors, rows examined</td></tr>
              <tr><td className="mono">mysql.lock_waits</td><td>Who waits on whom now: row locks and metadata locks, with the statements on both sides</td></tr>
              <tr><td className="mono">mysql.sessions</td><td>Active sessions: user, host, database, state, seconds running, statement</td></tr>
              <tr><td className="mono">mysql.describe_table</td><td>One table's columns and indexes, now</td></tr>
              <tr><td className="mono">mysql.status</td><td>The server's own metrics: threads, connections, operations, row locks, buffer pool</td></tr>
              <tr><td className="mono">mysql.replication</td><td>A replica's threads, lag and last errors</td></tr>
            </tbody>
          </table>
        </div>
        <p>
          These operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and <span className="mono">query_signals</span>.
          How the agents fit with every other integration is on{' '}
          <a href="/architecture/integrations#agents">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from MySQL</h2>
        <p>
          Not yet. The agent answers questions for incidents that already exist. Open incidents from the
          alerts you already have, for example through <a href="/triggering/alertmanager">Alertmanager</a>{' '}
          or the other pages under Triggering integrations, and add the database's agent to the incident.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Still waiting for the agent?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              Read the agent's log with <span className="mono">docker logs landfall-mysql-agent</span>.
            </li>
            <li>
              The agent needs outbound HTTPS to <span className="mono">api.landfalls.ai</span>. Egress through
              a proxy goes in <span className="mono">proxy.httpsProxy</span> on the chart.
            </li>
            <li>
              A token binds to the agent id the agent first registers with. A new container without the
              volume gets a new id; click <strong>Re-bind to a new agent</strong>.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              The agent is not part of this incident. Beacon's read then fails with{' '}
              <span className="mono">this database is not part of this investigation. A person in the room can add it.</span>
            </li>
            <li>
              Sign-in refused: check the password and the user's host in{' '}
              <span className="mono">'landfall'@'%'</span>.
            </li>
            <li>
              Degraded, over-privileged: the database's state names the extra grant. Revoke it; the agent
              reads the grants again within the hour, or at its next restart.
            </li>
            <li>
              Degraded with <span className="mono">performance_schema</span> off: the agent still reports schema
              changes, and says per database why the rest is unavailable.
            </li>
          </ul>
        </div>
        <p>
          The agent's own reads are left out of the error counts it reports: on MySQL 8, scanning{' '}
          <span className="mono">information_schema</span> without data-dictionary access raises an internal
          error the server would otherwise count.
        </p>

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
                <td><span className="mono">Integrations → Context sources → MySQL</span>, field <strong>Agent name</strong>, button <strong>Add agent</strong></td>
              </tr>
              <tr>
                <td>Image</td>
                <td><span className="mono">public.ecr.aws/r9i3z7v6/landfall-mysql-agent:0.1.0</span></td>
              </tr>
              <tr>
                <td>Chart</td>
                <td><span className="mono">oci://public.ecr.aws/r9i3z7v6/charts/landfall-mysql-agent</span>, release <span className="mono">landfall-mysql-agent</span></td>
              </tr>
              <tr>
                <td>Agent settings</td>
                <td>
                  <span className="mono">LANDFALL_API_URL</span> (https only), <span className="mono">LANDFALL_CONNECTION_ID</span>,{' '}
                  <span className="mono">LANDFALL_TOKEN</span>, <span className="mono">LANDFALL_AGENT_NAME</span>
                </td>
              </tr>
              <tr>
                <td>Database settings</td>
                <td>
                  <span className="mono">LANDFALL_MYSQL_NAME</span> (default <span className="mono">mysql</span>),{' '}
                  <span className="mono">LANDFALL_MYSQL_ENDPOINT</span> (<span className="mono">host:port</span>),{' '}
                  <span className="mono">LANDFALL_MYSQL_USERNAME</span> (default <span className="mono">landfall</span>),{' '}
                  <span className="mono">LANDFALL_MYSQL_PASSWORD</span>, <span className="mono">LANDFALL_MYSQL_TLS</span>,{' '}
                  <span className="mono">LANDFALL_MYSQL_CA_FILE</span>, <span className="mono">LANDFALL_MYSQL_ROLE</span>{' '}
                  (<span className="mono">primary</span> or <span className="mono">replica</span>),{' '}
                  <span className="mono">LANDFALL_MYSQL_TARGETS</span>. The chart takes the same as{' '}
                  <span className="mono">mysql.name</span>, <span className="mono">mysql.endpoint</span>,{' '}
                  <span className="mono">mysql.username</span>,{' '}
                  <span className="mono">mysql.password</span>, <span className="mono">mysql.tls</span>,{' '}
                  <span className="mono">mysql.caFile</span>, <span className="mono">mysql.role</span> and{' '}
                  <span className="mono">mysql.targets</span>
                </td>
              </tr>
              <tr>
                <td>TLS</td>
                <td>
                  <span className="mono">required</span> (the default) verifies the server's certificate; for RDS,
                  mount the region's CA bundle and set <span className="mono">LANDFALL_MYSQL_CA_FILE</span>.{' '}
                  <span className="mono">skip-verify</span> encrypts without verifying, for a self-signed server.
                  With a private CA such as RDS's, the snapshot connection encrypts without verifying the
                  certificate, because the upstream SQL query receiver cannot take a CA file. The agent's own
                  reads and the MySQL receiver verify against the CA file
                </td>
              </tr>
              <tr>
                <td>Grants</td>
                <td>
                  <span className="mono">PROCESS</span>, <span className="mono">REPLICATION CLIENT</span>,{' '}
                  <span className="mono">REFERENCES</span> on <span className="mono">*.*</span>;{' '}
                  <span className="mono">SELECT</span> on <span className="mono">performance_schema.*</span>;{' '}
                  <span className="mono">SELECT, EXECUTE</span> on <span className="mono">sys.*</span>; optionally{' '}
                  <span className="mono">SELECT</span> on migration history tables. Checked every hour
                </td>
              </tr>
              <tr>
                <td>Connections</td>
                <td>Up to six per database, inside the user's limit of 10</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>The eight <span className="mono">mysql.*</span> operations above</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only. Landfall writes nothing to a database and never holds its password</td>
              </tr>
              <tr>
                <td>Token</td>
                <td>
                  <span className="mono">lfa_</span> followed by 40 characters, shown once. Landfall stores only
                  its SHA-256 hash. It binds to the agent id kept in the agent's volume or Secret
                </td>
              </tr>
              <tr>
                <td>Rotate</td>
                <td><strong>Rotate token</strong> mints a new token; the old one keeps working for 24 hours</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  <strong>Revoke token</strong> refuses the agent at its next call. To remove its access to a
                  database, <span className="mono">DROP USER 'landfall'@'%'</span>
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>None yet</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
