// normalize-github.spec.ts — feature 20260818, US6 (T028-T033).
import { normalizeGithubTrigger } from './normalize';
import { resolveTrigger } from './resolve';

function codeScanningBody(overrides: Record<string, unknown> = {}) {
  return {
    action: 'created',
    alert: {
      number: 7,
      html_url: 'https://github.com/acme/checkout/security/code-scanning/7',
      rule: { security_severity_level: 'critical' },
      created_at: '2026-08-18T10:00:00Z',
    },
    repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
    ...overrides,
  };
}

function secretScanningBody(overrides: Record<string, unknown> = {}) {
  return {
    action: 'created',
    alert: {
      number: 3,
      html_url: 'https://github.com/acme/checkout/security/secret-scanning/3',
      state: 'open',
      secret_type: 'stripe_api_key',
      secret_type_display_name: 'Stripe API Key',
      created_at: '2026-08-18T10:05:00Z',
      // A hypothetical GitHub payload field that must NEVER survive redaction:
      locations_url: 'https://api.github.com/repos/acme/checkout/secret-scanning/alerts/3/locations',
    },
    repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
    ...overrides,
  };
}

function workflowRunBody(overrides: Record<string, unknown> = {}) {
  return {
    action: 'completed',
    workflow_run: {
      id: 99887766,
      name: 'Deploy production',
      conclusion: 'failure',
      path: '.github/workflows/deploy.yml',
      html_url: 'https://github.com/acme/checkout/actions/runs/99887766',
      updated_at: '2026-08-18T10:10:00Z',
    },
    repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
    ...overrides,
  };
}

describe('normalizeGithubTrigger (feature 20260818, T028-T033)', () => {
  it('code_scanning_alert: maps to source=github, entity=service when mapped, severity from rule.security_severity_level', () => {
    const n = normalizeGithubTrigger('code_scanning_alert', codeScanningBody(), 'checkout-service');
    expect(n.source).toBe('github');
    expect(n.entityHints).toEqual(['service:checkout-service']);
    expect(n.severityHints.priority).toBe('critical');
    expect(n.rawPayload).toEqual(codeScanningBody()); // no redaction for code scanning
  });

  it('falls back to the raw owner/repo as the entity when no repoMapping exists', () => {
    const n = normalizeGithubTrigger('code_scanning_alert', codeScanningBody(), undefined);
    expect(n.entityHints).toEqual(['service:acme/checkout']);
  });

  it('resolveTrigger: github critical -> SEV-1 -> sev1, with true (not cloudwatch-fallthrough) provenance', () => {
    const n = normalizeGithubTrigger('code_scanning_alert', codeScanningBody(), 'checkout-service');
    const resolution = resolveTrigger(n);
    expect(resolution.proposedSeverity).toBe('sev1');
    expect(resolution.severityBasis).toMatch(/^github /); // NOT "cloudwatch state=ALARM" (the repeat bug this arm exists to prevent)
  });

  it('secret_scanning_alert: severity is a fixed "critical" floor (no native severity field on this event type)', () => {
    const n = normalizeGithubTrigger('secret_scanning_alert', secretScanningBody(), 'checkout-service');
    expect(n.severityHints.priority).toBe('critical');
    expect(resolveTrigger(n).proposedSeverity).toBe('sev1');
  });

  it('secret_scanning_alert: rawPayload is REDACTED -- locations_url never survives (research D6/W1, FR-023)', () => {
    const n = normalizeGithubTrigger('secret_scanning_alert', secretScanningBody(), 'checkout-service');
    const serialized = JSON.stringify(n.rawPayload);
    expect(serialized).not.toContain('locations_url');
    expect(serialized).not.toContain('secret-scanning/alerts/3/locations');
    // What SHOULD survive: type, repo, and a link a human can act on.
    expect(n.rawPayload).toMatchObject({
      alert: { secret_type: 'stripe_api_key', html_url: expect.stringContaining('secret-scanning') },
      repository: { full_name: 'acme/checkout' },
    });
  });

  it('dependabot_alert: severity from security_advisory.severity', () => {
    const body = {
      action: 'created',
      alert: {
        number: 12,
        html_url: 'https://github.com/acme/checkout/security/dependabot/12',
        security_advisory: { severity: 'high' },
        created_at: '2026-08-18T10:15:00Z',
      },
      repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
    };
    const n = normalizeGithubTrigger('dependabot_alert', body, undefined);
    expect(n.severityHints.priority).toBe('high');
    expect(resolveTrigger(n).proposedSeverity).toBe('sev2');
  });

  it('workflow_run_failed: no native severity, fixed floor, title names the workflow', () => {
    const n = normalizeGithubTrigger('workflow_run_failed', workflowRunBody(), 'checkout-service');
    expect(n.severityHints).toEqual({});
    expect(n.title).toContain('Deploy production');
    expect(resolveTrigger(n).severityBasis).toMatch(/deploy-critical workflow_run failure/);
    expect(resolveTrigger(n).proposedSeverity).toBe('sev2');
  });
});
