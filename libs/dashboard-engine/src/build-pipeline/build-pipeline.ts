// build-pipeline.ts — the BUILD-TIME sandbox boundary. (Feature 003, T020.)
// Ports the reference engine's build-pipeline.js, generalized to Landfall scope +
// folding in WAT->wasm compilation (the agent authors source; we compile it).
//
// Steps:
//   1. compile the agent's WAT to WebAssembly (wabt)
//   2. validate: it compiles AND imports ONLY allowlisted host fns (rejects
//      raw WASI sockets/fs) AND declares a bounded memory within MAX_MEMORY_PAGES
//   3. check the required export ABI is present
//   4. sha256 the artifact (the content id the runtime host verifies)
//   5. sign a manifest binding {hash, scope, exports} with the build key
//   6. publish artifact + manifest to the signed registry
//
// A malicious agent cannot get past step 2 with forbidden imports or an
// unbounded memory, and cannot forge a manifest (no signing key).

import { createHash } from 'node:crypto';
import { IMPORT_ALLOWLIST, MAX_MEMORY_PAGES, REQUIRED_EXPORTS } from '../abi/abi';
import type { ManifestBody, ModuleManifest, Scope } from '../manifest/manifest';
import type { ModuleRegistry } from '../registry/registry';
import { sha256, signManifest, type KeyProvider } from '../signing/signing';
import type { GeneratedCode } from '../ports/ports';
import { readDeclaredMemory } from './wasm-inspect';

// Self-contained typing for the subset of the WebAssembly API we use, accessed
// via globalThis so no ambient DOM/global lib is required (project lib is ES2023,
// and the type must resolve when other projects import this source).
interface WasmModule {
  readonly __brand: 'WebAssembly.Module';
}
interface WasmImportDesc {
  module: string;
  name: string;
}
interface WasmExportDesc {
  name: string;
}
const WA = (globalThis as unknown as {
  WebAssembly: {
    compile(bytes: Uint8Array): Promise<WasmModule>;
    Module: {
      imports(m: WasmModule): WasmImportDesc[];
      exports(m: WasmModule): WasmExportDesc[];
    };
  };
}).WebAssembly;

export type BuildErrorKind = 'compile' | 'import-denied' | 'missing-export' | 'memory-limit';

export class BuildError extends Error {
  constructor(
    readonly kind: BuildErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'BuildError';
  }
}

// wabt's default export is an initializer returning the toolkit; cache it.
let wabtPromise: Promise<{ parseWat: (name: string, wat: string) => { toBinary: (opts: object) => { buffer: Uint8Array }; }; }> | null = null;
async function getWabt() {
  if (!wabtPromise) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('wabt');
    // wabt is published ESM-first: under CJS `require` its initializer arrives as
    // `mod.default`, not `mod` itself. Older/UMD builds expose the function as the
    // module export directly. Accept both, or every widget build fails at runtime
    // with "wabt toolkit unavailable: init is not a function" — which is exactly
    // what the live dev box did: the whole dashboard-engine build path (the signed
    // WAT->wasm widget modules) 422'd on every request, so no query-backed stat/
    // chart/table/logView/timeline widget could be built at all.
    const init = typeof mod === 'function' ? mod : mod?.default;
    if (typeof init !== 'function') {
      throw new Error(`wabt export is not an initializer (got ${typeof (mod?.default ?? mod)})`);
    }
    wabtPromise = init();
  }
  return wabtPromise as NonNullable<typeof wabtPromise>;
}

/** Compile agent WAT source to a wasm artifact, or throw a compile BuildError. */
export async function compile(code: GeneratedCode): Promise<Uint8Array> {
  let wabt;
  try {
    wabt = await getWabt();
  } catch (e) {
    throw new BuildError('compile', `wabt toolkit unavailable: ${(e as Error).message}`);
  }
  try {
    const module = wabt.parseWat(`${code.name}.wat`, code.wat);
    const { buffer } = module.toBinary({});
    return Uint8Array.from(buffer);
  } catch (e) {
    throw new BuildError('compile', `${code.name}: not valid WebAssembly text — ${(e as Error).message}`);
  }
}

export interface BuildInput {
  code: GeneratedCode;
  scope: Scope;
}

