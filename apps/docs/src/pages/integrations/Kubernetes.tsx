import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

// specs/20261003-020000-k8s-cluster-agent (integration DoD item 1): the setup guide for the
// Landfall Kubernetes agent. The install command matches core-api's cluster-agents/agent-token.ts;
// the chart values, sizing and RBAC come from the agent's own repository
// (landfalls-ai/landfall-cluster-agent, charts/landfall-agent). Screenshots are from a test
// cluster with the cluster name and token details blurred.
export function KubernetesDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting a Kubernetes cluster to Landfall</h1>
        <p className="lead">
          The Landfall Kubernetes agent runs inside your cluster and dials out to Landfall, so nothing
          in the cluster has to be reachable from the internet. It answers a fixed list of read-only
          questions, and only for an incident the cluster is part of.
        </p>
        <ul>
          <li>
            <strong>As a source:</strong> an agent token Landfall mints for the cluster, which you pass
            to the agent's Helm chart.
          </li>
          <li>
            <strong>As a trigger:</strong> not yet. See{' '}
            <a href="#trigger">Opening incidents from Kubernetes</a>.
          </li>
        </ul>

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

        <h2 id="how-it-works">How it works</h2>
        <ul>
          <li>
            <strong>Outbound only.</strong> The agent opens HTTPS connections to Landfall and holds a
            long poll on its own job queue. A read in an incident becomes a job on that queue; the
            agent runs it and posts the answer back, usually within a tenth of a second. It has no
            inbound port, Service or Ingress.
          </li>
          <li>
            <strong>Quiet until involved.</strong> A cluster is read only for an incident it is part
            of. A person adds it to the incident, and any member of the organization can take it out
            again. Agents can do neither. Outside an incident, including for widgets on a dashboard, a
            cluster answers nothing.
          </li>
          <li>
            <strong>Read-only by construction.</strong> The agent's ClusterRole grants{' '}
            <span className="mono">get</span>, <span className="mono">list</span> and{' '}
            <span className="mono">watch</span> only, with no write verb and nothing on Secrets or
            ConfigMaps. Every object is stripped (managed fields, the last-applied annotation,
            environment variable values, annotations outside an allow-list) and every string is
            redacted before it is sent.
          </li>
          <li>
            <strong>Standard parts.</strong> The agent is an OpenTelemetry Collector distribution built
            from upstream receivers. Landfall's own code is the extension that speaks to Landfall and
            answers reads.
          </li>
        </ul>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>Kubernetes 1.27 or later, and Helm 3.</li>
          <li>
            Outbound HTTPS from the cluster to <span className="mono">api.landfalls.ai</span>, directly
            or through a proxy.
          </li>
          <li>
            metrics-server in the cluster, if you want current CPU and memory. Every other read works
            without it.
          </li>
          <li>An admin on your Landfall organization.</li>
        </ul>

        <h2 id="connect">1. Add the cluster in Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Kubernetes cluster → Add cluster</h3>
            <p>
              In the left menu, open <strong>Integrations</strong> and choose{' '}
              <strong>Kubernetes cluster</strong> under Context sources. Under{' '}
              <strong>Cluster name</strong>, type the name the room will use (for example{' '}
              <span className="mono">prod-eu</span>) and click <strong>Add cluster</strong>. Landfall
              mints a token for this cluster and shows one <span className="mono">helm install</span>{' '}
              command with it, under Install the agent. Copy it now. The token is shown once. Then click{' '}
              <strong>I have copied it</strong>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Kubernetes cluster</div>
                </div>
                <img
                  src="/images/kubernetes/install-command.png"
                  alt="The Kubernetes clusters panel right after adding prod-eu, reading 1 of 2 connected: the Install the agent section with a helm install command, a Copy button and I have copied it, then prod-eu reading Waiting for the agent and staging-us reading Connected."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Taken against a local test server, so the API address and the token are blurred, and the
                command carries a <span className="mono">landfall.insecure=true</span> line that a
                connection to Landfall over HTTPS does not need. The cluster names are examples.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="install">2. Install the agent in the cluster</h2>
        <ol className="steps">
          <li>
            <h3>Run the install command</h3>
            <CodeBlock title="Terminal">
              {`helm install landfall-agent oci://public.ecr.aws/r9i3z7v6/charts/landfall-agent \\
  --namespace landfall --create-namespace \\
  --set landfall.apiUrl=https://api.landfalls.ai \\
  --set landfall.connectionId=prod-eu \\
  --set token=lfa_...`}
            </CodeBlock>
            <p>
              The chart puts the token in a Secret. To keep it out of your shell history, create the
              Secret yourself and pass <span className="mono">--set existingSecret=&lt;name&gt;</span>{' '}
              instead. Raise the memory limit with the size of the cluster; the{' '}
              <a href="#reference">Reference</a> has the table.
            </p>
          </li>
          <li>
            <h3>Watch it connect</h3>
            <p>
              Within a minute the cluster reads <strong>Connected</strong> in the same panel, with the
              agent's version, the Kubernetes version and the node count.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Kubernetes cluster</div>
                </div>
                <img
                  src="/images/kubernetes/cluster-connected.png"
                  alt="The Kubernetes clusters panel reading 1 of 1 connected: staging-us Connected, last heard from 1 s ago, agent 0.1.0, Kubernetes v1.31.4+k3s1, 3 nodes, the token ending and the cluster it is bound to, with Rotate token, Revoke token, Re-bind to a rebuilt cluster and Remove."
                  loading="lazy"
                />
              </div>
              <figcaption>
                A test cluster after its first heartbeat. The name, the token ending and the cluster it is
                bound to are example values.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          Once a person adds the cluster to an incident, the room's chat shows a card saying the cluster
          is part of this investigation, with a <strong>Remove from investigation</strong> button. From
          then on Beacon and every agent in the room can read it for this incident, and widgets on the
          room's canvas can chart it.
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
              src="/images/kubernetes/room-card.png"
              alt="A war room's chat: Sam Rivera declared the incident checkout-api crash loop in shop at SEV2, then a row from Sam Rivera saying Cluster staging-us is part of this investigation, that agents in this room can read it for this incident only, through a fixed list of read-only queries, and a Remove from investigation button."
              loading="lazy"
            />
          </div>
          <figcaption>
            The author is a test account and the cluster name is an example.
          </figcaption>
        </figure>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          A cluster answers only for an incident it is part of. The room has no control for adding one
          yet. A member of the organization adds it with one call to Landfall's API, using a personal
          API key from <a href="/administration#api-keys">Your settings → API keys</a>. The connection
          id is the <span className="mono">landfall.connectionId</span> value in the install command.
          An agent's own session is refused.
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST https://api.landfalls.ai/o/<your-org>/incidents/<incident id>/clusters/<connection id>/involve \\
  -H "Authorization: Bearer lf_key_..."`}
        </CodeBlock>
        <p>
          A cluster cannot be added to a resolved incident, and adding one twice is refused. Remove from
          investigation on the room's card takes it out at once.
        </p>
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
        <p>
          These operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and <span className="mono">query_signals</span>.
          How the agents fit with every other integration is on{' '}
          <a href="/architecture/integrations#agents">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Kubernetes</h2>
        <p>
          Not yet. The agent answers questions for incidents that already exist; it does not open them.
          Open incidents from the alerts you already have, for example through{' '}
          <a href="/triggering/alertmanager">Alertmanager</a> or the other pages under Triggering
          integrations, and add the cluster to the incident.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Still waiting for the agent?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              Read the agent's log with{' '}
              <span className="mono">kubectl -n landfall logs deploy/landfall-agent</span>. An agent that
              cannot reach Landfall logs{' '}
              <span className="mono">cannot reach Landfall to register; check api_url and that the cluster can reach it</span>.
            </li>
            <li>
              A NetworkPolicy that denies egress needs Landfall's addresses and the API server's. The
              chart's <span className="mono">networkPolicy</span> values take them as CIDRs.
            </li>
            <li>
              Egress through a proxy goes in <span className="mono">proxy.httpsProxy</span>.
            </li>
            <li>
              A token binds to the cluster it first registers from. The same token in another cluster is
              refused; after you rebuild or restore a cluster, click <strong>Re-bind to a rebuilt cluster</strong>.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              The cluster is not part of this incident. Beacon's read then fails with{' '}
              <span className="mono">this cluster is not part of this investigation. A person in the room can add it.</span>
            </li>
            <li><span className="mono">k8s.resources</span> needs metrics-server in the cluster.</li>
            <li><span className="mono">k8s.logs</span> exists only when the chart was installed with <span className="mono">logs.enabled=true</span>.</li>
          </ul>
        </div>

        <h3 id="states">States you will see</h3>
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
              <tr><td>Uninstalled</td><td>The Helm release was deleted and the agent deregistered</td></tr>
              <tr><td>Token revoked</td><td>The token was revoked and the agent is refused</td></tr>
            </tbody>
          </table>
        </div>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · Integrations · Kubernetes cluster</div>
            </div>
            <img
              src="/images/kubernetes/unreachable.png"
              alt="The staging-us cluster card reading Unreachable, last heard from 8 min ago, agent 0.1.0, Kubernetes v1.31.4+k3s1, 3 nodes, with the hint No heartbeat for over 90 seconds. Check that the agent pod is running and can reach Landfall."
              loading="lazy"
            />
          </div>
          <figcaption>
            An agent that stopped sending heartbeats reads Unreachable after about 90 seconds. The
            cluster name and token details are example values.
          </figcaption>
        </figure>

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
                <td><span className="mono">Integrations → Context sources → Kubernetes cluster</span>, field <strong>Cluster name</strong>, button <strong>Add cluster</strong></td>
              </tr>
              <tr>
                <td>Chart</td>
                <td><span className="mono">oci://public.ecr.aws/r9i3z7v6/charts/landfall-agent</span>, release <span className="mono">landfall-agent</span> in namespace <span className="mono">landfall</span></td>
              </tr>
              <tr>
                <td>Image</td>
                <td><span className="mono">public.ecr.aws/r9i3z7v6/landfall-cluster-agent</span>, the chart's own version by default</td>
              </tr>
              <tr>
                <td>Helm values</td>
                <td>
                  <span className="mono">landfall.apiUrl</span> (default <span className="mono">https://api.landfalls.ai</span>, https only),{' '}
                  <span className="mono">landfall.connectionId</span>, <span className="mono">token</span> or{' '}
                  <span className="mono">existingSecret</span>, <span className="mono">logs.enabled</span> (default false),{' '}
                  <span className="mono">networkPolicy.enabled</span> (default false), <span className="mono">proxy.httpsProxy</span>
                </td>
              </tr>
              <tr>
                <td>Memory limit</td>
                <td>128Mi up to 50 nodes (the default), 384Mi up to 250 nodes, 1Gi up to 1,000 nodes</td>
              </tr>
              <tr>
                <td>Kubernetes role</td>
                <td>
                  A ClusterRole with <span className="mono">get</span>, <span className="mono">list</span> and{' '}
                  <span className="mono">watch</span> on pods, nodes, namespaces, events, services, endpoints,
                  workloads, jobs, autoscalers, disruption budgets and volumes;{' '}
                  <span className="mono">get</span> and <span className="mono">list</span> on metrics. Nothing on
                  Secrets or ConfigMaps. With <span className="mono">logs.enabled=true</span>, a second role
                  grants <span className="mono">get</span> on <span className="mono">pods/log</span> only. On{' '}
                  <span className="mono">helm uninstall</span>, a short-lived hook may patch the agent's own
                  Deployment so it deregisters; its role is deleted with it
                </td>
              </tr>
              <tr>
                <td>Network</td>
                <td>Outbound HTTPS to <span className="mono">api.landfalls.ai</span>, plus the cluster's own API server; no inbound port, Service or Ingress</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>The seven <span className="mono">k8s.*</span> operations above</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only. Landfall writes nothing to the cluster</td>
              </tr>
              <tr>
                <td>Token</td>
                <td>
                  <span className="mono">lfa_</span> followed by 40 characters, shown once. Landfall stores only
                  its SHA-256 hash. It binds to the cluster it first registers from (the{' '}
                  <span className="mono">kube-system</span> namespace UID)
                </td>
              </tr>
              <tr>
                <td>Rotate</td>
                <td><strong>Rotate token</strong> mints a new token; the old one keeps working for 24 hours so you can upgrade the release without a gap</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td><strong>Revoke token</strong> refuses the agent at its next call. <span className="mono">helm uninstall</span> deregisters the agent, and the cluster reads Uninstalled</td>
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
