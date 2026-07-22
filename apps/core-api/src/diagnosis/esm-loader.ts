// Load the ESM-only Strands agent lib from CommonJS core-api. Using `new Function`
// keeps a NATIVE dynamic import at runtime — ts-node (module:commonjs) would
// otherwise rewrite `import()` into `require()` and fail on an ESM package.
const nativeImport = new Function('s', 'return import(s)') as (s: string) => Promise<Record<string, unknown>>;

export interface DiagnosisEngine {
  buildModel: () => unknown;
  runInvestigation: (ctx: unknown, ports: unknown, opts: { model: unknown }) => Promise<unknown>;
  SCENARIO: { ctx: { entityHint: string; scope: { sources: string[]; operations: string[]; resources: string[] } }; data: Record<string, unknown> };
}

let cached: Promise<DiagnosisEngine> | null = null;
export function loadDiagnosisEngine(): Promise<DiagnosisEngine> {
  if (!cached) cached = nativeImport('@landfall/diagnosis-agent') as unknown as Promise<DiagnosisEngine>;
  return cached;
}
