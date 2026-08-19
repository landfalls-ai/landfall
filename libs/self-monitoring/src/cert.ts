// cert.ts — bounded, timed fetching of the SNS signing certificate
// (contracts/sns-ingest.md §3 rules 6 and 7).
//
// This is the ONLY outbound request the ingest path can make, and it is reached
// only AFTER the topic-ARN pin and the anchored host allow-list have both
// passed. Even so it is bounded on every axis a public endpoint can be attacked
// through: a 3s deadline, a 16 KB response cap, and a cache that can neither
// grow without bound nor serve a stale certificate forever.
//
// (These three properties are precisely why `sns-validator` could not be used as
// the crypto core: its cert fetch is a private closure with no timeout, no size
// cap, and a module-level cache that never evicts — research.md Decision 4.1.)
import { tracedFetch } from '@landfall/observability';

/** Fetches a PEM for `url`. Injectable so tests never touch the network. */
export type CertFetcher = (url: string) => Promise<string>;

/** Max bytes accepted from the certificate host. A real SNS cert is ~1.5 KB. */
export const CERT_MAX_BYTES = 16 * 1024;
/** Deadline for the whole cert fetch. */
export const CERT_TIMEOUT_MS = 3_000;
/** Cache bound. The host is pinned to one value, so this is effectively 1. */
export const CERT_CACHE_MAX_ENTRIES = 8;
/** Cache TTL — a cert we hold forever is a cert we cannot rotate away from. */
export const CERT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface CacheEntry {
  pem: string;
  fetchedAt: number;
}

/**
 * A bounded, TTL'd in-process certificate cache.
 *
 * Non-authoritative by design: losing it costs exactly one HTTPS fetch, so it
 * never needs to be shared across replicas or persisted.
 */
export class CertCache {
  private readonly entries = new Map<string, CacheEntry>();

  constructor(
    private readonly maxEntries: number = CERT_CACHE_MAX_ENTRIES,
    private readonly ttlMs: number = CERT_CACHE_TTL_MS,
    private readonly clock: () => number = Date.now,
  ) {}

  get(url: string): string | undefined {
    const entry = this.entries.get(url);
    if (!entry) {
      return undefined;
    }
    if (this.clock() - entry.fetchedAt > this.ttlMs) {
      this.entries.delete(url);
      return undefined;
    }
    // Refresh recency so `set`'s eviction is LRU rather than insertion-order.
    this.entries.delete(url);
    this.entries.set(url, entry);
    return entry.pem;
  }

  set(url: string, pem: string): void {
    this.entries.delete(url);
    this.entries.set(url, { pem, fetchedAt: this.clock() });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) {
        break;
      }
      this.entries.delete(oldest.value);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

/**
 * The production certificate fetcher: HTTPS with chain validation ON (Node's
 * default — never disabled), a hard deadline, and a streaming byte cap so a
 * hostile-but-allow-listed response cannot exhaust memory.
 */
export const fetchCertificate: CertFetcher = async (url: string) => {
  const response = await tracedFetch(url, {
    signal: AbortSignal.timeout(CERT_TIMEOUT_MS),
    redirect: 'error', // a redirect would escape the anchored-host check
  });

  if (!response.ok) {
    throw new Error(`certificate fetch failed with status ${response.status}`);
  }

  const body = response.body;
  if (!body) {
    throw new Error('certificate response had no body');
  }

  // Read incrementally and abort the moment the cap is exceeded, rather than
  // buffering first and checking afterwards.
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > CERT_MAX_BYTES) {
      await reader.cancel();
      throw new Error(`certificate exceeded ${CERT_MAX_BYTES} bytes`);
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
};
