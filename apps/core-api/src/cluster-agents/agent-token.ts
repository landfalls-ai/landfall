// agent-token.ts: the cluster agent token and the install command
// (specs/20261003-020000-k8s-cluster-agent, task S3; contracts/agent-protocol.md
// "Authentication").
//
// A token is `lfa_` followed by 40 base62 characters (about 238 bits), minted per
// connection by an administrator, shown once, and stored only as its sha256 hex. The
// shape check runs before any hashing or database read, so a malformed bearer costs
// nothing and still gets the same uniform 401.
import { createHash, randomBytes } from 'node:crypto';

export const AGENT_TOKEN_PREFIX = 'lfa_';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const TOKEN_BODY_LENGTH = 40;
const TOKEN_SHAPE = /^lfa_[0-9A-Za-z]{40}$/;

/** How long the previous token stays valid after a rotation (research R5). */
export const AGENT_TOKEN_ROTATION_OVERLAP_MS = 24 * 60 * 60 * 1000;

/** A fresh token: uniform over base62 (rejection sampling, no modulo bias). */
export function mintAgentToken(): string {
  let body = '';
  while (body.length < TOKEN_BODY_LENGTH) {
    for (const byte of randomBytes(64)) {
      // 248 = 62 * 4: bytes at or above it would bias the low characters.
      if (byte >= 248) continue;
      body += BASE62[byte % 62];
      if (body.length === TOKEN_BODY_LENGTH) break;
    }
  }
  return `${AGENT_TOKEN_PREFIX}${body}`;
}

export function isAgentTokenShape(value: string): boolean {
  return TOKEN_SHAPE.test(value);
}

export function hashAgentToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function lastFourOf(token: string): string {
  return token.slice(-4);
}

/** The Helm chart an administrator installs (repository landfalls-ai/landfall-cluster-agent). */
export const AGENT_HELM_CHART = 'oci://ghcr.io/landfalls-ai/charts/landfall-agent';
export const AGENT_HELM_RELEASE = 'landfall-agent';
export const AGENT_HELM_NAMESPACE = 'landfall';

/** What the token route returns besides the token itself. */
export interface InstallInstructions {
  /** The API base the agent dials (`{apiUrl}/agents/v1/...`). */
  apiUrl: string;
  connectionId: string;
  /** One copyable command. Holds the token: shown once, like the token. */
  helmInstall: string;
}

/**
 * The `helm install` command for one connection. Values: `landfall.apiUrl`,
 * `landfall.connectionId`, `landfall.token` (the chart puts it in a Secret), and
 * `landfall.insecure=true` only for a plain-http API (a dev build of the agent accepts it,
 * a release build refuses it).
 */
export function installInstructions(apiUrl: string, connectionId: string, token: string): InstallInstructions {
  const insecure = apiUrl.startsWith('http://');
  const lines = [
    `helm install ${AGENT_HELM_RELEASE} ${AGENT_HELM_CHART}`,
    `  --namespace ${AGENT_HELM_NAMESPACE} --create-namespace`,
    `  --set landfall.apiUrl=${apiUrl}`,
    `  --set landfall.connectionId=${connectionId}`,
    `  --set landfall.token=${token}`,
    ...(insecure ? ['  --set landfall.insecure=true'] : []),
  ];
  return { apiUrl, connectionId, helmInstall: lines.join(' \\\n') };
}
