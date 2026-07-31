// canonical.spec.ts (T012) — the exact string-to-sign, per contracts/sns-ingest.md §4.
//
// The `Subject` pair is the one that matters. Emitting `Subject\n\n` when the
// field is absent produces "signature invalid" for every alarm WITHOUT a subject
// while working perfectly for every alarm WITH one — a bug that sails through a
// careless test suite and only surfaces on the alert you actually needed.
import { buildCanonicalString } from '../src/canonical';

describe('buildCanonicalString — Notification (contracts/sns-ingest.md §4)', () => {
  const base = {
    Type: 'Notification',
    MessageId: 'msg-1',
    TopicArn: 'arn:aws:sns:us-east-1:0:t',
    Message: 'hello',
    Timestamp: '2026-07-31T00:00:00.000Z',
  };

  it('emits Message, MessageId, Timestamp, TopicArn, Type — in that exact order', () => {
    expect(buildCanonicalString(base)).toBe(
      'Message\nhello\n' +
        'MessageId\nmsg-1\n' +
        'Timestamp\n2026-07-31T00:00:00.000Z\n' +
        'TopicArn\narn:aws:sns:us-east-1:0:t\n' +
        'Type\nNotification\n',
    );
  });

  it('inserts the Subject pair between MessageId and Timestamp WHEN PRESENT', () => {
    expect(buildCanonicalString({ ...base, Subject: 'ALARM: landfall' })).toBe(
      'Message\nhello\n' +
        'MessageId\nmsg-1\n' +
        'Subject\nALARM: landfall\n' +
        'Timestamp\n2026-07-31T00:00:00.000Z\n' +
        'TopicArn\narn:aws:sns:us-east-1:0:t\n' +
        'Type\nNotification\n',
    );
  });

  it('omits the WHOLE Subject pair when absent — never "Subject\\n\\n"', () => {
    const canonical = buildCanonicalString(base) as string;
    expect(canonical).not.toContain('Subject');
    expect(canonical).not.toContain('Subject\n\n');
  });

  it('treats an explicitly-undefined Subject as absent (Zod represents it that way)', () => {
    expect(buildCanonicalString({ ...base, Subject: undefined })).toBe(
      buildCanonicalString(base),
    );
  });

  it('ignores fields that are not part of the signed set', () => {
    expect(
      buildCanonicalString({
        ...base,
        UnsubscribeURL: 'https://sns.us-east-1.amazonaws.com/?Action=Unsubscribe',
        Signature: 'AAAA',
        SigningCertURL: 'https://sns.us-east-1.amazonaws.com/x.pem',
        SignatureVersion: '2',
      }),
    ).toBe(buildCanonicalString(base));
  });
});

describe('buildCanonicalString — the two *Confirmation types', () => {
  const base = {
    MessageId: 'msg-2',
    TopicArn: 'arn:aws:sns:us-east-1:0:t',
    Message: 'You have chosen to subscribe',
    Timestamp: '2026-07-31T00:00:00.000Z',
    Token: 'tok',
    SubscribeURL: 'https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription',
  };

  it('SubscriptionConfirmation: Message, MessageId, SubscribeURL, Timestamp, Token, TopicArn, Type', () => {
    expect(buildCanonicalString({ ...base, Type: 'SubscriptionConfirmation' })).toBe(
      'Message\nYou have chosen to subscribe\n' +
        'MessageId\nmsg-2\n' +
        'SubscribeURL\nhttps://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription\n' +
        'Timestamp\n2026-07-31T00:00:00.000Z\n' +
        'Token\ntok\n' +
        'TopicArn\narn:aws:sns:us-east-1:0:t\n' +
        'Type\nSubscriptionConfirmation\n',
    );
  });

  it('UnsubscribeConfirmation uses the same order, differing only in Type', () => {
    const sub = buildCanonicalString({ ...base, Type: 'SubscriptionConfirmation' }) as string;
    const unsub = buildCanonicalString({ ...base, Type: 'UnsubscribeConfirmation' }) as string;
    expect(unsub).toBe(sub.replace('Type\nSubscriptionConfirmation\n', 'Type\nUnsubscribeConfirmation\n'));
  });
});

describe('buildCanonicalString — unknown type', () => {
  it('returns null rather than guessing a field order', () => {
    expect(buildCanonicalString({ Type: 'SomethingElse', Message: 'x' })).toBeNull();
  });
});
