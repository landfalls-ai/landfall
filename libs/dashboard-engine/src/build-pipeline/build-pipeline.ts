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
    const init = require('wabt');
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

  // (2a) compile + import allowlist
  let module: WasmModule;
  try {
    module = await WA.compile(wasm);
  } catch (e) {
    throw new BuildError('compile', `${code.name}: artifact did not compile — ${(e as Error).message}`);
  }
  const imports = WA.Module.imports(module).map((i) => `${i.module}.${i.name}`);
  const forbidden = imports.filter((i) => !IMPORT_ALLOWLIST.has(i));
  if (forbidden.length) {
    throw new BuildError('import-denied', `${code.name}: imports outside allowlist: ${forbidden.join(', ')}`);
  }

  // (2b) bounded memory
  const mem = readDeclaredMemory(wasm);
  if (!mem || mem.max === undefined) {
    throw new BuildError('memory-limit', `${code.name}: module must declare a bounded (max) memory`);
  }
  if (mem.max > MAX_MEMORY_PAGES) {
    throw new BuildError('memory-limit', `${code.name}: declared memory max ${mem.max} exceeds cap ${MAX_MEMORY_PAGES}`);
  }

  // (3) required exports
  const exports = WA.Module.exports(module).map((e) => e.name);
  const missing = REQUIRED_EXPORTS.filter((e) => !exports.includes(e));
  if (missing.length) {
    throw new BuildError('missing-export', `${code.name}: missing required exports: ${missing.join(', ')}`);
  }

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
