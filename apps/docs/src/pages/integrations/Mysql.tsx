import React from 'react';

// specs/20261003-030000-mysql-signals (integration DoD item 1): the setup guide for the
// Landfall MySQL agent, a standalone product installed next to the databases it reads.
// Screenshots are from a real run (the agent in Docker against MySQL 8.4), token masked.
function Shot({ src, alt, url, caption }: { src: string; alt: string; url: string; caption?: string }): React.ReactElement {
  return (
    <figure>
      <div className="browser-frame">
        <div className="browser-chrome">
          <div className="dot3" />
          <div className="dot3" />
          <div className="dot3" />
          <div className="url">{url}</div>
        </div>
        <img src={src} alt={alt} />
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export function MysqlDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry · Agent</div>
      <h1>Connecting MySQL to Landfall</h1>
      <p className="lead">
        The Landfall MySQL agent is a small program you run next to your databases. It dials out to
        Landfall, reads each database with a read-only user whose password never leaves your network,
        and answers questions only for an incident the database is part of: what changed in the
        schema, which errors spiked, which statements did the work, who waits on whom.
      </p>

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

      <h2>How it works</h2>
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

      <h2>What you'll need</h2>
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
        <li>An admin on your Landfall organization, for <span className="mono">Integrations → MySQL</span>.</li>
      </ul>

      <h2>1. Add the agent in Landfall</h2>
      <p>
        Open <span className="mono">Integrations</span>, choose <strong>MySQL</strong>, name the agent (for
        example <span className="mono">orders-prod</span>) and click <strong>Add agent</strong>. Landfall
        mints its token and shows three things: the database user to create, a{' '}
        <span className="mono">docker run</span> command and a <span className="mono">helm install</span>{' '}
        command. The token is shown once.
      </p>
      <Shot
        src="/images/mysql/run-command.png"
        alt="The MySQL agents pane after adding orders-prod-eu: the database user SQL, the docker run command and the helm install command, the token masked."
        url="app.landfalls.ai · Integrations · MySQL"
        caption="The token in this picture is masked. Yours appears once, in full."
      />

      <h2>2. Create the agent's user on each database</h2>
      <pre className="mono">{`CREATE USER 'landfall'@'%' IDENTIFIED BY '<password>'
  REQUIRE SSL WITH MAX_USER_CONNECTIONS 10;
GRANT PROCESS, REPLICATION CLIENT, REFERENCES ON *.* TO 'landfall'@'%';
GRANT SELECT ON performance_schema.* TO 'landfall'@'%';
GRANT SELECT, EXECUTE ON sys.* TO 'landfall'@'%';

-- Optional, per migration history table, so applied migrations show with their time:
GRANT SELECT ON shop.flyway_schema_history TO 'landfall'@'%';`}</pre>
      <p>
        <span className="mono">REFERENCES</span> lets the agent see every table's columns and indexes
        without reading a row. The agent holds up to six connections per database. To remove its access,{' '}
        <span className="mono">DROP USER 'landfall'@'%'</span>.
      </p>

      <h2>3. Run the agent</h2>
      <h3>With Docker, one database</h3>
      <pre className="mono">{`docker run -d --name landfall-mysql-agent --restart unless-stopped \\
  -v landfall-mysql-agent:/var/lib/landfall \\
  -e LANDFALL_API_URL=https://api.landfalls.ai \\
  -e LANDFALL_CONNECTION_ID=orders-prod \\
  -e LANDFALL_TOKEN=lfa_... \\
  -e LANDFALL_MYSQL_NAME=orders-prod \\
  -e LANDFALL_MYSQL_ENDPOINT=orders.abc123.eu-west-1.rds.amazonaws.com:3306 \\
  -e LANDFALL_MYSQL_PASSWORD=<the landfall user's password> \\
  -e LANDFALL_MYSQL_TLS=required \\
  public.ecr.aws/r9i3z7v6/landfall-mysql-agent:0.1.0`}</pre>
      <p>
        The volume keeps the agent id the token binds to, so a replaced container reconnects as the same
        agent. For several databases (a primary and its replica, say), set{' '}
        <span className="mono">LANDFALL_MYSQL_TARGETS</span> to a JSON list of{' '}
        <span className="mono">{'{"name","endpoint","tls","role"}'}</span> and give each password as{' '}
        <span className="mono">LANDFALL_MYSQL_PASSWORD_&lt;NAME&gt;</span>.
      </p>
      <h3>With Kubernetes</h3>
      <pre className="mono">{`helm install landfall-mysql-agent oci://public.ecr.aws/r9i3z7v6/charts/landfall-mysql-agent \\
  --namespace landfall --create-namespace \\
  --set landfall.apiUrl=https://api.landfalls.ai \\
  --set landfall.connectionId=orders-prod \\
  --set token=lfa_... \\
  --set mysql.name=orders-prod \\
  --set mysql.endpoint=<host:3306> \\
  --set mysql.password=<the landfall user's password> \\
  --set mysql.tls=required`}</pre>
      <p>
        The chart keeps the token, the agent id and each password in one Secret (or use{' '}
        <span className="mono">existingSecret</span>), gives the agent no Kubernetes permissions, and lists
        several databases under <span className="mono">mysql.targets</span>.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>TLS setting</th><th>When</th></tr>
          </thead>
          <tbody>
            <tr><td className="mono">required</td><td>Verify the server's certificate. For RDS, mount the region's CA bundle and set <span className="mono">LANDFALL_MYSQL_CA_FILE</span></td></tr>
            <tr><td className="mono">skip-verify</td><td>Encrypt without verifying, for a self-signed server</td></tr>
          </tbody>
        </table>
      </div>

      <h2>4. Watch it connect</h2>
      <p>
        Within a minute the agent reads <strong>Connected</strong>, and each database shows its own state
        from the agent's heartbeat: Connected, Sign-in refused (check the password and the user's host),
        Unreachable, or Degraded with the reason (for example{' '}
        <span className="mono">performance_schema is off</span>, or an extra grant).
      </p>
      <Shot
        src="/images/mysql/agent-connected.png"
        alt="The MySQL agents pane: agent orders prod Connected, agent 0.1.0, database orders-prod Connected, the token bound to the agent."
        url="app.landfalls.ai · Integrations · MySQL"
      />

      <h2>5. Add the databases to an investigation</h2>
      <p>
        In a room, a person adds the MySQL agent. From then on Beacon and every agent in the room can read
        its databases for this incident, and the room's widgets can chart them; taking it out stops that at
        once.
      </p>
      <Shot
        src="/images/mysql/room-card.png"
        alt="A room with two rows: MySQL orders prod is part of this investigation, and Cluster orbstack is part of this investigation, each added by a person with a Remove control."
        url="app.landfalls.ai · war room"
      />

      <h2>What agents in the room can read</h2>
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
        On a real run, a migration that dropped <span className="mono">orders.legacy_price</span> while the
        app still read it showed up as all four pieces at once: the dropped column between two snapshots,
        Flyway's V2 with its time, a spike of 1054 errors, and the app's own statement leading the errors
        ranking. The <span className="mono">ALTER</span> waiting behind a long transaction showed as a
        metadata lock wait.
      </p>

      <h2>Opening incidents from MySQL</h2>
      <p>
        Not yet. The agent answers questions for incidents that already exist. Open incidents from the
        alerts you already have and add the database to the room.
      </p>

      <h2>Troubleshooting</h2>
      <ul>
        <li>
          <span className="mono">docker logs landfall-mysql-agent</span>. A database that refuses the user
          shows as Sign-in refused in Landfall; one the agent cannot reach shows the network error.
        </li>
        <li>
          Over-privileged: the agent names the extra grant in the database's state. Revoke it; the agent
          reads again within the hour, or at its next restart.
        </li>
        <li>
          The agent's own reads are left out of the error counts it reports: on MySQL 8, scanning{' '}
          <span className="mono">information_schema</span> without data-dictionary access raises an internal
          error the server would otherwise count.
        </li>
      </ul>
      <p>
        How the agents fit with every other integration is on{' '}
        <a href="/architecture/integrations#agents">Integrations architecture</a>.
      </p>
    </div>
  );
}
