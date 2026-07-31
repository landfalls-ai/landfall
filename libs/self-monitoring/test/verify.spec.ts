// verify.spec.ts (T014) — THE REJECTION BATTERY.
//
// SC-004 requires each rejection class to be "verified by attempting it", not
// asserted by inspection. Every test below builds a real message, signs it with a
// real RSA key through the PRODUCTION canonical builder, and runs the PRODUCTION
// verifier. There is no test-only branch in that path.
//
// The headline case is `a forgery signed with the attacker's own key`: this is
// the attack the whole SigningCertURL allow-list exists to stop, and it is
// verified end-to-end here rather than reasoned about.
import { CertCache } from '../src/cert';
import { parseSnsEnvelope, isSnsMessageType } from '../src/envelope';
import {
  preflightSnsEnvelope,
  verifySnsEnvelope,
  FRESHNESS_WINDOW_MS,
} from '../src/verify';
import {
  ATTACKER_CERT_PEM,
  ATTACKER_PRIVATE_KEY,
  TEST_CERT_URL,
  TEST_REGION,
  TEST_TOPIC_ARN,
  buildSignedNotification,
  buildSignedSubscriptionConfirmation,
  failingCertFetcher,
  signMessage,
  stubCertFetcher,
} from './fixtures/sign';

function opts(overrides: Partial<Parameters<typeof verifySnsEnvelope>[1]> = {}) {
  const stub = stubCertFetcher();
  return {
    options: {
      expectedTopicArn: TEST_TOPIC_ARN,
      region: TEST_REGION,
      fetchCert: stub.fetcher,
      cache: new CertCache(),
      ...overrides,
    },
    calls: stub.calls,
  };
}

describe('verifySnsEnvelope — the positive path must actually work', () => {
  it('accepts a validly-signed Notification WITHOUT a Subject', async () => {
    const { options } = opts();
    const message = buildSignedNotification();
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({ ok: true });
  });

  it('accepts a validly-signed Notification WITH a Subject', async () => {
    const { options } = opts();
    const message = buildSignedNotification({ subject: 'ALARM: landfall-dev-log-ingest-daily' });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({ ok: true });
  });

  it('accepts a validly-signed SubscriptionConfirmation', async () => {
    const { options } = opts();
    const message = buildSignedSubscriptionConfirmation();
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({ ok: true });
  });
});

describe('REJECTION 1 — unsigned / garbage signature (FR-005)', () => {
  it('rejects a message carrying no real signature at all', async () => {
    const { options } = opts();
    const message = { ...buildSignedNotification(), Signature: 'AAAA' };
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'signature_invalid',
    });
  });

  it('rejects a signature that is not even valid base64', async () => {
    const { options } = opts();
    const message = { ...buildSignedNotification(), Signature: '!!!not base64!!!' };
    const result = await verifySnsEnvelope(message, options);
    expect(result).toEqual({ ok: false, reason: 'signature_invalid' });
  });
});

