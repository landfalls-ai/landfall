import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { safeFetchJson, SafeFetchError } from '@landfall/net-policy';
import { providerFetchPolicy } from './provider-fetch-policy';

// A local OIDC provider (Landbright, Keycloak, a stub) answers on localhost. These run the
// real safeFetch against a real loopback server, so they prove what an admin would see.
describe('providerFetchPolicy', () => {
  let server: Server;
  let port: number;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ issuer: 'http://localhost/oidc' }));
    });
    // Every interface, so localhost works whether it resolves to ::1 or 127.0.0.1.
    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('refuses a loopback provider without the local-development flag', async () => {
    await expect(
      safeFetchJson(`http://localhost:${port}/.well-known/openid-configuration`, providerFetchPolicy(false)),
    ).rejects.toBeInstanceOf(SafeFetchError);
  });

  it('refuses a loopback provider over https without the flag too: the address, not only the scheme', async () => {
    await expect(
      safeFetchJson(`https://localhost:${port}/.well-known/openid-configuration`, providerFetchPolicy(false)),
    ).rejects.toMatchObject({ reason: 'hostname_refused' });
  });

  it('reaches a provider on localhost and 127.0.0.1 with the flag', async () => {
    for (const host of ['localhost', '127.0.0.1']) {
      const result = await safeFetchJson(
        `http://${host}:${port}/.well-known/openid-configuration`,
        providerFetchPolicy(true),
      );
      expect(result.json).toEqual({ issuer: 'http://localhost/oidc' });
    }
  });

  it('still refuses cloud metadata with the flag', async () => {
    await expect(
      safeFetchJson('http://169.254.169.254/latest/meta-data/', { ...providerFetchPolicy(true), timeoutMs: 500 }),
    ).rejects.toBeInstanceOf(SafeFetchError);
  });

  it('adds no override without the flag', () => {
    expect(providerFetchPolicy(false)).toEqual({ allowInsecureHttp: false });
  });
});
