// aws-adapter.spec.ts — feature 046, FR-006/FR-026/FR-027. Offline: the STS
// client is injected, so nothing here touches AWS or the network.
import {
  AwsIntegrationAdapter,
  readAwsConnection,
  accountIdFromArn,
  ASSUME_ROLE_SESSION_NAME,
  type StsClientFactory,
} from '../src';

const KEYS = { authMode: 'keys', region: 'us-east-1', accessKeyId: 'AKIA', secretAccessKey: 'shh' };
const ROLE = {
  authMode: 'role',
  region: 'eu-west-1',
  roleArn: 'arn:aws:iam::111122223333:role/LandfallRead',
  externalId: 'ext-1',
};

/** Records every command sent, so the test can assert on what actually left. */
function fakeSts(responses: Record<string, unknown>, log: Array<{ name: string; input: unknown; init: unknown }> = []) {
  const factory: StsClientFactory = (init) => ({
    send: ((command: { constructor: { name: string }; input: unknown }) => {
      const name = command.constructor.name;
      log.push({ name, input: command.input, init });
      const reply = responses[name];
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve(reply ?? {});
    }) as never,
  });
  return { factory, log };
}

describe('readAwsConnection (validation shared by verify and the credential resolver)', () => {
  it('requires a region', () => {
    expect(readAwsConnection({ authMode: 'keys' })).toMatchObject({ ok: false });
  });

  it('requires both key parts when authMode is keys', () => {
    expect(readAwsConnection({ authMode: 'keys', region: 'us-east-1', accessKeyId: 'AKIA' })).toMatchObject({
      ok: false,
      detail: expect.stringContaining('accessKeyId and secretAccessKey'),
    });
  });

  it('requires a well-formed role ARN when authMode is role', () => {
    expect(readAwsConnection({ authMode: 'role', region: 'us-east-1' })).toMatchObject({ ok: false });
    expect(
      readAwsConnection({ authMode: 'role', region: 'us-east-1', roleArn: 'not-an-arn' }),
    ).toMatchObject({ ok: false, detail: expect.stringContaining('not a valid IAM role ARN') });
  });

  it('accepts both credential styles (FR-026)', () => {
    expect(readAwsConnection(KEYS)).toMatchObject({ ok: true, value: { authMode: 'keys' } });
    expect(readAwsConnection(ROLE)).toMatchObject({ ok: true, value: { authMode: 'role', externalId: 'ext-1' } });
  });

  it('treats a blank endpoint as "real AWS", never as an empty endpoint', () => {
    const parsed = readAwsConnection({ ...KEYS, endpoint: '   ' });
    expect(parsed).toMatchObject({ ok: true });
    expect((parsed as { value: { endpoint?: string } }).value.endpoint).toBeUndefined();
  });
});

