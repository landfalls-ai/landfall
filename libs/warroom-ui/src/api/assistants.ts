// assistants.ts — the connector's two web-facing API surfaces (feature 042).
import { apiBase, fetchJson, fetchVoid } from './client';

/** What the consent screen posts, and where it sends the browser next. */
export interface ConsentDecision {
  req: string;
  approve: boolean;
  scopes: string[];
  /**
   * Feature 086: the organization the person resolved on the consent screen,
   * for the GLOBAL (organization-agnostic) connector address only. Ignored by
   * the server whenever the envelope already names one (the existing per-org/
   * incident case) — sent unconditionally here anyway is harmless, since the
   * server decides whether to look at it, never the client.
   */
  slug?: string;
}

export interface ConnectedAssistant {
  id: string;
  /** SELF-DECLARED by the application. Never render this as verified. */
  clientNameAsDeclared: string;
  organization: string;
  incident: string | null;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  connectorUrl: string;
}

/** Approve or decline a connection. Returns where to send the browser. */
export async function postConsentDecision(body: ConsentDecision): Promise<{ redirectTo: string }> {
  return fetchJson<{ redirectTo: string }>(`${apiBase()}/mcp/authorize/decision`, {
    method: 'POST',
    body,
  });
}

export async function listAssistants(): Promise<ConnectedAssistant[]> {
  const res = await fetchJson<{ assistants: ConnectedAssistant[] }>(`${apiBase()}/me/assistants`);
  return res.assistants;
}

export async function revokeAssistant(id: string): Promise<void> {
  await fetchVoid(`${apiBase()}/me/assistants/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** The URL a manager pastes into their assistant app (FR-046). */
export function connectorUrlFor(slug: string, incidentNumber?: number): string {
  return incidentNumber === undefined
    ? `${apiBase()}/o/${encodeURIComponent(slug)}/mcp`
    : `${apiBase()}/o/${encodeURIComponent(slug)}/i/${incidentNumber}/mcp`;
}
