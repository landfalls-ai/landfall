// sign.ts — a throwaway RSA keypair and a real SNS message signer (T011).
//
// TWO rules this fixture exists to enforce:
//
//   1. It REUSES the production canonical-string builder. If the tests had their
//      own copy, a wrong field order would agree with itself and every test would
//      pass against a verifier that rejects every real AWS message.
//   2. There is NO `NODE_ENV === 'test'` bypass in the verifier — not here, not
//      anywhere. These tests sign real messages with a real key and the real
//      RSA-SHA256 path runs for every one. The only thing tests override is the
//      already-config-driven host region (`SELFMON_AWS_REGION`), which points the
//      anchored allow-list at a stub host WITHOUT weakening it (quickstart.md §3).

import { generateKeyPairSync, createSign } from 'node:crypto';
import { buildCanonicalString } from '../../src/canonical';

/**
 * The stub region. The anchored pattern still applies in full — it just resolves
 * to `sns.test-region-1.amazonaws.com`, a host the stub fetcher serves and the
 * network never sees.
 */
export const TEST_REGION = 'test-region-1';
export const TEST_CERT_HOST = `sns.${TEST_REGION}.amazonaws.com`;
export const TEST_CERT_URL = `https://${TEST_CERT_HOST}/SimpleNotificationService-test.pem`;

export const TEST_TOPIC_ARN =
  'arn:aws:sns:test-region-1:123456789012:landfall-combined-alerts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});

/**
 * The "certificate" the stub fetcher serves. A bare SPKI public-key PEM rather
 * than an X.509 cert: `crypto.createPublicKey()` — which is what the verifier
 * uses — accepts both, so the production code path is identical either way and
 * no certificate-generation dependency is needed.
 */
export const TEST_CERT_PEM = publicKey
  .export({ type: 'spki', format: 'pem' })
  .toString();

/** A second, UNRELATED keypair — used to forge a "signed by someone else" message. */
const attacker = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const ATTACKER_PRIVATE_KEY = attacker.privateKey;
export const ATTACKER_CERT_PEM = attacker.publicKey
  .export({ type: 'spki', format: 'pem' })
  .toString();

/** A cert fetcher that serves the trusted PEM and records every call. */
export function stubCertFetcher(pem: string = TEST_CERT_PEM) {
  const calls: string[] = [];
  const fetcher = async (url: string): Promise<string> => {
    calls.push(url);
    return pem;
  };
  return { fetcher, calls };
}

/** A cert fetcher that always fails — the "cert host is down" case. */
export function failingCertFetcher() {
  const calls: string[] = [];
  const fetcher = async (url: string): Promise<string> => {
    calls.push(url);
    throw new Error('unreachable');
  };
  return { fetcher, calls };
}

export type RawMessage = Record<string, unknown> & { Type: string };

/**
 * Signs `message` with the trusted throwaway key, using the PRODUCTION canonical
 * builder. Pass `key` to sign with the attacker's key instead.
 */
export function signMessage(
  message: RawMessage,
  key = privateKey,
): RawMessage {
  const canonical = buildCanonicalString(message);
  if (canonical === null) {
    throw new Error(`cannot sign an unknown message type: ${message.Type}`);
  }
  const signature = createSign('RSA-SHA256')
    .update(canonical, 'utf8')
    .sign(key, 'base64');
  return { ...message, Signature: signature };
}

let counter = 0;
function nextMessageId(): string {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
}

interface BuildOptions {
  topicArn?: string;
  timestamp?: string;
  signatureVersion?: string;
  signingCertUrl?: string;
  messageId?: string;
  subject?: string;
  message?: string;
}

/** A validly-signed `Notification`, with any field overridable for a negative test. */
export function buildSignedNotification(options: BuildOptions = {}): RawMessage {
  const base: RawMessage = {
    Type: 'Notification',
    MessageId: options.messageId ?? nextMessageId(),
    TopicArn: options.topicArn ?? TEST_TOPIC_ARN,
    Message: options.message ?? '{"AlarmName":"test"}',
    Timestamp: options.timestamp ?? new Date().toISOString(),
    SignatureVersion: options.signatureVersion ?? '2',
    SigningCertURL: options.signingCertUrl ?? TEST_CERT_URL,
  };
  if (options.subject !== undefined) {
    base.Subject = options.subject;
  }
  return signMessage(base);
}

/** A validly-signed `SubscriptionConfirmation`. */
export function buildSignedSubscriptionConfirmation(
  options: BuildOptions & { subscribeUrl?: string } = {},
): RawMessage {
  const base: RawMessage = {
    Type: 'SubscriptionConfirmation',
    MessageId: options.messageId ?? nextMessageId(),
    TopicArn: options.topicArn ?? TEST_TOPIC_ARN,
    Message: options.message ?? 'You have chosen to subscribe to the topic …',
    Timestamp: options.timestamp ?? new Date().toISOString(),
    SignatureVersion: options.signatureVersion ?? '2',
    SigningCertURL: options.signingCertUrl ?? TEST_CERT_URL,
    Token: 'a'.repeat(64),
    SubscribeURL:
      options.subscribeUrl ??
      `https://${TEST_CERT_HOST}/?Action=ConfirmSubscription&Token=${'a'.repeat(64)}`,
  };
  return signMessage(base);
}
