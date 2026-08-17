// grpc-context-driver.spec.ts — GrpcContextDriver's own unit tests against a
// mocked gRPC client (fast, no process spawn; a real end-to-end round trip
// against a real spawned server is cxi-grpc-driver-conformance.integration-
// spec.ts). Every thrown/rejected error is asserted via `instanceof` (H6, an
// Opus review finding against the conformance suite's own original .name-
// only check) — never `.name` string equality, which would pass against a
// shape-compatible-but-wrong class.
//
// `GrpcContextDriver`'s constructor is PRIVATE (research.md R5) — the only
// way to obtain an instance is the async `connect()` factory, so
// `capabilities()`'s own "throws if called before connect() resolves" guard
// is defensive-only and unreachable from outside this file; it is not
// separately tested here for that reason (there is no way to construct a
// not-yet-connected instance except from inside connect() itself).
import { status as GrpcStatus } from '@grpc/grpc-js';

const mockClient = {
  Append: jest.fn(),
  Read: jest.fn(),
  Head: jest.fn(),
  SetPresence: jest.fn(),
  ListPresence: jest.fn(),
  GetCapabilities: jest.fn(),
  close: jest.fn(),
};

jest.mock('@grpc/proto-loader', () => ({
  loadSync: jest.fn(() => ({})),
}));

jest.mock('@grpc/grpc-js', () => {
  const actual = jest.requireActual('@grpc/grpc-js');
  return {
    ...actual,
    loadPackageDefinition: jest.fn(() => ({
      cxi: { v1: { ContextDriverService: jest.fn().mockImplementation(() => mockClient) } },
    })),
    credentials: { createInsecure: jest.fn(() => ({})) },
  };
});

// eslint-disable-next-line import/first
import { GrpcContextDriver } from './grpc-context-driver';
// eslint-disable-next-line import/first
import { ContextDriverConflictError, ContextDriverNotFoundError, ContextDriverUnavailableError } from '@landfall/cxi';

const SCOPE = { tenantId: 'tenant-1', incidentId: 'inc-1' };

type Cb = (err: unknown, res?: unknown) => void;

function ok(fn: jest.Mock, result: unknown): void {
  fn.mockImplementation((_req: unknown, cb: Cb) => cb(null, result));
}
function fail(fn: jest.Mock, err: { code?: number; message?: string }): void {
  fn.mockImplementation((_req: unknown, cb: Cb) => cb(err));
}

const CAPS_WIRE = { log_conditional_append: true, presence: true, native_tenant_isolation: true };

describe('GrpcContextDriver.connect', () => {
  beforeEach(() => jest.clearAllMocks());

  it('resolves and populates capabilities() when GetCapabilities succeeds', async () => {
    ok(mockClient.GetCapabilities, CAPS_WIRE);
    const driver = await GrpcContextDriver.connect('unix:///tmp/test.sock');
    expect(driver.capabilities()).toEqual({
      logConditionalAppend: true,
      presence: true,
      nativeTenantIsolation: true,
    });
  });

  it('rejects with ContextDriverUnavailableError when GetCapabilities fails (FR-008 — fail fast and clearly)', async () => {
    fail(mockClient.GetCapabilities, { code: GrpcStatus.UNAVAILABLE, message: 'connect ECONNREFUSED' });
    await expect(GrpcContextDriver.connect('unix:///tmp/nothing-listening.sock')).rejects.toBeInstanceOf(
      ContextDriverUnavailableError,
    );
  });
});