describe('AwsIntegrationAdapter.verify (FR-027)', () => {
  it('is registered as a telemetry + cloud provider with a wizard-driving schema', () => {
    const adapter = new AwsIntegrationAdapter();
    expect(adapter.id).toBe('aws');
    expect(adapter.capabilities).toEqual(expect.arrayContaining(['telemetry', 'cloud']));
    const keys = adapter.configSchema.fields.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['authMode', 'region', 'roleArn', 'accessKeyId', 'secretAccessKey']));
    // Every credential field is `secret`, so partitionSecrets keeps it out of
    // Postgres entirely (FR-032/SC-016).
    for (const key of ['secretAccessKey', 'sessionToken', 'externalId']) {
      expect(adapter.configSchema.fields.find((f) => f.key === key)?.type).toBe('secret');
    }
  });

  it('reports the account it authenticated to, so a wrong-but-plausible account is at least visible', async () => {
    const { factory } = fakeSts({ GetCallerIdentityCommand: { Account: '111122223333' } });
    const result = await new AwsIntegrationAdapter(factory).verify(KEYS, { tenantId: 't' });
    expect(result).toMatchObject({ ok: true, status: 'connected' });
    expect(result.detail).toContain('111122223333');
  });

  it("returns AWS's OWN message on failure, so the administrator can act on it", async () => {
    const { factory } = fakeSts({
      GetCallerIdentityCommand: new Error('The security token included in the request is invalid'),
    });
    const result = await new AwsIntegrationAdapter(factory).verify(KEYS, { tenantId: 't' });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toContain('security token');
  });

  it('assumes the role — with the external id — before checking identity (FR-026b)', async () => {
    const { factory, log } = fakeSts({
      AssumeRoleCommand: {
        Credentials: { AccessKeyId: 'ASIA', SecretAccessKey: 'temp', SessionToken: 'tok' },
      },
      GetCallerIdentityCommand: { Account: '111122223333' },
    });
    const result = await new AwsIntegrationAdapter(factory).verify(ROLE, { tenantId: 't' });

    expect(result).toMatchObject({ ok: true, status: 'connected' });
    const assume = log.find((c) => c.name === 'AssumeRoleCommand');
    expect(assume?.input).toMatchObject({
      RoleArn: ROLE.roleArn,
      ExternalId: 'ext-1',
      RoleSessionName: ASSUME_ROLE_SESSION_NAME,
    });
    // The identity check ran with the SHORT-LIVED credentials, not the caller's.
    const identity = log.find((c) => c.name === 'GetCallerIdentityCommand');
    expect(identity?.init).toMatchObject({ credentials: { accessKeyId: 'ASIA', sessionToken: 'tok' } });
  });

  it('FAILS CLOSED when AssumeRole returns nothing usable — never falls through to the SDK default chain, which would be the PLATFORM identity serving a tenant read (FR-028)', async () => {
    const { factory } = fakeSts({ AssumeRoleCommand: {} });
    const result = await new AwsIntegrationAdapter(factory).verify(ROLE, { tenantId: 't' });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(result.detail).toContain('no usable credentials');
  });

  it('refuses an unusable configuration before contacting AWS at all', async () => {
    const { factory, log } = fakeSts({});
    const result = await new AwsIntegrationAdapter(factory).verify({ authMode: 'keys' }, { tenantId: 't' });
    expect(result).toMatchObject({ ok: false, status: 'failed' });
    expect(log).toHaveLength(0);
  });
});

