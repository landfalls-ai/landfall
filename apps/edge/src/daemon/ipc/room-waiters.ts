// room-waiters.ts — who is waiting for a room to change, and the generation
// counter that tells them it has (specs/20260914-090029-edge-desktop-parity,
// transport-seam §4).
//
// `room.events` is a long-poll: the panel's transport asks "anything after
// this?" and the daemon holds the answer open until something is. This is the
// registry that wakes those calls. It is deliberately dumb — one monotonic
// `generation` per incident, bumped by whoever changed the room (a mirror
// write, a frame refresh, a delivery, a voice partial), and a list of
// resolvers to run when it bumps. The CONTENT of the answer is the read
// verb's business; this only says "now".
//
// Bounded on both axes: a waiter always resolves by its own timeout even if
// nothing ever happens, and the registry holds nothing between waits, so a
// panel that stops polling leaves no trace here.

export class RoomWaiters {
  private readonly generations = new Map<string, number>();
  private readonly waiters = new Map<string, Set<() => void>>();

  /** The current generation for an incident; `0` before anything happened. */
  generation(incidentId: string): number {
    return this.generations.get(incidentId) ?? 0;
  }

  /** Something about the room changed: bump and wake everyone waiting on it. */
  notify(incidentId: string): number {
    const next = this.generation(incidentId) + 1;
    this.generations.set(incidentId, next);
    const pending = this.waiters.get(incidentId);
    if (pending) {
      this.waiters.delete(incidentId);
      for (const wake of pending) wake();
    }
    return next;
  }

  /**
   * Resolve when the incident's generation moves past `sinceGeneration`, or
   * after `timeoutMs`, whichever is first. Resolves IMMEDIATELY when the
   * caller is already behind — the panel's transport never waits on data it
   * could have had.
   */
  wait(incidentId: string, sinceGeneration: number, timeoutMs: number): Promise<void> {
    if (this.generation(incidentId) > sinceGeneration) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const wake = (): void => {
        if (timer) clearTimeout(timer);
        resolve();
      };
      const set = this.waiters.get(incidentId) ?? new Set<() => void>();
      set.add(wake);
      this.waiters.set(incidentId, set);
      timer = setTimeout(() => {
        set.delete(wake);
        if (set.size === 0 && this.waiters.get(incidentId) === set) this.waiters.delete(incidentId);
        resolve();
      }, Math.max(0, timeoutMs));
      // A held-open poll must never be the reason the daemon cannot exit.
      timer.unref?.();
    });
  }

  /** Wake everyone without a change — used when the room is left. */
  release(incidentId: string): void {
    const pending = this.waiters.get(incidentId);
    if (!pending) return;
    this.waiters.delete(incidentId);
    for (const wake of pending) wake();
  }
}

/** A bounded ring of the last N voice partials for an incident, each stamped
 * with a monotonic `voiceSeq` so a poller can ask for "newer than mine". */
export class VoiceRing {
  private readonly rings = new Map<string, Array<{ voiceSeq: number; payload: unknown }>>();
  private nextSeq = 1;

  constructor(private readonly capacity = 50) {}

  push(incidentId: string, payload: unknown): number {
    const ring = this.rings.get(incidentId) ?? [];
    const voiceSeq = this.nextSeq++;
    ring.push({ voiceSeq, payload });
    while (ring.length > this.capacity) ring.shift();
    this.rings.set(incidentId, ring);
    return voiceSeq;
  }

  since(incidentId: string, afterVoiceSeq: number): Array<{ voiceSeq: number; payload: unknown }> {
    return (this.rings.get(incidentId) ?? []).filter((p) => p.voiceSeq > afterVoiceSeq);
  }

  clear(incidentId: string): void {
    this.rings.delete(incidentId);
  }
}