describe('GrpcContextDriver.append — error mapping (FR-006/SC-004)', () => {
  beforeEach(() => jest.clearAllMocks());

  async function connected(): Promise<GrpcContextDriver> {
    ok(mockClient.GetCapabilities, CAPS_WIRE);
    return GrpcContextDriver.connect('unix:///tmp/test.sock');
  }

  it('maps ABORTED to ContextDriverConflictError', async () => {
    const driver = await connected();
    fail(mockClient.Append, { code: GrpcStatus.ABORTED, message: 'stale' });
    await expect(driver.append(SCOPE, { type: 'edge.joined', payload: {} }, 'key-1', 4)).rejects.toBeInstanceOf(
      ContextDriverConflictError,
    );
  });

  it('maps NOT_FOUND to ContextDriverNotFoundError', async () => {
    const driver = await connected();
    fail(mockClient.Append, { code: GrpcStatus.NOT_FOUND, message: 'unknown incident' });
    await expect(driver.append(SCOPE, { type: 'edge.joined', payload: {} }, 'key-1')).rejects.toBeInstanceOf(
      ContextDriverNotFoundError,
    );
  });

  it('maps UNAVAILABLE (server unreachable mid-session) to ContextDriverUnavailableError, distinguishable from the other two', async () => {
    const driver = await connected();
    fail(mockClient.Append, { code: GrpcStatus.UNAVAILABLE, message: 'connection dropped' });
    await expect(driver.append(SCOPE, { type: 'edge.joined', payload: {} }, 'key-1')).rejects.toBeInstanceOf(
      ContextDriverUnavailableError,
    );
  });

  it('never relabels a genuine unmapped server error (INTERNAL) as one of the three driver-specific classes', async () => {
    const driver = await connected();
    fail(mockClient.Append, { code: GrpcStatus.INTERNAL, message: 'a real database outage' });
    let caught: unknown;
    try {
      await driver.append(SCOPE, { type: 'edge.joined', payload: {} }, 'key-1');
    } catch (e) {
      caught = e;
    }
    expect(caught).not.toBeInstanceOf(ContextDriverConflictError);
    expect(caught).not.toBeInstanceOf(ContextDriverNotFoundError);
    expect(caught).not.toBeInstanceOf(ContextDriverUnavailableError);
    expect((caught as Error).message).toBe('a real database outage');
  });

  it('returns {seq, version} on success', async () => {
    const driver = await connected();
    ok(mockClient.Append, { seq: 7, version: 7 });
    await expect(driver.append(SCOPE, { type: 'edge.joined', payload: { a: 1 } }, 'key-1')).resolves.toEqual({
      seq: 7,
      version: 7,
    });
  });
});

describe('GrpcContextDriver.read / head', () => {
  beforeEach(() => jest.clearAllMocks());

  async function connected(): Promise<GrpcContextDriver> {
    ok(mockClient.GetCapabilities, CAPS_WIRE);
    return GrpcContextDriver.connect('unix:///tmp/test.sock');
  }

  it('read() maps wire events back to DriverEvent shape and NOT_FOUND to ContextDriverNotFoundError', async () => {
    const driver = await connected();
    ok(mockClient.Read, {
      events: [{ seq: 1, type: 'edge.joined', payload_json: '{"a":1}' }],
    });
    await expect(driver.read(SCOPE)).resolves.toEqual([
      expect.objectContaining({ seq: 1, type: 'edge.joined', payload: { a: 1 } }),
    ]);

    fail(mockClient.Read, { code: GrpcStatus.NOT_FOUND, message: 'unknown' });
    await expect(driver.read(SCOPE)).rejects.toBeInstanceOf(ContextDriverNotFoundError);
  });

  it('head() maps freshness_ms -> freshnessMs', async () => {
    const driver = await connected();
    ok(mockClient.Head, { seq: 3, version: 3, freshness_ms: 42 });
    await expect(driver.head(SCOPE)).resolves.toEqual({ seq: 3, version: 3, freshnessMs: 42 });
  });
});

describe('GrpcContextDriver.setPresence / listPresence — MUST NOT throw (data-model.md B4 fix)', () => {
  beforeEach(() => jest.clearAllMocks());

  async function connected(): Promise<GrpcContextDriver> {
    ok(mockClient.GetCapabilities, CAPS_WIRE);
    return GrpcContextDriver.connect('unix:///tmp/test.sock');
  }

  const RECORD = {
    humanActorId: 'h-1',
    agentInstanceId: 'a-1',
    displayName: 'Jonathan',
    kind: 'member' as const,
    lastActiveMs: Date.now(),
  };

  it('setPresence resolves (never throws) even when the gRPC call fails', async () => {
    const driver = await connected();
    fail(mockClient.SetPresence, { code: GrpcStatus.UNAVAILABLE, message: 'down' });
    await expect(driver.setPresence(SCOPE, RECORD, 30_000)).resolves.toBeUndefined();
  });

  it('listPresence resolves [] (never throws) even when the gRPC call fails', async () => {
    const driver = await connected();
    fail(mockClient.ListPresence, { code: GrpcStatus.UNAVAILABLE, message: 'down' });
    await expect(driver.listPresence(SCOPE)).resolves.toEqual([]);
  });

  it('listPresence maps wire records back to PresenceRecord shape on success', async () => {
    const driver = await connected();
    ok(mockClient.ListPresence, {
      records: [
        {
          human_actor_id: 'h-1',
          agent_instance_id: 'a-1',
          display_name: 'Jonathan',
          kind: 'member',
          last_active_ms: 123,
        },
      ],
    });
    await expect(driver.listPresence(SCOPE)).resolves.toEqual([
      expect.objectContaining({ humanActorId: 'h-1', agentInstanceId: 'a-1', kind: 'member', lastActiveMs: 123 }),
    ]);
  });
});
