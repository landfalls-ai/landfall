// githubAuditFilter.test.ts — feature 20260818 (T038): a regression guard
// for audit-completeness. Proves the filter includes both real shapes a
// github-touching audit entry actually takes, excludes every other
// provider, and — the part a naive "startsWith('github')" would get wrong —
// does not accidentally match an unrelated action/target that merely
// contains the substring "github" somewhere else in the string.
import { filterGithubAuditEntries, isGithubAuditEntry } from './githubAuditFilter';
import type { AuditLogEntry } from '../../api';

function entry(overrides: Partial<AuditLogEntry>): AuditLogEntry {
  return { id: 'e1', actorType: 'human', outcome: 'allowed', ...overrides };
}

describe('isGithubAuditEntry / filterGithubAuditEntries (feature 20260818, T038)', () => {
  it('includes a SignalsService invoke entry (targetId "github:<operation>")', () => {
    expect(isGithubAuditEntry(entry({ action: 'signal.invoke', targetId: 'github:search_code' }))).toBe(true);
  });

  it('includes a GithubTriggerService entry (its own action, no targetId at all)', () => {
    expect(isGithubAuditEntry(entry({ action: 'github.incident.created', actorId: 'github' }))).toBe(true);
    expect(isGithubAuditEntry(entry({ action: 'github.delivery.duplicate', actorId: 'github' }))).toBe(true);
  });

  it('excludes a DIFFERENT source\'s SignalsService invoke entry', () => {
    expect(isGithubAuditEntry(entry({ action: 'signal.invoke', targetId: 'cloudwatch:query_metric' }))).toBe(false);
    expect(isGithubAuditEntry(entry({ action: 'signal.invoke', targetId: 'datadog:list_logs' }))).toBe(false);
  });

  it('does NOT match on the substring "github" appearing anywhere else', () => {
    // A hypothetical unrelated action that merely CONTAINS "github" must not
    // false-positive — only the two real, established shapes count.
    expect(isGithubAuditEntry(entry({ action: 'integration.connected', targetId: 'landfalls-ai/github-something' }))).toBe(
      false,
    );
  });

  it('excludes an entry with neither field set', () => {
    expect(isGithubAuditEntry(entry({ action: 'org.member.invited' }))).toBe(false);
  });

  it('filterGithubAuditEntries returns only the matching entries, order preserved', () => {
    const entries = [
      entry({ id: '1', action: 'signal.invoke', targetId: 'github:search_code' }),
      entry({ id: '2', action: 'signal.invoke', targetId: 'cloudwatch:query_metric' }),
      entry({ id: '3', action: 'github.incident.created' }),
      entry({ id: '4', action: 'integration.connected', targetId: 'github' }), // no colon prefix match, action doesn't start with 'github.'
    ];

    const result = filterGithubAuditEntries(entries);

    expect(result.map((e) => e.id)).toEqual(['1', '3']);
  });
});
