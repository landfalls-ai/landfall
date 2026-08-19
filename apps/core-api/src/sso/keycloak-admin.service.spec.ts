// keycloak-admin.service.spec.ts — hardening pass (issue #167, FR-009): all
// three bare-fetch call sites (token, PUT update, POST create fallback) now go
// through tracedFetch. Mocking the global fetch (which tracedFetch calls
// internally) proves the conversion is transparent — same request shapes, same
// best-effort error handling.
import { KeycloakAdminService } from './keycloak-admin.service';
import type { AppConfigService } from '@landfall/config';

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function makeConfig(): AppConfigService {
  return {
    keycloak: {
      url: 'http://keycloak.test',
      realm: 'landfall',
      clientId: 'landfall-core',
      clientSecret: 'secret',
      cliClientId: 'landfall-cli',
    },
  } as unknown as AppConfigService;
}

describe('KeycloakAdminService — tracedFetch conversion', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('fetches an admin token, then PUTs an update when the IdP already exists', async () => {
    const mockFetch = jest.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse(200, { access_token: 'tok-123' })) // token
      .mockResolvedValueOnce(jsonResponse(200, {})); // PUT update — exists, succeeds
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const service = new KeycloakAdminService(makeConfig());
    await service.upsertOrgIdentityProvider(
      { id: 'org-1', slug: 'acme' },
      { issuer: 'https://idp.example.com/', clientId: 'c', clientSecret: 's' },
    );

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0][0]).toBe(
      'http://keycloak.test/realms/landfall/protocol/openid-connect/token',
    );
    expect(mockFetch.mock.calls[1][1]).toEqual(
      expect.objectContaining({ method: 'PUT' }),
    );
  });

  it('falls back to POST when the update PUT returns 404 (IdP does not exist yet)', async () => {
    const mockFetch = jest.fn();
    mockFetch
      .mockResolvedValueOnce(jsonResponse(200, { access_token: 'tok-123' })) // token
      .mockResolvedValueOnce({ ok: false, status: 404 }) // PUT — not found
      .mockResolvedValueOnce(jsonResponse(201, {})); // POST — create
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const service = new KeycloakAdminService(makeConfig());
    await service.upsertOrgIdentityProvider(
      { id: 'org-1', slug: 'acme' },
      { issuer: 'https://idp.example.com/', clientId: 'c', clientSecret: 's' },
    );

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(mockFetch.mock.calls[2][1]).toEqual(
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('is best-effort: swallows an unreachable Keycloak rather than throwing', async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;

    const service = new KeycloakAdminService(makeConfig());
    await expect(
      service.upsertOrgIdentityProvider(
        { id: 'org-1', slug: 'acme' },
        { issuer: 'https://idp.example.com/', clientId: 'c', clientSecret: 's' },
      ),
    ).resolves.toBeUndefined();
  });
});
