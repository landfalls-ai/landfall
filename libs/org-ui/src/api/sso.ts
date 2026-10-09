// Per-org SSO/OIDC configuration.
import { fetchJson, orgPath } from '@landfall/warroom-ui';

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

function ssoError(status: number, message: string): string {
  return status === 403 && message.startsWith('Request failed')
    ? 'You must be an organization admin to manage SSO.'
    : message;
}

export async function getSsoConfig(slug: string): Promise<SsoConfig> {
  return fetchJson(`${orgPath(slug)}/sso`, { mapError: ssoError });
}

export async function setSsoConfig(slug: string, input: SsoConfigInput): Promise<SsoConfig> {
  return fetchJson(`${orgPath(slug)}/sso`, { method: 'PUT', body: input, mapError: ssoError });
}
