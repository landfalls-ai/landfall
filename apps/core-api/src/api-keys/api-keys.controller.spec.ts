// api-keys.controller.spec.ts — feature 102, T013/T014/T024.
// contracts/api-keys.md. Pure controller-level tests against a mocked
// ApiKeysService — the real create/revoke logic is exercised by
// api-keys.integration-spec.ts against a real Postgres.
import { ApiKeysController } from './api-keys.controller';
import type { ApiKeysService } from './api-keys.service';
import type { SessionRequest } from '../onboarding/session-auth.guard';

function fakeRequest(sub = 'user-1'): SessionRequest {
  return { headers: {}, user: { sub, email: 'a@example.com', kind: 'member' } };
}

describe('ApiKeysController', () => {
  it('POST /me/api-keys returns the full key value in the response exactly once (FR-003)', async () => {
    const service: Partial<ApiKeysService> = {
      create: jest.fn().mockResolvedValue({
        id: 'key-1',
        name: 'ci',
        key: 'lf_key_abc123',
        lastFour: '3',
        createdAt: '2026-08-11T00:00:00Z',
        lastUsedAt: null,
        revokedAt: null,
      }),
    };
    const controller = new ApiKeysController(service as ApiKeysService);

    const result = await controller.create({ name: 'ci', orgSlug: 'acme' }, fakeRequest());

    expect(result.key).toBe('lf_key_abc123');
    expect(service.create).toHaveBeenCalledWith('user-1', 'acme', 'ci');
  });

  it('GET /me/api-keys never returns a full key value, only lastFour (FR-003/FR-004)', async () => {
    const service: Partial<ApiKeysService> = {
      list: jest.fn().mockResolvedValue([
        {
          id: 'key-1',
          name: 'ci',
          lastFour: 'bc12',
          createdAt: '2026-08-11T00:00:00Z',
          lastUsedAt: null,
          revokedAt: null,
        },
      ]),
    };
    const controller = new ApiKeysController(service as ApiKeysService);

    const result = await controller.list('acme', fakeRequest());

    expect(result.keys).toHaveLength(1);
    for (const key of result.keys) {
      expect(key).not.toHaveProperty('key');
      expect(Object.values(key)).not.toContain(expect.stringMatching(/^lf_key_/));
    }
  });

  it('DELETE /me/api-keys/:id delegates to the service with the caller and org (idempotency lives in the service)', async () => {
    const service: Partial<ApiKeysService> = { revoke: jest.fn().mockResolvedValue(undefined) };
    const controller = new ApiKeysController(service as ApiKeysService);

    await controller.revoke('key-1', 'acme', fakeRequest());

    expect(service.revoke).toHaveBeenCalledWith('user-1', 'acme', 'key-1');
  });
});
