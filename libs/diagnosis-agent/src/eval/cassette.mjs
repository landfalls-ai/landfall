// Model-level cassette (US5). The Strands Agent calls `model.streamAggregated()`,
// an async generator that YIELDS stream events and RETURNS a final value
// (metadata/usage). We capture both and propagate them (record), then replay both
// with no model call (CI-deterministic).
function safeClone(v) { try { return JSON.parse(JSON.stringify(v)); } catch { return v; } }

/** Proxy over a real model; `.calls` = [{ events, ret }] per streamAggregated call. */
export function recordingModel(inner) {
  const calls = [];
  return new Proxy(inner, {
    get(target, prop, recv) {
      if (prop === 'calls') return calls;
      if (prop === 'streamAggregated') {
        return async function* (...args) {
          const it = inner.streamAggregated(...args);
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

/** Replay a recorded cassette; never touches a model. */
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