describe('REJECTION 2 — wrongly signed: THE forgery this design exists to stop', () => {
  it('rejects a message signed with the attacker\'s own key against the trusted cert', async () => {
    const { options } = opts();
    // A complete, internally-consistent forgery: correct topic ARN, correct
    // signature version, fresh timestamp, correct canonical string — signed with
    // a key that is not AWS's.
    const forged = signMessage(
      {
        Type: 'Notification',
        MessageId: '00000000-0000-4000-8000-00000000f001',
        TopicArn: TEST_TOPIC_ARN,
        Message: '{"AlarmName":"landfall-dev-log-ingest-daily","NewStateValue":"ALARM"}',
        Timestamp: new Date().toISOString(),
        SignatureVersion: '2',
        SigningCertURL: TEST_CERT_URL,
      },
      ATTACKER_PRIVATE_KEY,
    );
    await expect(verifySnsEnvelope(forged, options)).resolves.toEqual({
      ok: false,
      reason: 'signature_invalid',
    });
  });

  it('the SAME forgery is ALSO rejected when it points the cert URL at the attacker\'s own cert host', async () => {
    // The real attack: sign with your own key, then host the matching cert and
    // point SigningCertURL at it. The anchored host allow-list rejects this
    // BEFORE any fetch — so the attacker's cert is never even retrieved.
    const attackerFetch = stubCertFetcher(ATTACKER_CERT_PEM);
    const forged = signMessage(
      {
        Type: 'Notification',
        MessageId: '00000000-0000-4000-8000-00000000f002',
        TopicArn: TEST_TOPIC_ARN,
        Message: 'x',
        Timestamp: new Date().toISOString(),
        SignatureVersion: '2',
        SigningCertURL: 'https://evil.tld/attacker.pem',
      },
      ATTACKER_PRIVATE_KEY,
    );
    const result = await verifySnsEnvelope(forged, {
      expectedTopicArn: TEST_TOPIC_ARN,
      region: TEST_REGION,
      fetchCert: attackerFetch.fetcher,
      cache: new CertCache(),
    });
    expect(result).toEqual({ ok: false, reason: 'cert_url_rejected' });
    expect(attackerFetch.calls).toHaveLength(0);
  });

  it('rejects a message whose Message body was tampered with after signing', async () => {
    const { options } = opts();
    const message = buildSignedNotification({ message: '{"AlarmName":"benign"}' });
    const tampered = { ...message, Message: '{"AlarmName":"landfall-prod-log-ingest-daily"}' };
    await expect(verifySnsEnvelope(tampered, options)).resolves.toEqual({
      ok: false,
      reason: 'signature_invalid',
    });
  });

  it('rejects a Subject added after signing', async () => {
    const { options } = opts();
    const message = buildSignedNotification();
    await expect(
      verifySnsEnvelope({ ...message, Subject: 'injected' }, options),
    ).resolves.toEqual({ ok: false, reason: 'signature_invalid' });
  });
});

describe('REJECTION 3 — wrong topic ARN, and it costs NO network call (§6 step 4)', () => {
  it('rejects a validly-signed message published on somebody else\'s topic', async () => {
    const { options, calls } = opts();
    const message = buildSignedNotification({
      topicArn: 'arn:aws:sns:test-region-1:999999999999:someone-elses-topic',
    });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'topic_arn_mismatch',
    });
    // The load-bearing assertion: no certificate was fetched. Reaching the
    // network requires already knowing our exact topic ARN.
    expect(calls).toHaveLength(0);
  });

  it('FAILS CLOSED when the expected ARN is unset — an empty pin matches nothing', async () => {
    const { options, calls } = opts({ expectedTopicArn: '' });
    const message = buildSignedNotification({ topicArn: '' });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'topic_arn_mismatch',
    });
    expect(calls).toHaveLength(0);
  });

  it('is exact string equality — a prefix of the real ARN does not match', async () => {
    const { options } = opts();
    const message = buildSignedNotification({
      topicArn: TEST_TOPIC_ARN.slice(0, -1),
    });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'topic_arn_mismatch',
    });
  });
});

describe('REJECTION 4 — SignatureVersion 1 (deprecated RSA-SHA1)', () => {
  it('rejects version 1 before any cert fetch', async () => {
    const { options, calls } = opts();
    const message = buildSignedNotification({ signatureVersion: '1' });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'unsupported_signature_version',
    });
    expect(calls).toHaveLength(0);
  });
});

