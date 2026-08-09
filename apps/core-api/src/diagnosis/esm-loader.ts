// Load the ESM-only Strands agent lib from CommonJS core-api. Using `new Function`
// keeps a NATIVE dynamic import at runtime — ts-node (module:commonjs) would
// otherwise rewrite `import()` into `require()` and fail on an ESM package.
const nativeImport = new Function('s', 'return import(s)') as (s: string) => Promise<Record<string, unknown>>;

export interface DiagnosisEngine {
  buildModel: () => unknown;
  runInvestigation: (ctx: unknown, ports: unknown, opts: { model: unknown }) => Promise<unknown>;
  // 079: the scope is a per-source capability catalog (see live-data.ts's
  // ScopeCapability) — the fixture scenario carries the same shape.
  SCENARIO: {
    ctx: {
      entityHint: string;
      scope: {
        capabilities: Array<{
          source: string;
          connectionId?: string;
          label?: string;
          accountId?: string;
          operations: Array<{ operation: string; description: string; params: Record<string, string> }>;
        }>;
        resources: string[];
      };
    };
    data: Record<string, unknown>;
  };
}

let cached: Promise<DiagnosisEngine> | null = null;
export function loadDiagnosisEngine(): Promise<DiagnosisEngine> {
  if (!cached) cached = nativeImport('@landfall/diagnosis-agent') as unknown as Promise<DiagnosisEngine>;
  return cached;
}
