// test-fakes.ts: an in-memory stand-in for the slices of Prisma the cluster agent services
// use, for unit specs only (specs/20261003-020000-k8s-cluster-agent, S10). `withTenant`
// calls `$transaction(fn)` and `$executeRaw` on the handle, so both are here; the model
// delegates implement just the filters these services write (equality, `null`, `in`).
// Never imported by production code.
type Row = Record<string, unknown>;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR' && Array.isArray(cond)) return cond.some((c) => matches(row, c as Row));
    const value = row[key];
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as Row;
      if ('in' in c) return (c.in as unknown[]).includes(value);
      if ('gt' in c) return value instanceof Date && value.getTime() > (c.gt as Date).getTime();
      return false;
    }
    return value === cond;
  });
}

function pick(row: Row, select?: Record<string, boolean>): Row {
  if (!select) return { ...row };
  return Object.fromEntries(Object.keys(select).map((k) => [k, row[k] ?? null]));
}

export class FakeTable {
  readonly rows: Row[] = [];
  constructor(private readonly defaults: () => Row = () => ({})) {}

  findFirst = async (args: { where?: Row; select?: Record<string, boolean> } = {}) => {
    const row = this.rows.find((r) => matches(r, args.where));
    return row ? pick(row, args.select) : null;
  };
  findUnique = this.findFirst;
  findMany = async (args: { where?: Row; select?: Record<string, boolean> } = {}) =>
    this.rows.filter((r) => matches(r, args.where)).map((r) => pick(r, args.select));
  create = async (args: { data: Row }) => {
    const row = { ...this.defaults(), ...args.data };
    this.rows.push(row);
    return row;
  };
  update = async (args: { where: Row; data: Row }) => {
    const row = this.rows.find((r) => matches(r, args.where));
    if (!row) throw new Error('not found');
    Object.assign(row, args.data);
    return row;
  };
  updateMany = async (args: { where?: Row; data: Row }) => {
    const hit = this.rows.filter((r) => matches(r, args.where));
    for (const r of hit) Object.assign(r, args.data);
    return { count: hit.length };
  };
}

export function fakePrisma(tables: Record<string, FakeTable>) {
  const tx = { $executeRaw: async () => 0, ...tables };
  return { ...tx, $transaction: async <T>(fn: (t: typeof tx) => Promise<T>) => fn(tx) } as unknown;
}

let counter = 0;
export const tokenRow = (over: Row = {}): Row => ({
  id: `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
  integrationId: 'kubernetes',
  previousHash: null,
  previousValidUntil: null,
  boundIdentity: null,
  lastUsedAt: null,
  revokedAt: null,
  createdAt: new Date(),
  ...over,
});
