// openfga-ready.spec.ts — unit coverage for OpenFgaService's readiness signal
// (research.md R22 in specs/20260921-101054-war-room-chat-context/, consumed
// by apps/core-api/test/integration/bootstrap.ts's awaitAuthorizationReady()).
//
// The real @openfga/sdk client always talks to a running OpenFGA server,
// which this unit test intentionally does not stand up — every OpenFgaClient
// method is mocked so the init failure/recovery sequence that `ready()` exists
// to retry can be driven deterministically, without containers.

import { OpenFgaService } from '../src/openfga.service';
import type { AppConfigService } from '@landfall/config';

jest.mock('@openfga/sdk', () => {
  const mockClient = {
    storeId: undefined as string | undefined,
    authorizationModelId: undefined as string | undefined,
    listStores: jest.fn(),
    createStore: jest.fn(),
    writeAuthorizationModel: jest.fn(),
    check: jest.fn(),
    writeTuples: jest.fn(),
    deleteTuples: jest.fn(),
  };
  return {
    OpenFgaClient: jest.fn(() => mockClient),
    __mockClient: mockClient,
  };
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { __mockClient: mockClient } = require('@openfga/sdk') as {
  __mockClient: {
    storeId: string | undefined;
    authorizationModelId: string | undefined;
    listStores: jest.Mock;
    createStore: jest.Mock;
    writeAuthorizationModel: jest.Mock;
    check: jest.Mock;
    writeTuples: jest.Mock;
    deleteTuples: jest.Mock;
  };
};

const fakeConfig = { openfgaApiUrl: 'http://127.0.0.1:1' } as AppConfigService;

function newService(): OpenFgaService {
  return new OpenFgaService(fakeConfig);
}

describe('OpenFgaService readiness (R22)', () => {
  beforeEach(() => {
    mockClient.storeId = undefined;
    mockClient.authorizationModelId = undefined;
    mockClient.listStores.mockReset();
    mockClient.createStore.mockReset();
    mockClient.writeAuthorizationModel.mockReset();
    mockClient.check.mockReset();
    mockClient.writeTuples.mockReset();
    mockClient.deleteTuples.mockReset();
  });

  it('check() stays default-deny before the store is initialized (unchanged posture)', async () => {
    const service = newService();
    await expect(service.check('user:a', 'member', 'organization:x')).resolves.toBe(false);
    expect(service.isReady()).toBe(false);
    // The default-deny path never touches the client at all.
    expect(mockClient.check).not.toHaveBeenCalled();
  });

  it('ready() retries past a transient init failure and then succeeds', async () => {
    const service = newService();
    mockClient.listStores
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
      .mockResolvedValue({ stores: [] });
    mockClient.createStore.mockResolvedValue({ id: 'store-1' });
    mockClient.writeAuthorizationModel.mockResolvedValue({ authorization_model_id: 'model-1' });

    await service.ready(5_000);

    expect(service.isReady()).toBe(true);
    expect(mockClient.listStores).toHaveBeenCalledTimes(2);
  });

  it('ready() resolves immediately, without another network call, once already ready', async () => {
    const service = newService();
    mockClient.listStores.mockResolvedValue({ stores: [] });
    mockClient.createStore.mockResolvedValue({ id: 'store-1' });
    mockClient.writeAuthorizationModel.mockResolvedValue({ authorization_model_id: 'model-1' });

    // Simulates Nest's own lifecycle call, which never retries.
    await service.onModuleInit();
    expect(service.isReady()).toBe(true);
    mockClient.listStores.mockClear();

    await service.ready(50);
    expect(mockClient.listStores).not.toHaveBeenCalled();
  });

  it('ready() rejects loudly, naming the last error, when init never succeeds', async () => {
    const service = newService();
    mockClient.listStores.mockRejectedValue(new Error('connect ECONNREFUSED'));

    let caught: Error | undefined;
    try {
      await service.ready(150);
    } catch (error) {
      caught = error as Error;
    }

    expect(caught?.message).toMatch(/not initialized within 150ms/);
    expect(caught?.message).toMatch(/ECONNREFUSED/);
    expect(service.isReady()).toBe(false);
  });
});
