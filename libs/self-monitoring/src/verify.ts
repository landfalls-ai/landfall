// verify.ts — proof that AWS SNS published this message on OUR topic (FR-005).
//
// The trust model in one paragraph (contracts/sns-ingest.md §0): the endpoint is
// publicly reachable and presents no bearer token, because SNS cannot set
// request headers and a token in the URL would be written in plaintext into
// Caddy's access logs, SNS's subscription attributes, and delivery-status
// records. Authentication is instead cryptographic proof of origin.
//
// TWO checks, and BOTH are mandatory:
//
//   * The SIGNATURE alone proves only "AWS signed this". Anyone with an AWS
//     account can create their own topic and get AWS to sign THEIR message with
//     a genuine, chain-valid AWS certificate.
//   * The TOPIC ARN alone proves nothing — it is attacker-supplied text.
//
// Together they establish "AWS SNS published this on our topic", which is the
// actual claim the endpoint needs.
//
// Checks run in COST ORDER (contracts/sns-ingest.md §6). That ordering is part
// of the contract, not an optimization: steps 4-7 are pure in-process string
// work, so an unauthenticated flood is rejected on string comparisons and never
// reaches the network or the database.

import { createPublicKey, createVerify, type KeyObject } from 'node:crypto';
import { buildCanonicalString, type SignableMessage } from './canonical';
import { validateAwsSnsUrl } from './cert-url';
import { CertCache, fetchCertificate, type CertFetcher } from './cert';

/**
 * Why verification failed. Recorded in the AUDIT LOG only — the HTTP response is
 * a uniform, reason-free 401 for every one of these, because telling an attacker
 * which check they failed hands them an oracle (contracts/sns-ingest.md §7).
 */
export type VerifyRejection =
  | 'topic_arn_mismatch'
  | 'unsupported_signature_version'
  | 'stale_timestamp'
  | 'cert_url_rejected'
  | 'cert_fetch_failed'
  | 'signature_invalid'
  | 'unknown_message_type';

export type VerifyResult = { ok: true } | { ok: false; reason: VerifyRejection };

export interface VerifyOptions {
  /** `SELFMON_SNS_TOPIC_ARN`. Compared by exact string equality. */
  expectedTopicArn: string;
  /** `SELFMON_AWS_REGION` — pins the anchored signing-cert host. */
  region: string;
  /** Injected so tests never touch the network. Defaults to the real fetcher. */
  fetchCert?: CertFetcher;
  /** Shared bounded cert cache. */
  cache?: CertCache;
  /** Injectable clock for the freshness window. */
  now?: () => number;
}

/** Freshness window (contracts/sns-ingest.md §2): ±1h of now. */
export const FRESHNESS_WINDOW_MS = 60 * 60 * 1000;

/** Process-wide default cache — bounded to 8 entries / 24h (see cert.ts). */
const defaultCertCache = new CertCache();

/**
 * The cheap, pure-in-process half of verification: steps 4-7 of the pipeline.
 * Split out and exported so callers (and tests) can assert that a rejection here
 * happens BEFORE any certificate fetch is attempted.
 */
export function preflightSnsEnvelope(
  message: SignableMessage,
  options: Pick<VerifyOptions, 'expectedTopicArn' | 'region' | 'now'>,
): VerifyResult {
  const now = options.now ?? Date.now;

  // Step 4 — the topic-ARN pin. First because it is the single most selective
  // check in the pipeline and costs one string comparison: reaching the cert
  // fetch at all requires the caller to already know our exact topic ARN.
  // An empty expected ARN can NEVER match (fail closed, never fall open).
  if (
    options.expectedTopicArn === '' ||
    message['TopicArn'] !== options.expectedTopicArn
  ) {
    return { ok: false, reason: 'topic_arn_mismatch' };
  }

  // Step 5 — reject the deprecated SHA-1 signature version. The topic is
  // configured with `signature_version = 2` in Terraform, so genuine traffic is
  // always '2'; accepting '1' would keep a weaker algorithm reachable for free.
  if (message['SignatureVersion'] !== '2') {
    return { ok: false, reason: 'unsupported_signature_version' };
  }

  // Step 6 — freshness. Bounds replay to a window, which is also what lets the
  // MessageId dedup lookup (data-model.md §4.1) be a cheap 2h-bounded query
  // instead of a scan of all history.
  const timestamp = Date.parse(String(message['Timestamp']));
  if (Number.isNaN(timestamp)) {
    return { ok: false, reason: 'stale_timestamp' };
  }
  if (Math.abs(now() - timestamp) > FRESHNESS_WINDOW_MS) {
    return { ok: false, reason: 'stale_timestamp' };
  }

  // Step 7 — the anchored signing-cert host allow-list (cert-url.ts).
  const certUrl = validateAwsSnsUrl(
    String(message['SigningCertURL']),
    options.region,
    true,
  );
  if (!certUrl.ok) {
    return { ok: false, reason: 'cert_url_rejected' };
  }

  return { ok: true };
}

/**
 * Full verification: the cheap preflight, then (only if it passes) the cert
 * fetch and the RSA-SHA256 signature check over the canonical string.
 */
export async function verifySnsEnvelope(
  message: SignableMessage,
  options: VerifyOptions,
): Promise<VerifyResult> {
  const preflight = preflightSnsEnvelope(message, options);
  if (!preflight.ok) {
    return preflight;
  }

  const canonical = buildCanonicalString(message);
  if (canonical === null) {
    return { ok: false, reason: 'unknown_message_type' };
  }

  const cache = options.cache ?? defaultCertCache;
  const certUrl = String(message['SigningCertURL']);

  let pem = cache.get(certUrl);
  if (pem === undefined) {
    try {
      pem = await (options.fetchCert ?? fetchCertificate)(certUrl);
    } catch {
      return { ok: false, reason: 'cert_fetch_failed' };
    }
    cache.set(certUrl, pem);
  }

  let publicKey: KeyObject;
  try {
    // Accepts both an X.509 certificate PEM (what AWS actually serves) and a
    // bare SPKI public-key PEM, so the tests can sign with a throwaway key
    // without the verifier needing a test-only branch.
    publicKey = createPublicKey(pem);
  } catch {
    return { ok: false, reason: 'cert_fetch_failed' };
  }

  let valid = false;
  try {
    valid = createVerify('RSA-SHA256')
      .update(canonical, 'utf8')
      .verify(publicKey, String(message['Signature']), 'base64');
  } catch {
    // A malformed base64 signature throws rather than returning false.
    valid = false;
  }

  return valid ? { ok: true } : { ok: false, reason: 'signature_invalid' };
}
