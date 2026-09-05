// isolation.ts — the isolation seam for running a WASM phase. (Feature 003, T026.)
//
// The runtime host runs untrusted module phases through an IsolationRunner. Two
// implementations:
//   - InProcessIsolation (default): runs the phase in a Node worker thread with a
//     hard wall-clock timeout. Real CPU/time termination; NOT VM-grade escape
//     containment. Used for tests, dev, and CI.
//   - MicroVmIsolation: the PRODUCTION boundary — runs each phase inside a
//     microVM/Kata sandbox (research D2: Firecracker/Kata/gVisor) so a WASM-runtime
//     escape lands in a throwaway VM with no network and no credentials, not on a
//     shared host. Wired via infrastructure (out of scope for the in-repo engine);
//     the interface is what lets production swap it in without touching the host.

import { runBuildQuery, runTransform, runTransformMany } from './worker-runner';

export interface IsolationRunner {
  runBuildQuery(wasmBytes: Uint8Array, ids: number[], wallMs: number): Promise<{ descriptor: number[] }>;
  runTransform(wasmBytes: Uint8Array, values: number[], wallMs: number): Promise<{ produced: number[]; rawLen: number }>;
  /** Feature 20260904-130050: transform every series in one isolated run. Optional so an
   * injected runner without it degrades to per-series `runTransform` calls. */
  runTransformMany?(wasmBytes: Uint8Array, seriesValues: number[][], wallMs: number): Promise<Array<{ produced: number[]; rawLen: number }>>;
}

/** Default: worker-thread isolation with a hard timeout (real termination, no VM boundary). */
export class InProcessIsolation implements IsolationRunner {
  runBuildQuery(wasmBytes: Uint8Array, ids: number[], wallMs: number) {
    return runBuildQuery(wasmBytes, ids, wallMs);
  }
  runTransform(wasmBytes: Uint8Array, values: number[], wallMs: number) {
    return runTransform(wasmBytes, values, wallMs);
  }
  runTransformMany(wasmBytes: Uint8Array, seriesValues: number[][], wallMs: number) {
    return runTransformMany(wasmBytes, seriesValues, wallMs);
  }
}

/**
 * Production seam: run each phase inside a microVM/Kata sandbox. Delegates the
 * WASM drive to the in-process runner INSIDE the VM; the VM boundary is provided
 * by the deployment (Kata/Firecracker), not this repo. Left unconfigured here so
 * a misconfigured environment fails loudly rather than silently running untrusted
 * code without the VM boundary.
 */
export class MicroVmIsolation implements IsolationRunner {
  constructor(private readonly spawn?: IsolationRunner) {}
  private inner(): IsolationRunner {
    if (!this.spawn) {
      throw new Error('MicroVmIsolation not configured: provide a microVM-backed IsolationRunner (research D2)');
    }
    return this.spawn;
  }
  runBuildQuery(wasmBytes: Uint8Array, ids: number[], wallMs: number) {
    return this.inner().runBuildQuery(wasmBytes, ids, wallMs);
  }
  runTransform(wasmBytes: Uint8Array, values: number[], wallMs: number) {
    return this.inner().runTransform(wasmBytes, values, wallMs);
  }
  runTransformMany(wasmBytes: Uint8Array, seriesValues: number[][], wallMs: number) {
    const inner = this.inner();
    return inner.runTransformMany ? inner.runTransformMany(wasmBytes, seriesValues, wallMs) : Promise.all(seriesValues.map((v) => inner.runTransform(wasmBytes, v, wallMs)));
  }
}