describe('REJECTION 5 — stale / future timestamp (±1h freshness)', () => {
  it('rejects a timestamp more than an hour old', async () => {
    const { options, calls } = opts();
    const message = buildSignedNotification({
      timestamp: new Date(Date.now() - FRESHNESS_WINDOW_MS - 60_000).toISOString(),
    });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'stale_timestamp',
    });
    expect(calls).toHaveLength(0);
  });

  it('rejects a timestamp more than an hour in the future', async () => {
    const { options } = opts();
    const message = buildSignedNotification({
      timestamp: new Date(Date.now() + FRESHNESS_WINDOW_MS + 60_000).toISOString(),
    });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'stale_timestamp',
    });
  });

  it('rejects an unparseable timestamp', async () => {
    const { options } = opts();
    const message = buildSignedNotification({ timestamp: 'yesterday-ish' });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'stale_timestamp',
    });
  });

  it('accepts a timestamp just inside the window', async () => {
    const { options } = opts();
    const message = buildSignedNotification({
      timestamp: new Date(Date.now() - FRESHNESS_WINDOW_MS + 60_000).toISOString(),
    });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({ ok: true });
  });
});

describe('REJECTION 6 — hostile SigningCertURL, rejected before the fetch', () => {
  it.each([
    ['suffix-appended host', 'https://sns.test-region-1.amazonaws.com.evil.tld/x.pem'],
    ['host in query', 'https://evil.tld/?u=sns.test-region-1.amazonaws.com'],
    ['embedded credentials', 'https://user:pass@evil.tld/x.pem'],
    ['plaintext http', 'http://sns.test-region-1.amazonaws.com/x.pem'],
    ['wrong region', 'https://sns.eu-west-1.amazonaws.com/x.pem'],
    ['china partition', 'https://sns.test-region-1.amazonaws.com.cn/x.pem'],
    ['not a .pem', 'https://sns.test-region-1.amazonaws.com/evil.txt'],
  ])('rejects %s with NO outbound request', async (_label, certUrl) => {
    const { options, calls } = opts();
    const message = buildSignedNotification({ signingCertUrl: certUrl });
    await expect(verifySnsEnvelope(message, options)).resolves.toEqual({
      ok: false,
      reason: 'cert_url_rejected',
    });
    expect(calls).toHaveLength(0);
  });
});

describe('REJECTION 7 — the cert host is unreachable', () => {
  it('rejects rather than falling open when the fetch fails', async () => {
    const failing = failingCertFetcher();
    const message = buildSignedNotification();
    const result = await verifySnsEnvelope(message, {
      expectedTopicArn: TEST_TOPIC_ARN,
      region: TEST_REGION,
      fetchCert: failing.fetcher,
      cache: new CertCache(),
    });
    expect(result).toEqual({ ok: false, reason: 'cert_fetch_failed' });
    expect(failing.calls).toHaveLength(1);
  });

  it('rejects when the fetched bytes are not a usable key', async () => {
    const message = buildSignedNotification();
    const result = await verifySnsEnvelope(message, {
      expectedTopicArn: TEST_TOPIC_ARN,
      region: TEST_REGION,
      fetchCert: async () => 'this is not a pem',
      cache: new CertCache(),
    });
    expect(result).toEqual({ ok: false, reason: 'cert_fetch_failed' });
  });
});

describe('REJECTION 8 — malformed payloads never reach the verifier (FR-008)', () => {
  it.each([
    ['an empty object', {}],
    ['a bare string', 'not json at all'],
    ['null', null],
    ['an array', []],
    ['an unknown Type', { Type: 'SomethingElse', MessageId: '00000000-0000-4000-8000-000000000001' }],
    ['a Notification missing Signature', {
      Type: 'Notification',
      MessageId: '00000000-0000-4000-8000-000000000002',
      TopicArn: TEST_TOPIC_ARN,
      Message: 'x',
      Timestamp: new Date().toISOString(),
      SignatureVersion: '2',
      SigningCertURL: TEST_CERT_URL,
    }],
    ['a SubscriptionConfirmation missing SubscribeURL', {
      Type: 'SubscriptionConfirmation',
      MessageId: '00000000-0000-4000-8000-000000000003',
      TopicArn: TEST_TOPIC_ARN,
      Message: 'x',
      Timestamp: new Date().toISOString(),
      SignatureVersion: '2',
      Signature: 'AAAA',
      SigningCertURL: TEST_CERT_URL,
      Token: 'tok',
    }],
    ['a SignatureVersion outside {1,2}', {
      Type: 'Notification',
      MessageId: '00000000-0000-4000-8000-000000000004',
      TopicArn: TEST_TOPIC_ARN,
      Message: 'x',
      Timestamp: new Date().toISOString(),
      SignatureVersion: '99',
      Signature: 'AAAA',
      SigningCertURL: TEST_CERT_URL,
    }],
  ])('rejects %s at the envelope schema', (_label, body) => {
    expect(parseSnsEnvelope(body)).toBeNull();
  });

  it('accepts a well-formed envelope (the schema is not simply refusing everything)', () => {
    expect(parseSnsEnvelope(buildSignedNotification())).not.toBeNull();
  });

  it('strips unknown keys rather than letting them reach the canonical string', () => {
    const parsed = parseSnsEnvelope({
      ...buildSignedNotification(),
      EvilExtra: 'ignore me',
    });
    expect(parsed).not.toBeNull();
    expect(parsed as Record<string, unknown>).not.toHaveProperty('EvilExtra');
  });
});

