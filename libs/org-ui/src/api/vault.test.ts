// vault.test.ts: the vault clients send exactly the routes in
// specs/20261002-second-brain-vault/contracts/vault.md section 3. Another
// engineer builds the server against that same file, so a path that drifts here
// is a 404 nobody sees until the two branches meet.
import { VaultArchiveTooLargeError, VaultPageNotFoundError, downloadVaultArchive, encodePagePath, getConnectorStatus, getVaultPage, getVaultTree, vaultArchiveName } from './vault';

const calls: Array<{ url: string; method: string }> = [];
let answer: () => Response = () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls.length = 0;
  answer = () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = (async (url: string, init: { method: string }) => {
    calls.push({ url: String(url), method: init.method });
    return answer();
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

const BASE = 'http://org-ui.test/o/acme/memory/vault';
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('vault api clients (contracts/vault.md section 3)', () => {
  it('reads the tree', async () => {
    const tree = { generatedAt: '2026-10-02T09:00:00.000Z', org: { slug: 'acme', name: 'Acme' }, pages: [], links: [] };
    answer = () => json(tree);
    expect(await getVaultTree('acme')).toEqual(tree);
    expect(calls).toEqual([{ url: `${BASE}/tree`, method: 'GET' }]);
  });

  it('reads one page, with its path as an encoded query parameter', async () => {
    answer = () => json({ path: 'lessons/A pool of zero.md', title: 'A pool of zero' });
    const page = await getVaultPage('acme', 'lessons/A pool of zero.md');
    expect(page.title).toBe('A pool of zero');
    expect(calls).toEqual([{ url: `${BASE}/page?path=lessons%2FA%20pool%20of%20zero.md`, method: 'GET' }]);
  });

  it('a path with dots in a row never puts ".." on the wire, and decodes to the same path', () => {
    for (const path of ['lessons/Retries... then nothing.md', 'lessons/a..b.md', 'lessons/....md', 'notes/README.md']) {
      const encoded = encodePagePath(path);
      expect(encoded).not.toContain('..');
      expect(decodeURIComponent(encoded)).toBe(path);
      expect(new URLSearchParams(`path=${encoded}`).get('path')).toBe(path);
    }
    expect(encodePagePath('notes/README.md')).toBe('notes%2FREADME.md');
  });

  it('a 404 is thrown with the nearest matches the server sent', async () => {
    answer = () => json({ message: 'No such page', nearest: [{ path: 'lessons/A pool of zero.md', title: 'A pool of zero' }, { bogus: true }] }, 404);
    const err = await getVaultPage('acme', 'lessons/A pool.md').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VaultPageNotFoundError);
    expect((err as VaultPageNotFoundError).message).toBe('No such page');
    // Anything that is not a path and a title is dropped rather than rendered.
    expect((err as VaultPageNotFoundError).nearest).toEqual([{ path: 'lessons/A pool of zero.md', title: 'A pool of zero' }]);
  });

  it('a 404 with no readable body is still "No such page", with nothing to offer', async () => {
    answer = () => new Response('', { status: 404 });
    const err = await getVaultPage('acme', 'x.md').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VaultPageNotFoundError);
    expect((err as VaultPageNotFoundError).nearest).toEqual([]);
  });

  it('any other failure carries the server message', async () => {
    answer = () => json({ message: 'forbidden' }, 403);
    await expect(getVaultPage('acme', 'x.md')).rejects.toThrow('forbidden');
  });

  it('downloads the archive and takes the file name from Content-Disposition', async () => {
    answer = () =>
      new Response(new Uint8Array([80, 75, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="acme-incident-memory-2026-10-02.zip"' },
      });
    const { blob, filename } = await downloadVaultArchive('acme');
    expect(calls).toEqual([{ url: `${BASE}/archive`, method: 'GET' }]);
    expect(filename).toBe('acme-incident-memory-2026-10-02.zip');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([80, 75, 3, 4]));
  });

  it('names the archive itself when the header cannot be read', async () => {
    answer = () => new Response(new Uint8Array([80, 75]), { status: 200, headers: { 'content-type': 'application/zip' } });
    const { filename } = await downloadVaultArchive('acme');
    expect(filename).toMatch(/^acme-incident-memory-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(vaultArchiveName('acme', new Date('2026-10-02T23:59:00.000Z'))).toBe('acme-incident-memory-2026-10-02.zip');
  });

  it('learns whether the connector is on from the existing assistants route, with no route of its own', async () => {
    answer = () => json({ assistants: [] });
    expect(await getConnectorStatus()).toBe('on');
    expect(calls).toEqual([{ url: 'http://org-ui.test/me/assistants', method: 'GET' }]);
    // Switched off, the connector's routes do not exist.
    answer = () => json({ statusCode: 404, message: 'Cannot GET /me/assistants' }, 404);
    expect(await getConnectorStatus()).toBe('off');
    answer = () => json({ message: 'unauthorized' }, 401);
    // Anything else says nothing either way (a request that never arrives is
    // retried by the shared client first, then reads the same).
    expect(await getConnectorStatus()).toBe('unknown');
    answer = () => json({ message: 'boom' }, 500);
    expect(await getConnectorStatus()).toBe('unknown');
  });

  it('an archive the desktop app will not carry is its own error; any other failure says its status', async () => {
    answer = () => json({ message: 'open externally', rejectedLocally: true }, 413);
    await expect(downloadVaultArchive('acme')).rejects.toBeInstanceOf(VaultArchiveTooLargeError);
    answer = () => json({ message: 'nope' }, 500);
    await expect(downloadVaultArchive('acme')).rejects.toThrow('The server did not send the archive (500).');
  });
});
