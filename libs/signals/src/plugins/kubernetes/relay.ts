// relay.ts: the agent relay port (specs/20261003-020000-k8s-cluster-agent, task S6; senior
// design review M3).
//
// The `kubernetes` source cannot call its cluster: the agent dials OUT to Landfall and
// long-polls for work. So a read is a job handed to that agent and a result waited for.
// The hand-off lives in the host (core-api: a per-connection Redis list, results under a
// short-TTL key and published on `agent-result:<jobId>`), which is bound in every process
// that resolves plugins: core-api (the hosted connector, the invoke route Edge and the CLI
// use, widget data) and the background-worker (Beacon, `DIAGNOSIS_EXECUTION=queue`). The
// plugin only sees this port, through `FactoryDeps.agentRelay`, so this library never
// imports Redis or core-api.
//
// The relay is also the last line of the involvement rule: it refuses a job for an
// incident the cluster is not involved in, and any job that names no incident at all.
// The catalog and the read routes refuse first, in words; the relay refusing again is
// what keeps a path that reaches the registry directly from reading the cluster anyway.

/** One read for one cluster agent. */
export interface AgentRelayRequest {
  tenantId: string;
  /** Which agent product the connection is; absent means `kubernetes`. */
  integrationId?: string;
  connectionId: string;
  /** The incident the read is for. Absent is refused: a cluster is read only for an incident it is involved in. */
  incidentId?: string;
  operation: string;
  params: Record<string, unknown>;
  /** How long to wait for the agent's answer, in milliseconds. */
  timeoutMs: number;
}

/** The error the agent reports for a failed operation (contracts/agent-protocol.md): `code` is one of
 * forbidden, not-found, timeout, internal, invalid-params (an unknown one is read as internal). */
export interface AgentErrorWire {
  code: string;
  message?: string;
}

/** What the agent posted to `/agents/v1/results/:jobId`: a Source Protocol `RawResult`, error as an object. */
export interface AgentResultWire {
  source?: string;
  operation?: string;
  params?: Record<string, unknown>;
  fetchedAt?: string;
  raw: unknown;
  partial?: boolean;
  error?: AgentErrorWire | string;
}

/** Why the relay did not hand back a result. */
export type AgentRelayRefusal =
  /** No incident, or the incident does not involve this cluster (or is resolved). */
  | 'cluster-not-involved'
  /** The agent is not heard from (never registered, unreachable, uninstalled, revoked). */
  | 'agent-not-connected'
  /** The agent did not answer before the deadline. */
  | 'timeout'
  /** The hand-off itself failed (the queue was unavailable). */
  | 'unavailable';

export type AgentRelayOutcome =
  | { ok: true; result: AgentResultWire }
  | { ok: false; code: AgentRelayRefusal; message: string };

/** What a registered agent offers, as the host knows it from the agent's last `register`. */
export interface AgentDescription {
  /** One of never, connected, degraded, unreachable, uninstalled, revoked. */
  state: string;
  /** The operation ids the agent registered (the host intersects them with its own closed list). */
  operations: string[];
  /** Whether the agent was installed with container logs enabled. */
  logs: boolean;
  agentVersion?: string;
  kubernetesVersion?: string;
  /** The module's targets from the latest heartbeat (a MySQL module's databases). */
  targets?: AgentTargetWire[];
}

/** One target a module heartbeats: a database, for the MySQL module. */
export interface AgentTargetWire {
  id: string;
  /** connected | auth-failed | unreachable | degraded */
  state: string;
  reason?: string;
}

export interface AgentRelay {
  invoke(request: AgentRelayRequest): Promise<AgentRelayOutcome>;
  /** `undefined` when no agent has ever registered for the connection. `module` defaults to
   * `kubernetes`; the MySQL source asks for `mysql`, whose description carries its databases. */
  describe(tenantId: string, connectionId: string, module?: string): Promise<AgentDescription | undefined>;
}