/** Compile → validate → check exports → hash → sign → publish. Returns the signed manifest. */
export async function buildModule(
  input: BuildInput,
  keys: KeyProvider,
  registry: ModuleRegistry,
): Promise<ModuleManifest> {
  const { code, scope } = input;
  const wasm = await compile(code);

  // (2)+(3): the artifact-level checks, shared with `adoptModule` so an artifact
  // compiled in another process is re-validated exactly as one built here.
  const exports = await validateArtifact(wasm, code.name);

  // (4) hash + stable id (derived from name+tenant, so a rebuild overwrites in place)
  const hash = sha256(wasm);
  const moduleId = 'mod_' + createHash('sha256').update(`${code.name}|${scope.tenantId}`).digest('hex').slice(0, 12);

  // (5) sign
  const body: ManifestBody = {
    moduleId,
    hash,
    scope,
    exports,
    signedBy: keys.keyId,
    createdAt: new Date().toISOString(),
  };
  const manifest = signManifest(body, keys);

  // (6) publish
  registry.put(moduleId, wasm, manifest);
  return manifest;
}

/**
 * The build-time checks that apply to a compiled artifact regardless of where it
 * was compiled: it compiles, imports ONLY allowlisted host functions, declares a
 * bounded memory within MAX_MEMORY_PAGES, and exposes the required export ABI.
 * Returns the artifact's export names. Throws a `BuildError` on any violation.
 */
export async function validateArtifact(wasm: Uint8Array, name: string): Promise<string[]> {
  // (2a) compile + import allowlist
  let module: WasmModule;
  try {
    module = await WA.compile(wasm);
  } catch (e) {
    throw new BuildError('compile', `${name}: artifact did not compile — ${(e as Error).message}`);
  }
  const imports = WA.Module.imports(module).map((i) => `${i.module}.${i.name}`);
  const forbidden = imports.filter((i) => !IMPORT_ALLOWLIST.has(i));
  if (forbidden.length) {
    throw new BuildError('import-denied', `${name}: imports outside allowlist: ${forbidden.join(', ')}`);
  }

  // (2b) bounded memory
  const mem = readDeclaredMemory(wasm);
  if (!mem || mem.max === undefined) {
    throw new BuildError('memory-limit', `${name}: module must declare a bounded (max) memory`);
  }
  if (mem.max > MAX_MEMORY_PAGES) {
    throw new BuildError('memory-limit', `${name}: declared memory max ${mem.max} exceeds cap ${MAX_MEMORY_PAGES}`);
  }

  // (3) required exports
  const exports = WA.Module.exports(module).map((e) => e.name);
  const missing = REQUIRED_EXPORTS.filter((e) => !exports.includes(e));
  if (missing.length) {
    throw new BuildError('missing-export', `${name}: missing required exports: ${missing.join(', ')}`);
  }
  return exports;
}

/**
 * A compiled, signed module as it travels between processes (pluggable-core,
 * `WidgetExecutor.publish`). The manifest alone cannot run anything — the registry
 * stores the artifact bytes next to it — so a publication carries both.
 */
export interface ModulePublication {
  manifest: ModuleManifest;
  artifact: Uint8Array;
}

/**
 * Adopt a module compiled and signed ELSEWHERE into this process's registry
 * (pluggable-core: the sandbox worker receiving a publication from core-api, or an
 * executor that owns its own registry). The integrity property the runtime host
 * relies on is re-established locally: `sha256(artifact)` must equal
 * `manifest.hash`, the artifact passes every build-time check again
 * (`validateArtifact`), the manifest's declared exports must match the artifact's,
 * and the body is re-signed under THIS process's key so `ModuleRegistry.getManifest`
 * verifies it. Nothing in the body changes (moduleId, hash, scope, exports,
 * signedBy, createdAt), only `sig`, so provenance and results are identical
 * wherever the module runs. ed25519 signatures are deterministic, so adopting
 * under the key that signed it yields the very same manifest.
 *
 * Trust in the SENDER is the transport's job (the worker's bearer-token guard);
 * this function only guarantees that what runs is exactly what was hashed.
 */
export async function adoptModule(
  publication: ModulePublication,
  keys: KeyProvider,
  registry: ModuleRegistry,
): Promise<ModuleManifest> {
  const { manifest, artifact } = publication;
  const { sig: _sig, ...body } = manifest;
  void _sig;
  const actualHash = sha256(artifact);
  if (actualHash !== body.hash) {
    throw new BuildError('compile', `${body.moduleId}: artifact hash ${actualHash} does not match manifest hash ${body.hash}`);
  }
  const exports = await validateArtifact(artifact, body.moduleId);
  if ([...body.exports].sort().join(',') !== [...exports].sort().join(',')) {
    throw new BuildError('missing-export', `${body.moduleId}: manifest exports do not match the artifact`);
  }
  const adopted = signManifest(body, keys);
  registry.put(body.moduleId, artifact, adopted);
  return adopted;
}
