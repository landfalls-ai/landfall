// template-generator.ts — the REAL, deterministic CodeGenerator (feature 005).
//
// The Diagnosis Agent (004) does NOT write WASM. It emits a structured widget
// request (type, resource, transform). This generator is the "code behind the
// widget": it turns that request into real WAT that the build pipeline compiles,
// validates against the import allowlist + ABI, bounds, hashes, and signs — and
// that the sandbox executes against feature-002 credential-proxied data. It is a
// parameterized generalization of stub-generator.ts `honestModule`, kept
// deterministic so the CloudFront-5xx eval is a stable regression (Constitution
// VII) and jest-testable with NO LLM / no Strands in the loop.
//
// `build_query` echoes the host-supplied descriptor slots (source, operation,
// resource, tenant); the credential wall maps those indices to the trusted
// catalog and re-checks them against the signed manifest scope, so a widget can
// only ever read what it was signed for. `transform` applies the requested
// numeric shaping over the fetched series.

import type { CodeGenerator, GeneratedCode, WidgetIntent } from '../ports/ports';

/** The numeric transforms a widget may request (matches the agent's tool enum). */
export type WidgetTransform = 'passthrough' | 'clamp-negative' | 'last-value' | 'rate';

export const WIDGET_TRANSFORMS: readonly WidgetTransform[] = [
  'passthrough',
  'clamp-negative',
  'last-value',
  'rate',
];

const MEMORY = '(memory (export "memory") 1 16)';
const DATA = '(global $DATA i32 (i32.const 64))';
const DATA_PTR = '(func (export "data_ptr") (result i32) (global.get $DATA))';

// build_query echoes the host-supplied config (source, op, resource, tenant).
// The host owns the integer<->string vocabulary; a module can only *name*
// catalog ids, and the wall re-checks every mapped id against the signed scope.
const BUILD_QUERY = `
  (func (export "build_query") (param $s i32) (param $o i32) (param $r i32) (param $t i32) (result i32)
    (i32.store (i32.const 0)  (local.get $s))
    (i32.store (i32.const 4)  (local.get $o))
    (i32.store (i32.const 8)  (local.get $r))
    (i32.store (i32.const 12) (local.get $t))
    (i32.const 0))`;

// ---- transforms (each: (param $len i32) (result i32) — returns output length) ----

const T_PASSTHROUGH = `
  (func (export "transform") (param $len i32) (result i32)
    (local.get $len))`;

const T_CLAMP_NEGATIVE = `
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

// Collapse the series to its most recent value (one point at slot 0).
const T_LAST_VALUE = `
  (func (export "transform") (param $len i32) (result i32)
    (if (i32.le_s (local.get $len) (i32.const 0)) (then (return (i32.const 0))))
    (f64.store (global.get $DATA)
      (f64.load (i32.add (global.get $DATA)
        (i32.mul (i32.sub (local.get $len) (i32.const 1)) (i32.const 8)))))
    (i32.const 1))`;

// First difference (v[i+1]-v[i]); writes in place at the lower index (safe: we
// only overwrite slots already read). Output length = len-1.
const T_RATE = `
  (func (export "transform") (param $len i32) (result i32)
    (local $i i32) (local $addr i32)
    (if (i32.le_s (local.get $len) (i32.const 1)) (then (return (i32.const 0))))
    (local.set $i (i32.const 0))
    (block $break (loop $loop
      (br_if $break (i32.ge_s (local.get $i) (i32.sub (local.get $len) (i32.const 1))))
      (local.set $addr (i32.add (global.get $DATA) (i32.mul (local.get $i) (i32.const 8))))
      (f64.store (local.get $addr)
        (f64.sub (f64.load (i32.add (local.get $addr) (i32.const 8))) (f64.load (local.get $addr))))
      (local.set $i (i32.add (local.get $i) (i32.const 1)))
      (br $loop)))
    (i32.sub (local.get $len) (i32.const 1)))`;

const TRANSFORM_WAT: Record<WidgetTransform, string> = {
  passthrough: T_PASSTHROUGH,
  'clamp-negative': T_CLAMP_NEGATIVE,
  'last-value': T_LAST_VALUE,
  rate: T_RATE,
};

/** Build the WAT for a widget with the requested transform (defaults to clamp-negative). */
export function templateModule(name: string, transform: WidgetTransform = 'clamp-negative'): GeneratedCode {
  const body = TRANSFORM_WAT[transform] ?? TRANSFORM_WAT['clamp-negative'];
  const wat = `(module
  (import "env" "host_log" (func $log (param i32 i32)))
  ${MEMORY}
  ${DATA}
  ${BUILD_QUERY}
  ${DATA_PTR}
  ${body})`;
  return { name, wat };
}

/**
 * A deterministic CodeGenerator for one widget request. The transform is fixed
 * at construction (from the mapped agent request); `generate` returns the
 * template module. `priorError` is accepted for the self-debug port but the
 * template is already valid, so it returns the same honest module (self-debug
 * for a template failure means the request/config was wrong, surfaced upstream).
 */
export class TemplateCodeGenerator implements CodeGenerator {
  private readonly transform: WidgetTransform;
  constructor(opts?: { transform?: WidgetTransform }) {
    this.transform = opts?.transform ?? 'clamp-negative';
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async generate(intent: WidgetIntent, _priorError?: string): Promise<GeneratedCode> {
    // 20260904-130050: `intent.name` (the widget id) wins — a title is not unique.
    const name = intent.name ?? (intent.title ? `w-${intent.title}` : 'widget');
    return templateModule(name, this.transform);
  }
}
