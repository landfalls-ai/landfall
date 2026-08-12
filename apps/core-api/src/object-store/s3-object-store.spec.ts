// Feature 20260812-010632 (US3, T038): the confirmed live regression —
// `ensureBucket()` used to unconditionally issue `CreateBucketCommand`,
// which fails with `AccessDenied` on real AWS (the instance role has no
// `s3:` grant by design, T037/research.md D12). This is a lightweight unit
// test on the branching logic itself — this codebase's existing convention
// for AWS-touching code is live LocalStack integration coverage
// (artifacts.integration-spec.ts, unmodified by this change, still exercises
// the LocalStack happy path end to end), so this file covers only what that
// live-only coverage cannot: the REAL-AWS honest-failure branch, which would
// require denying IAM permissions inside LocalStack to reach otherwise.
import { S3ObjectStore } from './s3-object-store';

// Real AWS SDK client, its `send` method stubbed per-test — no new
// mocking-library dependency (this codebase's AWS-touching code is
// otherwise tested live against LocalStack, not via a client mock; this is
// the minimal exception needed to exercise the real-AWS-only branch a live
// LocalStack container has no IAM to deny).
const sendMock = jest.fn();
jest.mock('@aws-sdk/client-s3', () => {
  const actual = jest.requireActual('@aws-sdk/client-s3');
  return {
    ...actual,
    S3Client: jest.fn().mockImplementation(() => ({ send: sendMock })),
  };
});

function makeConfig(endpoint?: string) {
  return {
    artifacts: { bucket: 'landfall-dev-artifacts', maxBytes: 10_000_000 },
    aws: { endpoint },
    awsClientConfig: { region: 'us-east-1', ...(endpoint ? { endpoint } : {}) },
  } as unknown as ConstructorParameters<typeof S3ObjectStore>[0];
}

describe('S3ObjectStore.ensureBucket() — T035/T037', () => {
  beforeEach(() => sendMock.mockReset());

  it('real AWS (no endpoint override): HeadBucket success proceeds without ever calling CreateBucket', async () => {
    sendMock.mockResolvedValueOnce({}); // HeadBucketCommand
    sendMock.mockResolvedValueOnce({}); // PutObjectCommand
    const store = new S3ObjectStore(makeConfig(undefined));
    await store.put('k', Buffer.from('x'), 'text/plain');
    expect(sendMock).toHaveBeenCalledTimes(2);
    const commandNames = sendMock.mock.calls.map((c) => c[0]?.constructor?.name);
    expect(commandNames).toEqual(['HeadBucketCommand', 'PutObjectCommand']);
  });

  it('real AWS: a failed HeadBucket (the confirmed live AccessDenied shape) throws a typed 503, never attempts CreateBucket', async () => {
    sendMock.mockRejectedValueOnce(Object.assign(new Error('AccessDenied'), { name: 'AccessDenied' }));
    const store = new S3ObjectStore(makeConfig(undefined));
    await expect(store.put('k', Buffer.from('x'), 'text/plain')).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({ message: 'artifact storage unavailable' }),
    });
    expect(sendMock).toHaveBeenCalledTimes(1); // HeadBucket only — no CreateBucket attempted
    expect(sendMock.mock.calls[0][0]?.constructor?.name).toBe('HeadBucketCommand');
  });

  it('LocalStack (endpoint set): a failed HeadBucket falls back to CreateBucket (old behavior, preserved)', async () => {
    sendMock.mockRejectedValueOnce(new Error('NotFound')); // HeadBucketCommand
    sendMock.mockResolvedValueOnce({}); // CreateBucketCommand
    sendMock.mockResolvedValueOnce({}); // PutObjectCommand
    const store = new S3ObjectStore(makeConfig('http://localhost:4566'));
    await store.put('k', Buffer.from('x'), 'text/plain');
    const commandNames = sendMock.mock.calls.map((c) => c[0]?.constructor?.name);
    expect(commandNames).toEqual(['HeadBucketCommand', 'CreateBucketCommand', 'PutObjectCommand']);
  });

  it('LocalStack: BucketAlreadyOwnedByYou on CreateBucket is tolerated, not thrown', async () => {
    sendMock.mockRejectedValueOnce(new Error('NotFound'));
    sendMock.mockRejectedValueOnce(Object.assign(new Error('owned'), { name: 'BucketAlreadyOwnedByYou' }));
    sendMock.mockResolvedValueOnce({});
    const store = new S3ObjectStore(makeConfig('http://localhost:4566'));
    await expect(store.put('k', Buffer.from('x'), 'text/plain')).resolves.toBeUndefined();
  });
});
