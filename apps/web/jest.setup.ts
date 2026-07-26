// Minimal browser-ish globals for pure web unit tests running under the node
// jest environment (no jsdom in this repo). Only what the layout modules touch.
class MemoryStorage {
  private store = new Map<string, string>();
  getItem(k: string): string | null {
    return this.store.has(k) ? (this.store.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.store.set(k, String(v));
  }
  removeItem(k: string): void {
    this.store.delete(k);
  }
  clear(): void {
    this.store.clear();
  }
}

const g = globalThis as unknown as {
  window?: { localStorage: MemoryStorage; innerWidth: number };
  localStorage?: MemoryStorage;
};
if (!g.window) {
  g.window = { localStorage: new MemoryStorage(), innerWidth: 1440 };
}
if (!g.localStorage) {
  g.localStorage = g.window.localStorage;
}
