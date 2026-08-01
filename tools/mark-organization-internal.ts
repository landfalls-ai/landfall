#!/usr/bin/env ts-node
/**
 * mark-organization-internal — feature 043 FR-050, the ONLY supported way to
 * flag an organization as Landfall personnel.
 *
 * ── Why this is a script and not an API ───────────────────────────────────
 * `Organization.isInternal` is the switch that decides whose credentials
 * Keycloak may speak for. It is deliberately absent from every admin API
 * (`libs/contracts/src/dto/tenant-idp.ts` says so, and `schema.prisma` says so
 * on the column): an administrator who could set it on their OWN organization
 * would be handing themselves the personnel branch. So it is operator-only.
 *
 * ── Why it is not a bare SQL UPDATE ───────────────────────────────────────
 * A bare `UPDATE organizations SET is_internal = true` leaves no trace anywhere
 * except the row itself. This is a privilege grant; it belongs in the audit
 * log, on the same tamper-evident hash chain as every other privilege change.
 * So the entry is written inside the same transaction as the flag flip, linked
 * to the tenant chain's current tail, and hashed with the platform's OWN
 * `computeEntryHash` — imported, never reimplemented. A hand-rolled audit row
 * with a wrong `entryHash` would make `verifyAuditChain` report the entire
 * chain as tampered, which is strictly worse than no record at all.
 *
 * (`AuditService` itself is a Nest provider and this script has no container;
 * the hash function is the part that must not diverge, and that is the part
 * that is shared.)
 *
 * ── Safety properties ─────────────────────────────────────────────────────
 *   * refuses unless exactly one organization matches the slug;
 *   * refuses to flag a SECOND organization while another is already internal,
 *     unless --allow-multiple is passed. Landfall has one personnel
 *     organization; a typo'd slug that silently created a second one would hand
 *     the personnel branch to a customer;
 *   * requires --confirm. A dry run is the default and prints exactly what it
 *     would do;
 *   * `--unset` reverses it, and is audited identically.
 *
 * Usage (from the repo root, with DATABASE_URL pointing at the target database):
 *
 *   pnpm exec ts-node -r tsconfig-paths/register tools/mark-organization-internal.ts --slug landfall
 *   pnpm exec ts-node -r tsconfig-paths/register tools/mark-organization-internal.ts --slug landfall --confirm
 *   pnpm exec ts-node -r tsconfig-paths/register tools/mark-organization-internal.ts --slug landfall --unset --confirm
 *
 * On the AWS deployment there is no SSH; run it inside the core-api container
 * over an SSM session — see the runbook in `deploy/aws/README.md`.
 */

// Both imported through the workspace's own path aliases (hence
// `-r tsconfig-paths/register` in the usage lines above): `@landfall/persistence`
// re-exports the generated Prisma client, so this script and the application
// speak to the same schema types.
import { PrismaClient, type Prisma } from '@landfall/persistence';
// The REAL hash-chain implementation, imported rather than reimplemented: a
// second copy that drifted would produce audit rows that make `verifyAuditChain`
// report the whole chain as tampered. Run this with tsconfig-paths registered
// (see the usage lines above) so `@landfall/observability` resolves.
import { computeEntryHash } from '@landfall/observability';

const ACTION = 'organization.is_internal.set';

interface Args {
  slug?: string;
  confirm: boolean;
  unset: boolean;
  allowMultiple: boolean;
  operator: string;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    confirm: false,
    unset: false,
    allowMultiple: false,
    // Recorded as the actor. Defaults to whoever is running it, so the audit
    // record names a person rather than "the script".
    operator: process.env['LANDFALL_OPERATOR'] ?? process.env['USER'] ?? 'unknown-operator',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--slug') args.slug = argv[++i];
    else if (arg === '--operator') args.operator = argv[++i] ?? args.operator;
    else if (arg === '--confirm') args.confirm = true;
    else if (arg === '--unset') args.unset = true;
    else if (arg === '--allow-multiple') args.allowMultiple = true;
    else throw new Error(`unrecognized argument: ${arg}`);
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.slug) {
    throw new Error('--slug is required');
  }
  const target = !args.unset;

  const prisma = new PrismaClient();
  try {
    const org = await prisma.organization.findUnique({
      where: { slug: args.slug },
      select: { id: true, slug: true, name: true, isInternal: true },
    });
    if (!org) {
      throw new Error(`no organization with slug "${args.slug}"`);
    }

    if (org.isInternal === target) {
      console.log(`No change: "${org.slug}" already has is_internal = ${target}.`);
      return;
    }

    if (target && !args.allowMultiple) {
      const others = await prisma.organization.findMany({
        where: { isInternal: true, NOT: { id: org.id } },
        select: { slug: true },
      });
      if (others.length > 0) {
        throw new Error(
          `refusing: ${others.map((o: { slug: string }) => `"${o.slug}"`).join(', ')} already internal. ` +
            `Landfall has ONE personnel organization; pass --allow-multiple only if you are ` +
            `certain a second one is correct.`,
        );
      }
    }

    console.log(
      `${args.confirm ? 'SETTING' : 'DRY RUN — would set'} is_internal = ${target} on ` +
        `"${org.name}" (${org.slug}).`,
    );
    console.log(
      target
        ? 'Effect: this organization authenticates through KEYCLOAK ONLY. There is deliberately ' +
            'no password fallback for an internal organization (branch-resolver.ts step 1), so an ' +
            'environment without Keycloak configured will fail its sign-in CLOSED with an ' +
            'operator error.'
        : 'Effect: this organization returns to the ordinary customer branches (password, or its ' +
            'own tenant OIDC provider when configured).',
    );
    if (!args.confirm) {
      console.log('\nRe-run with --confirm to apply.');
      return;
    }

    const occurredAt = new Date();
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.organization.update({ where: { id: org.id }, data: { isInternal: target } });

      // Tenant-scoped chain, matching AuditService.record()'s behaviour for a
      // tenant-owned entry.
      const previous = await tx.auditLogEntry.findFirst({
        where: { tenantId: org.id },
        orderBy: { occurredAt: 'desc' },
        select: { entryHash: true },
      });
      const metadata = {
        isInternal: target,
        previousValue: org.isInternal,
        slug: org.slug,
        via: 'tools/mark-organization-internal.ts',
      };
      const fields = {
        tenantId: org.id,
        actorType: 'human' as const,
        actorId: args.operator,
        action: ACTION,
        targetType: 'organization',
        targetId: org.id,
        outcome: 'allowed' as const,
        occurredAt,
        metadata,
      };
      await tx.auditLogEntry.create({
        data: {
          ...fields,
          prevHash: previous?.entryHash ?? null,
          entryHash: computeEntryHash(fields, previous?.entryHash ?? null),
        },
      });
    });

    console.log(`Done. Audited as "${ACTION}" by "${args.operator}" at ${occurredAt.toISOString()}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
