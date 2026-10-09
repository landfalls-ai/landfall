// settings-routes.structural.spec.ts — feature 20260904-091743 (FR-003,
// SC-004): every organization-settings route is admin-gated on the server,
// with the member reads that are NOT settings-only named explicitly. Read from
// source, so a route added later without `admin` fails here, not in production.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC_ROOT = join(__dirname, '..');

function code(relative: string): string {
  return readFileSync(join(SRC_ROOT, relative), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Controllers that back the organization Settings area. */
const SETTINGS_CONTROLLERS = [
  'sso/sso.controller.ts',
  'tenant-idp/tenant-idp-admin.controller.ts',
  'tenant-idp/domain-claim.controller.ts',
  'tenant-idp/sso-policy.controller.ts',
  'organizations/guest-join.controller.ts',
  'organizations/governance-settings.controller.ts',
  'vetting/admission-policy.controller.ts',
  'workflows/workflow-config.controller.ts',
  'integrations/integrations.controller.ts',
  'oncall/escalation-config.controller.ts',
  'org-memory/org-memory-admin.controller.ts',
  'scim/scim-admin.controller.ts',
  'voice/voice-retention.controller.ts',
  'diagnosis/agent-definition.controller.ts',
];

/**
 * Member reads that are deliberately NOT tightened. `escalation-config GET`: no
 * client in this repository calls it and its own header says any member may
 * read; a client outside the repository may depend on it, so it is left as is
 * rather than tightened on an unverified assumption. (`slo GET` is the
 * dashboard's SLO panel and is not a settings controller at all.)
 */
const ALLOWED_MEMBER_READS = new Set([
  'oncall/escalation-config.controller.ts',
  // 195-paging-sync (S2/FR-015): a war-room member needs to know whether PD/OG
  // writes are enabled, to decide whether to render the paging action buttons
  // — the same member-readable-GET-on-an-admin-gated-controller shape as
  // escalation-config.controller.ts above.
  'integrations/integrations.controller.ts',
]);

/** Split a controller source into its route handlers: the decorators + signature of each. */
function handlers(source: string): Array<{ verb: string; decorators: string }> {
  const out: Array<{ verb: string; decorators: string }> = [];
  const re = /((?:\s*@[A-Za-z]+\([^)]*\)\s*)*)\s*@(Get|Post|Put|Patch|Delete)\(([^)]*)\)((?:\s*@[A-Za-z]+\([^)]*\)\s*)*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    out.push({ verb: m[2], decorators: `${m[1]} ${m[4]}` });
  }
  return out;
}

describe('organization settings routes are admin-gated (feature 20260904-091743)', () => {
  it.each(SETTINGS_CONTROLLERS)('%s: every route requires admin (class-level or per method)', (file) => {
    const source = code(file);
    const classAdmin = /@RequirePermission\('admin'[\s\S]*?\)\s*export class/.test(source);
    const routes = handlers(source);
    expect(routes.length).toBeGreaterThan(0);
    for (const r of routes) {
      const methodLevel = /@RequirePermission\('(admin|member)'/.exec(r.decorators)?.[1];
      const effective = methodLevel ?? (classAdmin ? 'admin' : undefined);
      if (effective === 'member' && r.verb === 'Get' && ALLOWED_MEMBER_READS.has(file)) continue;
      expect({ file, verb: r.verb, effective }).toEqual({ file, verb: r.verb, effective: 'admin' });
    }
  });

  it('the audit routes go through the shared owner/admin check', () => {
    const service = code('audit/audit-query.service.ts');
    expect(service).toContain('requireOrgAdmin(');
    expect(service).not.toMatch(/private async requireAdmin\(/);
  });

  it('the agent-definition read is no longer a member read (only the Beacon settings panel uses it)', () => {
    const source = code('diagnosis/agent-definition.controller.ts');
    expect(source).not.toContain("@RequirePermission('member'");
  });
});
