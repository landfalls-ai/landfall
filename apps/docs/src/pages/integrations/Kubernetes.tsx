import React from 'react';

// specs/20261003-020000-k8s-cluster-agent (integration DoD item 1): the setup guide for the
// Landfall Kubernetes agent. Screenshots are from a real run against a local cluster, with the
// token masked; the install command in them names the public API.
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

export function KubernetesDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry · Agent</div>
      <h1>Connecting a Kubernetes cluster to Landfall</h1>
      <p className="lead">
        The Landfall Kubernetes agent runs inside your cluster and dials out to Landfall. Landfall
        never connects to your cluster, so nothing in it has to be reachable from the internet.
        The agent sends nothing about your workloads until an incident involves the cluster, and
        then only answers a fixed list of read-only questions.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Agent in your cluster</div>
          <div className="fn">heartbeat every 30 s, long poll</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">a job on this cluster's queue</div>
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
          <strong>Outbound only.</strong> The agent opens HTTPS connections to Landfall and holds a
          long poll on its own job queue. A read in an incident becomes a job on that queue; the
          agent runs it and posts the answer back, usually within a tenth of a second.
        </li>
        <li>
          <strong>Quiet until involved.</strong> A cluster is read only for an incident it is part
          of. A person adds it to the room, and anyone can take it out again. Outside an incident,
          including for widgets on a dashboard, a cluster answers nothing.
        </li>
        <li>
          <strong>Read-only by construction.</strong> The agent's Kubernetes role grants{' '}
          <span className="mono">get</span> and <span className="mono">list</span> only, never
          Secrets or ConfigMaps. Every object is stripped (managed fields, the last-applied
          annotation, environment variable values, annotations outside an allow-list) and every
          string is redacted before it is sent.
        </li>
        <li>
          <strong>Standard parts.</strong> The agent is an OpenTelemetry Collector distribution built
          from upstream receivers. Landfall's own code is the extension that speaks to Landfall and
          answers reads.
        </li>
      </ul>

      <h2>What you'll need</h2>
      <ul>
        <li>Kubernetes 1.27 or later, and Helm 3.</li>
        <li>Outbound HTTPS from the cluster to <span className="mono">api.landfalls.ai</span>.</li>
        <li>
          An admin on your Landfall organization, for <span className="mono">Integrations → Kubernetes cluster</span>.
        </li>
      </ul>

      <h2>1. Add the cluster in Landfall</h2>
      <ol className="steps">
        <li>
          <h3>Name it and copy the install command</h3>
          <p>
            Open <span className="mono">Integrations</span>, choose <strong>Kubernetes cluster</strong>, type
            the name the room will use (for example <span className="mono">prod-eu</span>) and click{' '}
            <strong>Add cluster</strong>. Landfall mints a token for this cluster and shows one{' '}
            <span className="mono">helm install</span> command with it. Copy it now: the token is shown
            once.
          </p>
          <Shot
            src="/images/kubernetes/install-command.png"
            alt="The Kubernetes clusters pane after adding prod-eu: the install command with the connection id and a masked token, and the cluster waiting for its agent."
            url="app.landfalls.ai · Integrations · Kubernetes cluster"
            caption="The token in this picture is masked. Yours appears once, in full."
          />
        </li>
        <li>
          <h3>Install the agent</h3>
          <pre className="mono">{`helm install landfall-agent oci://public.ecr.aws/r9i3z7v6/charts/landfall-agent \\
  --namespace landfall --create-namespace \\
  --set landfall.apiUrl=https://api.landfalls.ai \\
  --set landfall.connectionId=prod-eu \\
  --set token=lfa_...`}</pre>
          <p>
            The chart puts the token in a Secret, or use <span className="mono">existingSecret</span>{' '}
            for one you manage. Size the memory limit with the cluster (128 MiB up to 50 nodes, 384 MiB
            up to 250, 1 GiB up to 1,000); the chart's values file has the table.
          </p>
        </li>
        <li>
          <h3>Watch it connect</h3>
          <p>
            Within a minute the cluster reads <strong>Connected</strong>, with the agent's version, the
            Kubernetes version and the node count.
          </p>
          <Shot
            src="/images/kubernetes/cluster-connected.png"
            alt="The Kubernetes clusters pane with cluster orbstack Connected, last heard from seconds ago, agent 0.1.0, Kubernetes v1.31.4, 1 node, and the token bound to the cluster."
            url="app.landfalls.ai · Integrations · Kubernetes cluster"
          />
        </li>
      </ol>

      <h2>2. Add the cluster to an investigation</h2>
      <p>
        In a room, a person adds the cluster. From then on Beacon and every agent in the room can
        read it for this incident, and widgets on the room's canvas can chart it. Taking it out stops
        that at once; a resolved incident involves no cluster.
      </p>
      <Shot
        src="/images/kubernetes/room-card.png"
        alt="A room row: Cluster orbstack is part of this investigation, added by a person, with a Remove from investigation control."
        url="app.landfalls.ai · war room"
      />

      <h2>What agents in the room can read</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Operation</th>
              <th>What comes back</th>
            </tr>
          </thead>
          <tbody>
            <tr><td className="mono">k8s.workloads.status</td><td>Deployments, StatefulSets, DaemonSets and Jobs: replicas, readiness, conditions, restarts, images</td></tr>
            <tr><td className="mono">k8s.pods</td><td>Pods with phase, node, readiness, restarts and last termination reason, unhealthy first</td></tr>
            <tr><td className="mono">k8s.events</td><td>Kubernetes events, newest first</td></tr>
            <tr><td className="mono">k8s.rollouts</td><td>A Deployment's revisions with images, times and change cause</td></tr>
            <tr><td className="mono">k8s.topology</td><td>Services, workloads, ReplicaSets, Pods and Nodes as a graph</td></tr>
            <tr><td className="mono">k8s.resources</td><td>Current CPU and memory from metrics-server</td></tr>
            <tr><td className="mono">k8s.logs</td><td>The tail of one container's log, redacted. Only when installed with <span className="mono">logs.enabled=true</span></td></tr>
          </tbody>
        </table>
      </div>

      <h2>States you will see</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>State</th><th>Meaning</th></tr>
          </thead>
          <tbody>
            <tr><td>Waiting for the agent</td><td>A token exists; no agent has registered with it yet</td></tr>
            <tr><td>Connected</td><td>A heartbeat within the last 90 seconds</td></tr>
            <tr><td>Degraded</td><td>The agent is heard from but reports a problem, for example a read the API server refused</td></tr>
            <tr><td>Unreachable</td><td>No heartbeat for over 90 seconds. Admins are told once</td></tr>
            <tr><td>Uninstalled</td><td>The Helm release was deleted; the agent said goodbye</td></tr>
            <tr><td>Token revoked</td><td>The token was revoked and the agent is refused</td></tr>
          </tbody>
        </table>
      </div>
      <Shot
        src="/images/kubernetes/unreachable.png"
        alt="A cluster reading Unreachable, last heard from 101 seconds ago, with what to check."
        url="app.landfalls.ai · Integrations · Kubernetes cluster"
        caption="The agent scaled to zero: Unreachable after about 90 seconds."
      />

      <h2>Tokens</h2>
      <ul>
        <li>
          <strong>Rotate</strong> mints a new token; the old one keeps working for 24 hours so you can
          upgrade the release without a gap.
        </li>
        <li><strong>Revoke</strong> refuses the agent at its next call.</li>
        <li>
          A token binds to the cluster it first registers from (the <span className="mono">kube-system</span>{' '}
          namespace UID). The same token in another cluster is refused. <strong>Re-bind</strong> after
          you rebuild or restore the cluster.
        </li>
      </ul>

      <h2>Opening incidents from the cluster</h2>
      <p>
        Not yet. The agent answers questions for incidents that already exist; it does not open
        them. Open incidents from the alerts you already have (Alertmanager, Datadog, CloudWatch and
        the others under Triggering integrations) and add the cluster to the room.
      </p>

      <h2>Troubleshooting</h2>
      <ul>
        <li>
          <span className="mono">kubectl -n landfall logs deploy/landfall-agent</span>. An agent that
          cannot reach Landfall logs{' '}
          <span className="mono">cannot reach Landfall to register; check api_url</span> with the address
          it tried.
        </li>
        <li>
          A NetworkPolicy that denies egress needs Landfall's addresses and the API server's; the chart's{' '}
          <span className="mono">networkPolicy</span> values take them as CIDRs.
        </li>
      </ul>
      <p>
        How the agents fit with every other integration is on{' '}
        <a href="/architecture/integrations#agents">Integrations architecture</a>.
      </p>
    </div>
  );
}
