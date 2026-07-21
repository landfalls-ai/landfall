// Typed fetch helpers for the onboarding API (served by core-api).

const API_BASE: string =
  (import.meta.env.VITE_API_BASE as string | undefined) ?? 'http://localhost:3001';

const TOKEN_KEY = 'situ.accessToken';

export interface User {
  id: string;
  email: string;
  [key: string]: unknown;
}

export interface Membership {
  organizationId: string;
  role: string;
  [key: string]: unknown;
}

export interface VerifyResponse {
  accessToken: string;
  user: User;
  memberships: Membership[];
}

export interface Organization {
  id: string;
  slug: string;
  name: string;
  workspaceUrl: string;
  [key: string]: unknown;
}

export function getAccessToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAccessToken(token: string): void {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* ignore storage failures (e.g. private mode) */
  }
}

export function clearAccessToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

async function parseError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown; error?: unknown };
    const msg = body.message ?? body.error;
    if (typeof msg === 'string' && msg.length > 0) {
      return msg;
    }
  } catch {
    /* fall through to status text */
  }
  return `Request failed (${res.status})`;
}

export async function requestMagicLink(email: string): Promise<void> {
  const res = await fetch(`${API_BASE}/onboarding/magic-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
}

export async function verifyToken(token: string): Promise<VerifyResponse> {
  const res = await fetch(`${API_BASE}/onboarding/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return (await res.json()) as VerifyResponse;
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = getAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function createOrganization(
  name: string,
  slug: string,
): Promise<Organization> {
  const res = await fetch(`${API_BASE}/onboarding/organizations`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ name, slug }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return (await res.json()) as Organization;
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface Invitation {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
}

export interface AcceptInvitationResponse {
  accessToken: string;
  user: User;
  memberships: Membership[];
}

export async function listInvitations(slug: string): Promise<Invitation[]> {
  const res = await fetch(
    `${API_BASE}/o/${encodeURIComponent(slug)}/invitations`,
    { headers: authHeaders() },
  );
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return (await res.json()) as Invitation[];
}

export async function sendInvitation(
  slug: string,
  email: string,
  role: string,
): Promise<Invitation> {
  const res = await fetch(
    `${API_BASE}/o/${encodeURIComponent(slug)}/invitations`,
    {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email, role }),
    },
  );
  if (!res.ok) {
    if (res.status === 402) {
      const detail = await parseError(res);
      throw new Error(
        detail && !detail.startsWith('Request failed')
          ? detail
          : "You've reached your plan's seat limit — upgrade to invite more people.",
      );
    }
    throw new Error(await parseError(res));
  }
  return (await res.json()) as Invitation;
}

export async function revokeInvitation(
  slug: string,
  id: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/o/${encodeURIComponent(slug)}/invitations/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers: authHeaders(),
    },
  );
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
}

export async function acceptInvitation(
  token: string,
): Promise<AcceptInvitationResponse> {
  const res = await fetch(`${API_BASE}/invitations/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  return (await res.json()) as AcceptInvitationResponse;
}

export interface SsoConfig {
  ssoEnabled: boolean;
  issuer?: string;
  clientId?: string;
}

export interface SsoConfigInput {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

function ssoForbiddenMessage(fallback: string): string {
  return fallback && !fallback.startsWith('Request failed')
    ? fallback
    : 'You must be an organization admin to manage SSO.';
}

export async function getSsoConfig(slug: string): Promise<SsoConfig> {
  const res = await fetch(`${API_BASE}/o/${encodeURIComponent(slug)}/sso`, {
    headers: authHeaders(),
  });
  if (!res.ok) {
    if (res.status === 403) {
      throw new Error(ssoForbiddenMessage(await parseError(res)));
    }
    throw new Error(await parseError(res));
  }
  return (await res.json()) as SsoConfig;
}

export async function setSsoConfig(
  slug: string,
  input: SsoConfigInput,
): Promise<SsoConfig> {
  const res = await fetch(`${API_BASE}/o/${encodeURIComponent(slug)}/sso`, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    if (res.status === 403) {
      throw new Error(ssoForbiddenMessage(await parseError(res)));
    }
    throw new Error(await parseError(res));
  }
  return (await res.json()) as SsoConfig;
}
