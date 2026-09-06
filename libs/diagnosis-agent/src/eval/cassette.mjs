// Model-level cassette (US5). The Strands Agent calls `model.streamAggregated()`,
// an async generator that YIELDS stream events and RETURNS a final value
// (metadata/usage). We capture both and propagate them (record), then replay both
// with no model call (CI-deterministic).
/** @template T @param {T} v @returns {T} */
function safeClone(v) { try { return JSON.parse(JSON.stringify(v)); } catch { return v; } }

/** One recorded `streamAggregated` call: the events it yielded and the value it returned.
 * @typedef {{ events: unknown[]; ret: unknown }} CassetteCall */

/** Proxy over a real model; `.calls` = [{ events, ret }] per streamAggregated call.
 * @param {import('@strands-agents/sdk').Model} inner */
export function recordingModel(inner) {
  /** @type {CassetteCall[]} */
  const calls = [];
  return new Proxy(inner, {
    get(target, prop, recv) {
      if (prop === 'calls') return calls;
      if (prop === 'streamAggregated') {
        /** @param {Parameters<import('@strands-agents/sdk').Model['streamAggregated']>} args */
        return async function* (...args) {
          const it = inner.streamAggregated(...args);
          /** @type {unknown[]} */
          const events = [];
          let r = await it.next();
          while (!r.done) { events.push(safeClone(r.value)); yield r.value; r = await it.next(); }
          const ret = safeClone(r.value);
          calls.push({ events, ret });
          return r.value; // propagate the generator's return value (usage/metadata)
        };
      }
      return Reflect.get(target, prop, recv);
    },
  });
}

/** Replay a recorded cassette; never touches a model.
 * @param {CassetteCall[]} cassette */
export function replayModel(cassette) {
  let i = 0;
  const target = {
    getConfig: () => ({ replay: true }),
    updateConfig: () => {},
    countTokens: () => Promise.resolve(0),
    async *streamAggregated() {
      const call = cassette[i++] ?? { events: [], ret: { metadata: { usage: {} } } };
      for (const ev of call.events) yield ev;
      return call.ret;
    },
  };
  return new Proxy(target, { get: (t, p, r) => (p in t ? Reflect.get(t, p, r) : (() => undefined)) });
}
