// agent-protocol.schemas.ts: the request bodies of Landfall Agent Protocol v1
// (contracts/agent-protocol.md). Lenient on fields this server does not read (an agent a
// minor version ahead may send more), strict on the ones it does, and bounded everywhere:
// these bodies come from software running in somebody else's cluster.
import { z } from 'zod';

// Free text an agent reports (a health or target reason, a display name). It is cut to 200
// characters, never refused: a heartbeat refused over a long reason is a live agent shown as
// Unreachable (found on production, 2026-10-04: a MySQL agent over its connection limit wrote a
// 239-character reason and every heartbeat answered 400). The 4000 bound still refuses a body
// that is not a reason at all.
const SHORT_TEXT_MAX = 200;
const ShortText = z
  .string()
  .max(4000)
  .transform((s) => (s.length > SHORT_TEXT_MAX ? s.slice(0, SHORT_TEXT_MAX) : s));
const Version = z.string().min(1).max(64);

// `{ id, kind, description, params }`, params a map of name to hint. Only `id` is read: the
// catalog advertises the server's own descriptor for each id it knows (operations.ts).
const OperationAdvert = z
  .object({ id: z.string().min(1).max(64), kind: z.string().max(20).optional(), description: z.string().max(2000).optional() })
  .passthrough();

const ModuleRegistration = z
  .object({
    name: z.string().min(1).max(40),
    capabilities: z
      .object({
        operations: z.array(OperationAdvert).max(50).default([]),
        logs: z.boolean().default(false),
        nodeComponent: z.boolean().default(false),
      })
      .passthrough()
      .default({ operations: [], logs: false, nodeComponent: false }),
  })
  .passthrough();

export const RegisterBodySchema = z
  .object({
    agent: z.object({ version: Version, build: z.string().max(20).optional() }).passthrough(),
    identity: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('cluster'), clusterUid: z.string().min(1).max(64), clusterName: ShortText.optional() }).passthrough(),
      z.object({ kind: z.literal('container'), agentId: z.string().uuid(), clusterName: ShortText.optional() }).passthrough(),
    ]),
    kubernetes: z.object({ version: z.string().max(64).optional(), nodeCount: z.number().int().min(0).max(100_000).optional() }).passthrough().optional(),
    modules: z.array(ModuleRegistration).max(10).default([]),
  })
  .passthrough();
export type RegisterBody = z.infer<typeof RegisterBodySchema>;

export const HeartbeatBodySchema = z
  .object({
    health: z.object({ status: z.enum(['ok', 'degraded']), reason: ShortText.nullish() }).passthrough(),
    kubernetes: z.object({ nodeCount: z.number().int().min(0).max(100_000).optional() }).passthrough().optional(),
    resources: z
      .object({
        memoryBytes: z.number().min(0).optional(),
        cpuMillicores: z.number().min(0).optional(),
        bufferFillRatio: z.number().min(0).max(1).optional(),
      })
      .passthrough()
      .optional(),
    // One entry per module, each with its targets (the cluster; each MySQL database).
    modules: z
      .array(
        z
          .object({
            name: z.string().min(1).max(40),
            targets: z
              .array(
                z
                  .object({
                    id: z.string().min(1).max(64),
                    state: z.enum(['connected', 'auth-failed', 'unreachable', 'degraded']),
                    reason: ShortText.nullish(),
                  })
                  .passthrough(),
              )
              .max(20)
              .default([]),
          })
          .passthrough(),
      )
      .max(10)
      .optional(),
  })
  .passthrough();
export type HeartbeatBody = z.infer<typeof HeartbeatBodySchema>;

export const PollBodySchema = z
  .object({
    offerVersion: z.number().int().min(0).default(0),
    inFlight: z.array(z.string().max(64)).max(100).default([]),
  })
  .passthrough();
export type PollBody = z.infer<typeof PollBodySchema>;

export const MatchesBodySchema = z
  .object({
    offerVersion: z.number().int().min(0),
    incidentRef: z.string().min(1).max(64),
    matches: z
      .array(
        z
          .object({
            hint: z.object({ kind: z.string().max(40), value: z.string().max(253) }),
            kind: z.string().max(63),
            namespace: z.string().max(253).optional(),
            name: z.string().max(253),
          })
          .passthrough(),
      )
      .max(100),
  })
  .passthrough();
export type MatchesBody = z.infer<typeof MatchesBodySchema>;

/** A Source Protocol `RawResult`; on failure `raw` is null and `error` is `{ code, message }`. */
export const ResultBodySchema = z
  .object({
    source: z.string().max(64).optional(),
    operation: z.string().max(64).optional(),
    params: z.record(z.unknown()).optional(),
    fetchedAt: z.string().max(64).optional(),
    raw: z.unknown(),
    partial: z.boolean().optional(),
    error: z.union([z.object({ code: z.string().max(40), message: z.string().max(2000).optional() }).passthrough(), z.string().max(2000)]).optional(),
  })
  .passthrough();
export type ResultBody = z.infer<typeof ResultBodySchema>;

export const DeregisterBodySchema = z.object({ reason: z.string().max(64).optional() }).passthrough();
export type DeregisterBody = z.infer<typeof DeregisterBodySchema>;

/** The lowest agent version this server accepts (`426 agent-too-old` below it). */
export const MIN_AGENT_VERSION = '0.1.0';

/**
 * `a < b` for `major.minor.patch` versions. A pre-release or build suffix is ignored (a dev
 * build of 0.1.0 is 0.1.0); an unparsable version counts as too old.
 */
export function versionBelow(version: string, minimum: string): boolean {
  const parse = (v: string): number[] | undefined => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
  };
  const a = parse(version);
  const b = parse(minimum);
  if (!a || !b) return true;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}
