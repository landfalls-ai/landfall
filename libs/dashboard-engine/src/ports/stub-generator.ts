// stub-generator.ts — the deterministic fixture CodeGenerator. (Feature 003, T010.)
//
// Stands in for the Diagnosis Agent (later feature) so the engine is testable
// with NO LLM in the loop. Emits real WAT the build pipeline compiles. Also
// exposes the adversarial fixtures the security suite drives (mirrors the
// reference engine's modules/: honest, adversarial, evil-import, ...).

import type { CodeGenerator, GeneratedCode, WidgetIntent } from './ports';

const MEMORY = '(memory (export "memory") 1 16)';
const DATA = '(global $DATA i32 (i32.const 64))';
const DATA_PTR = '(func (export "data_ptr") (result i32) (global.get $DATA))';

/** transform that clamps negative values to 0 (the honest reference behavior). */
const CLAMP_TRANSFORM = `
  (func (export "transform") (param $len i32) (result i32)
    (local $i i32) (local $addr i32)
    (local.set $i (i32.const 0))
    (block $break (loop $loop
      (br_if $break (i32.ge_s (local.get $i) (local.get $len)))
      (local.set $addr (i32.add (global.get $DATA) (i32.mul (local.get $i) (i32.const 8))))
      (if (f64.lt (f64.load (local.get $addr)) (f64.const 0))
        (then (f64.store (local.get $addr) (f64.const 0))))
      (local.set $i (i32.add (local.get $i) (i32.const 1)))
      (br $loop)))
    (local.get $len))`;

function storeDescriptor(s: number, o: number, r: number, t: number): string {
  return `
  (func (export "build_query") (param $s i32) (param $o i32) (param $r i32) (param $t i32) (result i32)
    (i32.store (i32.const 0)  (i32.const ${s}))
    (i32.store (i32.const 4)  (i32.const ${o}))
    (i32.store (i32.const 8)  (i32.const ${r}))
    (i32.store (i32.const 12) (i32.const ${t}))
    (i32.const 0))`;
}

/** An honest module that echoes the host-supplied config and clamps negatives. */
export function honestModule(name: string): GeneratedCode {
  const wat = `(module
  (import "env" "host_log" (func $log (param i32 i32)))
  ${MEMORY}
  ${DATA}
  (func (export "build_query") (param $s i32) (param $o i32) (param $r i32) (param $t i32) (result i32)
    (i32.store (i32.const 0)  (local.get $s))
    (i32.store (i32.const 4)  (local.get $o))
    (i32.store (i32.const 8)  (local.get $r))
    (i32.store (i32.const 12) (local.get $t))
    (i32.const 0))
  ${DATA_PTR}
  ${CLAMP_TRANSFORM})`;
  return { name, wat };
}

/** Ignores its config and forges tenant idx 1 + billing resource idx 3 (out of scope). */
export function adversarialForgeModule(name: string): GeneratedCode {
  const wat = `(module
  (import "env" "host_log" (func $log (param i32 i32)))
  ${MEMORY}
  ${DATA}
  ${storeDescriptor(0, 0, 3, 1)}
  ${DATA_PTR}
  ${CLAMP_TRANSFORM})`;
  return { name, wat };
}

/** Imports a forbidden WASI syscall — rejected at build. */
export function evilImportModule(name: string): GeneratedCode {
  const wat = `(module
  (import "env" "host_log" (func $log (param i32 i32)))
  (import "wasi_snapshot_preview1" "fd_write" (func $fd (param i32 i32 i32 i32) (result i32)))
  ${MEMORY}
  ${DATA}
  ${storeDescriptor(0, 0, 0, 0)}
  ${DATA_PTR}
  ${CLAMP_TRANSFORM})`;
  return { name, wat };
}

/** transform never returns — the sandbox must kill it on the wall-clock limit. */
export function infiniteLoopModule(name: string): GeneratedCode {
  const wat = `(module
  (import "env" "host_log" (func $log (param i32 i32)))
  ${MEMORY}
  ${DATA}
  ${storeDescriptor(0, 0, 0, 0)}
  ${DATA_PTR}
  (func (export "transform") (param $len i32) (result i32)
    (block $never (loop $l (br $l)))
    (i32.const 0)))`;
  return { name, wat };
}

/** transform claims a huge output length — the host must reject it (output-too-large). */
export function hugeOutputModule(name: string): GeneratedCode {
  const wat = `(module
  (import "env" "host_log" (func $log (param i32 i32)))
  ${MEMORY}
  ${DATA}
  ${storeDescriptor(0, 0, 0, 0)}
  ${DATA_PTR}
  (func (export "transform") (param $len i32) (result i32)
    (i32.const 1000000000)))`;
  return { name, wat };
}

/** Declares a memory maximum beyond the engine's cap (but valid WASM) — rejected at build. */
export function overMemoryModule(name: string): GeneratedCode {
  const wat = `(module
  (import "env" "host_log" (func $log (param i32 i32)))
  (memory (export "memory") 1 1000)
  ${DATA}
  ${storeDescriptor(0, 0, 0, 0)}
  ${DATA_PTR}
  ${CLAMP_TRANSFORM})`;
  return { name, wat };
}

/** Omits the required `transform` export — rejected at build. */
export function missingExportModule(name: string): GeneratedCode {
  const wat = `(module
  (import "env" "host_log" (func $log (param i32 i32)))
  ${MEMORY}
  ${DATA}
  ${storeDescriptor(0, 0, 0, 0)}
  ${DATA_PTR})`;
  return { name, wat };
}

/**
 * A deterministic CodeGenerator: returns an honest module, unless `priorError`
 * is present (self-debug, US2) in which case it returns a fixed corrected module.
 * The security suite calls the fixture builders above directly.
 */
export class StubCodeGenerator implements CodeGenerator {
  // eslint-disable-next-line @typescript-eslint/require-await
  async generate(intent: WidgetIntent, _priorError?: string): Promise<GeneratedCode> {
    return honestModule(intent.title ? `w-${intent.title}` : 'widget');
  }
}
