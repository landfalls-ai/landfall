// edge-join.ts — join a war room as an EDGE AGENT over plain HTTP, the way the
// real CLI does, and read/write through the same routes it uses.
//
// This replaces `mcp-bridge.ts` (deleted 2026-09-03). That file spawned
// `node_modules/landfall-cli/bin/landfall.mjs serve` — the pre-rewrite NODE CLI,
// pinned at `github:landfalls-ai/landfall-cli#v0.1.1` — and drove it over stdio
// MCP so a spec could assert on what an installed binary actually saw. The CLI
// has been Go since v0.6.0 (`external/landfall-cli`), the Node implementation
// was deleted upstream, and the pinned artifact never learned the short opaque
// `/j/<code>` share link `893d76c9` introduced; it refused every join, so every
// spec built on it was red. The Go CLI's own repo tests cover the MCP tool
// surface; what THIS repo owns is the HTTP contract underneath it, and that is
// what these helpers exercise directly:
//
//   join            share-link → `/j/<code>/redeem` → `POST …/edge/join`
//   get_brief /
//   read_timeline   `GET /o/:slug/incidents/:id/events` (edge bearer)
//   get_updates     same, `?sinceSeq=<cursor>`
//   post_finding /
//   post_widget /
//   propose_action  `POST …/edge/contributions` (kind = finding|widget|action)
//   upload_artifact `POST …/artifacts`
//
// Redemption goes through the SHIPPED short-link route rather than reaching
// into `EdgeShortLinkStore`: the code → ticket hop is part of what an edge
// client does, and a synthesized ticket would stop covering it. Every read sends
// `agentInstanceId=` exactly as the Go client does (`internal/client`), so the
// Main-Context Governance pull recorder sees the same principal it sees in
// production.
import request from 'supertest';
import type { TimelineEvent } from '@landfall/contracts';

/** Whatever `app.getHttpServer()` returns — supertest accepts it as-is. */
export type HttpServer = Parameters<typeof request>[0];

export interface EdgeSession {
  /** The redeemed, incident-scoped bearer token. */
  edgeToken: string;
  /** The server-issued instance id this session contributes under. */
  agentInstanceId: string;
  /** The label the join was made with — what the room shows for this agent. */
  edgeAgentLabel: string;
  /** The short link that was redeemed (`<base>/j/<code>`). */
  shareUrl: string;
}

export interface JoinInput {
  slug: string;
  incidentId: string;
  /** A web-session bearer with `member` on the org — mints the share link. */
  memberToken: string;
  label: string;
  /** Redeem + join on THIS server; defaults to the minting server. Lets a
   * multi-replica spec mint on A and join on B. */
  joinServer?: HttpServer;
}

export function bearer(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

/** Mint a share link as a member, redeem its code, and join as `label`. */
export async function joinEdgeAgent(server: HttpServer, input: JoinInput): Promise<EdgeSession> {
  const { slug, incidentId, memberToken, label } = input;
  const joinServer = input.joinServer ?? server;
  const base = `/o/${slug}/incidents/${incidentId}/edge`;
  const link = await request(server).post(`${base}/share-link`).set(bearer(memberToken)).send({}).expect(201);
  const shareUrl = link.body.shareUrl as string;
  const code = shareUrl.split('/j/')[1];
  if (!code) throw new Error(`share link is not the short opaque form: ${shareUrl}`);
  const redeemed = await request(joinServer).post(`/j/${code}/redeem`).send({}).expect(201);
  const edgeToken = redeemed.body.token as string;
  const joined = await request(joinServer)
    .post(`${base}/join`)
    .set(bearer(edgeToken))
    .send({ edgeAgentLabel: label })
    .expect(201);
  return { edgeToken, agentInstanceId: joined.body.agentInstanceId as string, edgeAgentLabel: label, shareUrl };
}

/**
 * The edge agent's read of the timeline — `read_timeline` / `get_brief`, or
 * `get_updates` when `sinceSeq` is given (strictly-after cursor semantics; `-1`
 * replays the whole stream through the delta path).
 */
export async function edgeTimeline(
  server: HttpServer,
  slug: string,
  incidentId: string,
  session: EdgeSession,
  opts: { sinceSeq?: number } = {},
): Promise<TimelineEvent[]> {
  const query: Record<string, string> = { agentInstanceId: session.agentInstanceId };
  if (opts.sinceSeq !== undefined) query['sinceSeq'] = String(opts.sinceSeq);
  const res = await request(server)
    .get(`/o/${slug}/incidents/${incidentId}/events`)
    .query(query)
    .set(bearer(session.edgeToken))
    .expect(200);
  return res.body as TimelineEvent[];
}

/** `get_brief`'s type histogram (`type × n`), computed from an edge read. */
export function typeHistogram(events: TimelineEvent[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of events) {
    const type = e.type ?? '(untyped)';
    counts[type] = (counts[type] ?? 0) + 1;
  }
  return counts;
}

/** The highest `seq` in a read, or -1 for an empty one — a `get_updates` cursor. */
export function headSeq(events: TimelineEvent[]): number {
  return events.reduce((max, e) => (typeof e.seq === 'number' && e.seq > max ? e.seq : max), -1);
}

export type ContributionKind = 'finding' | 'note' | 'query' | 'hypothesis' | 'action' | 'widget';

/** `post_finding` / `post_widget` / `propose_action` / … → one contribution. */
export async function contribute(
  server: HttpServer,
  slug: string,
  incidentId: string,
  session: EdgeSession,
  kind: ContributionKind,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; type: string; seq: number }> {
  const res = await request(server)
    .post(`/o/${slug}/incidents/${incidentId}/edge/contributions`)
    .set(bearer(session.edgeToken))
    .send({ agentInstanceId: session.agentInstanceId, kind, ...body })
    .expect(202);
  return res.body as { ok: boolean; type: string; seq: number };
}

/** `upload_artifact` → `POST …/artifacts`, attributed to this edge session. */
export async function uploadArtifact(
  server: HttpServer,
  slug: string,
  incidentId: string,
  session: EdgeSession,
  file: { filename: string; contentType: string; dataBase64: string },
): Promise<{ artifactId: string; filename: string }> {
  const res = await request(server)
    .post(`/o/${slug}/incidents/${incidentId}/artifacts`)
    .set(bearer(session.edgeToken))
    .send({ ...file, agentInstanceId: session.agentInstanceId, edgeAgentLabel: session.edgeAgentLabel })
    .expect(201);
  return res.body as { artifactId: string; filename: string };
}
