// worker-runner.ts — runs one WASM phase inside a worker thread with a hard
// wall-clock timeout. (Feature 003, part of T021/T024.)
//
// Running untrusted WASM in a worker is what makes the CPU/time limit REAL: an
// infinite loop cannot be interrupted on the main thread, but the worker can be
// `terminate()`d. In production this worker runs inside the microVM/Kata-isolated
// sandbox-worker service (T026); here it is a plain worker thread — the same code
// path, minus the VM boundary.
//
// build_query and transform are run as independent instantiations: they share no
// module-internal state (transform only reads the data region the host writes),
// so splitting lets the host perform the credential-proxied fetch on the trusted
// main thread BETWEEN the two phases — the module never touches the network.

import { Worker } from 'node:worker_threads';

export class TimeoutError extends Error {}
export class WorkerRuntimeError extends Error {}

const WORKER_SRC = `
const { parentPort, workerData } = require('worker_threads');
const { wasmBytes, phase, args } = workerData;
try {
  const mod = new WebAssembly.Module(wasmBytes);
  const inst = new WebAssembly.Instance(mod, { env: { host_log() {} } });
  const ex = inst.exports;
  const mem = ex.memory;
  if (phase === 'build_query') {
    ex.build_query(args[0], args[1], args[2], args[3]);
    const d = new Int32Array(mem.buffer, 0, 4);
    parentPort.postMessage({ descriptor: [d[0], d[1], d[2], d[3]] });
  } else if (phase === 'transform-many') {
    // 20260904-130050: one instantiation, one transform call per series — the
    // module's transform only reads the data region the host writes, so running
    // it N times in one Worker is exactly the old per-call semantics without N
    // Worker spawns (senior design review, finding 7).
    const results = [];
    for (const values of args) {
      const ptr = ex.data_ptr();
      new Float64Array(mem.buffer, ptr, values.length).set(values);
      const n = ex.transform(values.length) | 0;
      const capacity = Math.max(0, Math.floor((mem.buffer.byteLength - ptr) / 8));
      const safeN = Math.max(0, Math.min(n, capacity));
      results.push({ produced: Array.from(new Float64Array(mem.buffer, ptr, safeN)), rawLen: n });
    }
    parentPort.postMessage({ results });
  } else {
    const values = args;
    const ptr = ex.data_ptr();
    new Float64Array(mem.buffer, ptr, values.length).set(values);
    const n = ex.transform(values.length) | 0;
    const capacity = Math.max(0, Math.floor((mem.buffer.byteLength - ptr) / 8));
    const safeN = Math.max(0, Math.min(n, capacity));
    const out = Array.from(new Float64Array(mem.buffer, ptr, safeN));
    parentPort.postMessage({ produced: out, rawLen: n });
  }
} catch (e) {
  parentPort.postMessage({ error: String(e && e.message ? e.message : e) });
}
`;

function runPhase<T>(wasmBytes: Uint8Array, phase: 'build_query' | 'transform' | 'transform-many', args: number[] | number[][], wallMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(WORKER_SRC, { eval: true, workerData: { wasmBytes, phase, args } });
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new TimeoutError(`phase ${phase} exceeded ${wallMs}ms`))), wallMs);
    worker.on('message', (m: { error?: string } & Record<string, unknown>) => {
      if (m && m.error) done(() => reject(new WorkerRuntimeError(m.error as string)));
      else done(() => resolve(m as T));
    });
    worker.on('error', (e) => done(() => reject(new WorkerRuntimeError(String(e.message ?? e)))));
  });
}

/** Run build_query(sourceId, operationId, resourceId, tenantId) → the (possibly forged) descriptor. */
export function runBuildQuery(wasmBytes: Uint8Array, ids: number[], wallMs: number): Promise<{ descriptor: number[] }> {
  return runPhase(wasmBytes, 'build_query', ids, wallMs);
}

/** Run transform over the fetched values → produced series + the module's claimed length. */
export function runTransform(wasmBytes: Uint8Array, values: number[], wallMs: number): Promise<{ produced: number[]; rawLen: number }> {
  return runPhase(wasmBytes, 'transform', values, wallMs);
}

/** Run transform once per series inside ONE worker (feature 20260904-130050). */
export async function runTransformMany(
  wasmBytes: Uint8Array,
  seriesValues: number[][],
  wallMs: number,
): Promise<Array<{ produced: number[]; rawLen: number }>> {
  const out = await runPhase<{ results: Array<{ produced: number[]; rawLen: number }> }>(wasmBytes, 'transform-many', seriesValues, wallMs);
  return out.results;
}
