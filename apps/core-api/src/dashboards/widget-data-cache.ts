// widget-data-cache.ts — feature 20260904-130050 (canvas widgets v3). A short,
// per-process cache over rendered widget data so every viewer of one room on one
// live interval does not re-run the same provider read. Keyed by TENANT + module +
// descriptor + connection + window bucket: the organization is the authorization
// boundary the data endpoint already enforces (member of the org), so sharing a
// hit inside it leaks nothing across it. Recorded honestly (research.md R12 #8): a
// cache hit skips that viewer's own credential-wall render and its audit record.
export interface CachedEntry<T> {
  value: T;
  expiresAt: number;
}

export class WidgetDataCache<T = unknown> {
  private readonly entries = new Map<string, CachedEntry<T>>();
  constructor(
    private readonly ttlMs = 5_000,
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 2_000,
  ) {}

  static key(parts: { tenantId: string; moduleId: string; descriptor: unknown; connectionId?: string; fromMs: number; toMs: number; bucketMs?: number }): string {
    const bucket = parts.bucketMs ?? 5_000;
    const from = Math.floor(parts.fromMs / bucket);
    const to = Math.floor(parts.toMs / bucket);
    return `${parts.tenantId}|${parts.moduleId}|${JSON.stringify(parts.descriptor)}|${parts.connectionId ?? ''}|${from}|${to}`;
  }

  get(key: string): T | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    if (e.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return e.value;
  }

  set(key: string, value: T): void {
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  /** Dedupe concurrent renders of the same key while one is in flight. */
  async getOrCompute(key: string, compute: () => Promise<T>): Promise<T> {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = compute()
      .then((v) => {
        this.set(key, v);
        return v;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
  private readonly inflight = new Map<string, Promise<T>>();

  get size(): number {
    return this.entries.size;
  }
}