describe('the x-amz-sns-message-type pre-filter (§6 step 2)', () => {
  it.each(['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'])(
    'accepts %s',
    (value) => expect(isSnsMessageType(value)).toBe(true),
  );

  it.each([undefined, '', 'notification', 'Whatever', 42, ['Notification']])(
    'rejects %p',
    (value) => expect(isSnsMessageType(value)).toBe(false),
  );
});

describe('preflight ordering — the load-bearing property of §6', () => {
  it('is pure: steps 4-7 do no I/O whatsoever', () => {
    // No fetcher is supplied at all. If any of these steps touched the network
    // this would throw or hang.
    const result = preflightSnsEnvelope(buildSignedNotification({ signatureVersion: '1' }), {
      expectedTopicArn: TEST_TOPIC_ARN,
      region: TEST_REGION,
    });
    expect(result).toEqual({ ok: false, reason: 'unsupported_signature_version' });
  });

  it('checks the topic ARN BEFORE the signature version', () => {
    const result = preflightSnsEnvelope(
      buildSignedNotification({ topicArn: 'arn:other', signatureVersion: '1' }),
      { expectedTopicArn: TEST_TOPIC_ARN, region: TEST_REGION },
    );
    expect(result).toEqual({ ok: false, reason: 'topic_arn_mismatch' });
  });

  it('checks freshness BEFORE the cert URL', () => {
    const result = preflightSnsEnvelope(
      buildSignedNotification({
        timestamp: '1999-01-01T00:00:00.000Z',
        signingCertUrl: 'https://evil.tld/x.pem',
      }),
      { expectedTopicArn: TEST_TOPIC_ARN, region: TEST_REGION },
    );
    expect(result).toEqual({ ok: false, reason: 'stale_timestamp' });
  });
});

describe('the certificate cache is bounded and TTL\'d (§3 rule 7)', () => {
  it('fetches once and serves the rest from cache', async () => {
    const stub = stubCertFetcher();
    const cache = new CertCache();
    const options = {
      expectedTopicArn: TEST_TOPIC_ARN,
      region: TEST_REGION,
      fetchCert: stub.fetcher,
      cache,
    };
    await verifySnsEnvelope(buildSignedNotification(), options);
    await verifySnsEnvelope(buildSignedNotification(), options);
    await verifySnsEnvelope(buildSignedNotification(), options);
    expect(stub.calls).toHaveLength(1);
  });

  it('never grows past its entry cap', () => {
    const cache = new CertCache(8);
    for (let i = 0; i < 100; i += 1) {
      cache.set(`https://sns.test-region-1.amazonaws.com/${i}.pem`, 'pem');
    }
    expect(cache.size).toBe(8);
  });

  it('expires an entry after its TTL rather than holding it forever', () => {
    let now = 0;
    const cache = new CertCache(8, 1000, () => now);
    cache.set('u', 'pem');
    expect(cache.get('u')).toBe('pem');
    now = 1001;
    expect(cache.get('u')).toBeUndefined();
  });
});
