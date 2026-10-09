// credential-store.spec.ts — specs/20260911-153730-org-signin-dashboard, T006.
//
// KeychainMirrorKeyStore (mirror/crypto.ts) has no direct unit test of its own
// in this codebase — it's only exercised via InMemoryMirrorKeyStore in mirror
// tests, and wired as the production default in main.ts. There is no existing
// `execFileSync`-mocking precedent to follow here, so this test mocks
// `node:child_process` directly — the standard, safe way to exercise Keychain
// wrapper logic without ever touching a real keychain.
import { execFileSync } from 'node:child_process';
import {
  KeychainCredentialStore,
  InMemoryCredentialStore,
  CredentialStoreUnavailableError,
  ORG_SESSION_ACCOUNT,
} from '../src/daemon/mirror/credential-store';
import { KEYCHAIN_SERVICE } from '../src/daemon/mirror/crypto';

jest.mock('node:child_process', () => ({ execFileSync: jest.fn() }));
const mockExecFileSync = execFileSync as jest.Mock;

describe('KeychainCredentialStore', () => {
  beforeEach(() => {
    mockExecFileSync.mockReset();
  });

  it('uses the shared ai.landfalls.edge service and a distinct account from the mirror key', () => {
    expect(KEYCHAIN_SERVICE).toBe('ai.landfalls.edge');
    expect(ORG_SESSION_ACCOUNT).toBe('org-session-refresh-token');
    expect(ORG_SESSION_ACCOUNT).not.toBe('mirror-encryption-key');
  });

  it('read() returns undefined when the item does not exist (security exits non-zero)', () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error('security: item not found');
    });
    const store = new KeychainCredentialStore();
    expect(store.read()).toBeUndefined();
  });

  it('read() returns the trimmed value on success', () => {
    mockExecFileSync.mockReturnValue('lf_refresh_abc123\n');
    const store = new KeychainCredentialStore();
    expect(store.read()).toBe('lf_refresh_abc123');
  });

  it('write() stores the value with -U (update-if-exists) and confirms via read-back', () => {
    mockExecFileSync
      .mockImplementationOnce(() => undefined) // add-generic-password
      .mockImplementationOnce(() => 'lf_refresh_xyz\n'); // find-generic-password (read-back)
    const store = new KeychainCredentialStore();
    expect(() => store.write('lf_refresh_xyz')).not.toThrow();
    const addCall = mockExecFileSync.mock.calls[0];
    expect(addCall[0]).toBe('/usr/bin/security');
    expect(addCall[1]).toContain('add-generic-password');
    expect(addCall[1]).toContain('-U');
    expect(addCall[1]).toContain('lf_refresh_xyz');
  });

  it('write() throws CredentialStoreUnavailableError if the read-back does not match', () => {
    mockExecFileSync
      .mockImplementationOnce(() => undefined) // add succeeds
      .mockImplementationOnce(() => 'something-else\n'); // but read-back differs
    const store = new KeychainCredentialStore();
    expect(() => store.write('lf_refresh_xyz')).toThrow(CredentialStoreUnavailableError);
  });

  it('write() throws CredentialStoreUnavailableError if the Keychain refuses the write', () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error('security: -128');
    });
    const store = new KeychainCredentialStore();
    expect(() => store.write('lf_refresh_xyz')).toThrow(CredentialStoreUnavailableError);
  });

  it('delete() calls delete-generic-password and never throws even when the item is absent', () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error('security: item not found');
    });
    const store = new KeychainCredentialStore();
    expect(() => store.delete()).not.toThrow();
    expect(mockExecFileSync.mock.calls[0][1]).toContain('delete-generic-password');
  });

  it('never shells out — execFileSync only, no exec/spawn with shell:true', () => {
    mockExecFileSync.mockReturnValue('x');
    const store = new KeychainCredentialStore();
    store.read();
    for (const call of mockExecFileSync.mock.calls) {
      const opts = call[2];
      expect(opts?.shell).not.toBe(true);
    }
  });
});

describe('InMemoryCredentialStore', () => {
  it('round-trips read/write/delete without touching the real Keychain', () => {
    const store = new InMemoryCredentialStore();
    expect(store.read()).toBeUndefined();
    store.write('lf_refresh_test');
    expect(store.read()).toBe('lf_refresh_test');
    store.delete();
    expect(store.read()).toBeUndefined();
  });
});