describe('accountIdFromArn (FR-042 inference evidence only)', () => {
  it('extracts the account from an ARN', () => {
    expect(accountIdFromArn('arn:aws:cloudwatch:us-east-1:111122223333:alarm:x')).toBe('111122223333');
  });
  it('returns undefined for anything else', () => {
    expect(accountIdFromArn('not-an-arn')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 079 (FR-013) — the management-account connection shape: declared members,
// validated at the single chokepoint, chained STS assumption at read time.
// ---------------------------------------------------------------------------

const MEMBERS = {
  memberRoleName: 'landfall-readonly',
  memberAccounts: [
    { accountId: '111122223333', label: 'prod-workloads' },
    { accountId: '444455556666' },
  ],
};

describe('readAwsConnection — member-account declaration (079 FR-013)', () => {
  it('accepts declared members under BOTH auth modes and carries them through', () => {
    for (const base of [KEYS, ROLE]) {
      const parsed = readAwsConnection({ ...base, ...MEMBERS });
      expect(parsed).toMatchObject({ ok: true });
      if (parsed.ok) {
        expect(parsed.value.memberRoleName).toBe('landfall-readonly');
        expect(parsed.value.memberAccounts).toEqual(MEMBERS.memberAccounts);
      }
    }
  });

  it('a config WITHOUT member fields validates byte-identically to before (FR-015)', () => {
    const parsed = readAwsConnection(KEYS);
    expect(parsed).toMatchObject({ ok: true });
    if (parsed.ok) {
      expect(parsed.value.memberRoleName).toBeUndefined();
      expect(parsed.value.memberAccounts).toBeUndefined();
    }
  });

  it('memberAccounts requires memberRoleName, and vice versa (both-or-neither)', () => {
    expect(readAwsConnection({ ...KEYS, memberAccounts: MEMBERS.memberAccounts })).toMatchObject({
      ok: false,
      detail: expect.stringContaining('memberRoleName'),
    });
    expect(readAwsConnection({ ...KEYS, memberRoleName: 'landfall-readonly' })).toMatchObject({
      ok: false,
      detail: expect.stringContaining('memberAccounts'),
    });
  });

  it('rejects a non-12-digit accountId, a duplicate accountId, and an over-cap list', () => {
    expect(
      readAwsConnection({ ...KEYS, memberRoleName: 'r', memberAccounts: [{ accountId: '123' }] }),
    ).toMatchObject({ ok: false, detail: expect.stringContaining('12-digit') });

    expect(
      readAwsConnection({
        ...KEYS,
        memberRoleName: 'r',
        memberAccounts: [{ accountId: '111122223333' }, { accountId: '111122223333' }],
      }),
    ).toMatchObject({ ok: false, detail: expect.stringContaining('twice') });

    const tooMany = Array.from({ length: 25 }, (_, i) => ({
      accountId: String(100000000000 + i),
    }));
    expect(
      readAwsConnection({ ...KEYS, memberRoleName: 'r', memberAccounts: tooMany }),
    ).toMatchObject({ ok: false, detail: expect.stringContaining('capped') });
  });
});

describe('resolveCredentials — chained member assumption (079 FR-013)', () => {
  it('a member read chains: base credentials -> AssumeRole into the member ARN', async () => {
    const { factory, log } = fakeSts({
      AssumeRoleCommand: {
        Credentials: { AccessKeyId: 'ASIA-member', SecretAccessKey: 'temp', SessionToken: 'tok' },
      },
    });
    const parsed = readAwsConnection({ ...KEYS, ...MEMBERS });
    if (!parsed.ok) throw new Error(parsed.detail);

    const creds = await new AwsIntegrationAdapter(factory).resolveCredentials(
      parsed.value,
      '111122223333',
    );

    expect(creds).toMatchObject({ accessKeyId: 'ASIA-member' });
    const assume = log.find((l) => l.name === 'AssumeRoleCommand');
    expect(assume?.input).toMatchObject({
      RoleArn: 'arn:aws:iam::111122223333:role/landfall-readonly',
      RoleSessionName: ASSUME_ROLE_SESSION_NAME,
    });
  });

  it('an UNDECLARED member account throws (fail closed) and no STS call is made', async () => {
    const { factory, log } = fakeSts({});
    const parsed = readAwsConnection({ ...KEYS, ...MEMBERS });
    if (!parsed.ok) throw new Error(parsed.detail);

    await expect(
      new AwsIntegrationAdapter(factory).resolveCredentials(parsed.value, '999988887777'),
    ).rejects.toThrow(/unknown-account/);
    expect(log).toHaveLength(0);
  });

  it('a role-mode member read chains TWO assumptions: management role, then member role', async () => {
    let call = 0;
    const log: Array<{ name: string; input: unknown; init: unknown }> = [];
    const factory: StsClientFactory = (init) => ({
      send: ((command: { constructor: { name: string }; input: unknown }) => {
        log.push({ name: command.constructor.name, input: command.input, init });
        call += 1;
        return Promise.resolve({
          Credentials: {
            AccessKeyId: `ASIA-hop-${call}`,
            SecretAccessKey: `temp-${call}`,
            SessionToken: `tok-${call}`,
          },
        });
      }) as never,
    });
    const parsed = readAwsConnection({ ...ROLE, ...MEMBERS });
    if (!parsed.ok) throw new Error(parsed.detail);

    const creds = await new AwsIntegrationAdapter(factory).resolveCredentials(
      parsed.value,
      '444455556666',
    );

    expect(log.map((l) => (l.input as { RoleArn?: string }).RoleArn)).toEqual([
      'arn:aws:iam::111122223333:role/LandfallRead',
      'arn:aws:iam::444455556666:role/landfall-readonly',
    ]);
    // The SECOND hop's STS client was built with the FIRST hop's credentials.
    expect((log[1].init as { credentials?: { accessKeyId?: string } }).credentials?.accessKeyId).toBe(
      'ASIA-hop-1',
    );
    expect(creds).toMatchObject({ accessKeyId: 'ASIA-hop-2' });
  });

  it('a NON-member read on a management connection is byte-identical to before (FR-015)', async () => {
    const { factory, log } = fakeSts({});
    const parsed = readAwsConnection({ ...KEYS, ...MEMBERS });
    if (!parsed.ok) throw new Error(parsed.detail);

    const creds = await new AwsIntegrationAdapter(factory).resolveCredentials(parsed.value);
    expect(creds).toEqual({ accessKeyId: 'AKIA', secretAccessKey: 'shh' });
    expect(log).toHaveLength(0); // keys mode, no member: no STS at all
  });
});
