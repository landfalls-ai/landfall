// integrationGroups.test.ts — feature 20260818 (US1, T001). Covers the
// mapping table from data-model.md, the multi-group/edge-case invariants
// from spec.md (every provider appears somewhere; a provider spanning two
// groups appears in both), and the contract from contracts/integration-groups.md
// (fixed output order; empty groups omitted; never throws).
import { groupIntegrations } from './integrationGroups';
import type { Provider } from '../../api';

function provider(overrides: Partial<Provider> & Pick<Provider, 'id' | 'capabilities'>): Provider {
  return { name: overrides.id, configSchema: { fields: [] }, ...overrides };
}

describe('groupIntegrations (feature 20260818, US1)', () => {
  it('maps telemetry/cloud capabilities to context-source', () => {
    const aws = provider({ id: 'aws', capabilities: ['telemetry', 'cloud'] });
    const datadog = provider({ id: 'datadog', capabilities: ['telemetry'] });

    const groups = groupIntegrations([aws, datadog]);

    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('context-source');
    expect(groups[0].providers.map((p) => p.id)).toEqual(['aws', 'datadog']);
  });

  it('maps source-control to its own source-control group', () => {
    const github = provider({ id: 'github', capabilities: ['source-control'] });

    const groups = groupIntegrations([github]);

    expect(groups).toEqual([expect.objectContaining({ key: 'source-control', providers: [github] })]);
  });

  it('maps paging/oncall-read to the paging group, deduping a provider with both', () => {
    const pagerduty = provider({ id: 'pagerduty', capabilities: ['paging', 'oncall-read'] });

    const groups = groupIntegrations([pagerduty]);

    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('paging');
    expect(groups[0].providers).toEqual([pagerduty]); // appears once, not twice, despite two capabilities mapping to the same group
  });

  it('maps chat to the chat group', () => {
    const slack = provider({ id: 'slack', capabilities: ['chat'] });

    const groups = groupIntegrations([slack]);

    expect(groups[0].key).toBe('chat');
  });

  it('a provider whose capabilities span two DIFFERENT groups appears in both', () => {
    const hybrid = provider({ id: 'hybrid', capabilities: ['telemetry', 'paging'] });

    const groups = groupIntegrations([hybrid]);

    expect(groups.map((g) => g.key)).toEqual(['context-source', 'paging']);
    expect(groups[0].providers).toEqual([hybrid]);
    expect(groups[1].providers).toEqual([hybrid]);
  });

  it('output order is fixed (context-source, paging, chat, source-control) regardless of input order', () => {
    const chat = provider({ id: 'telegram', capabilities: ['chat'] });
    const sourceControl = provider({ id: 'github', capabilities: ['source-control'] });
    const paging = provider({ id: 'opsgenie', capabilities: ['paging'] });
    const contextSource = provider({ id: 'gcp', capabilities: ['cloud'] });

    // Deliberately scrambled input order.
    const groups = groupIntegrations([sourceControl, chat, contextSource, paging]);

    expect(groups.map((g) => g.key)).toEqual(['context-source', 'paging', 'chat', 'source-control']);
  });

  it('omits a group with zero matching providers rather than returning it empty', () => {
    const aws = provider({ id: 'aws', capabilities: ['cloud'] });

    const groups = groupIntegrations([aws]);

    expect(groups).toHaveLength(1);
    expect(groups.map((g) => g.key)).not.toContain('chat');
    expect(groups.map((g) => g.key)).not.toContain('paging');
    expect(groups.map((g) => g.key)).not.toContain('source-control');
  });

  it('every provider appears in at least one group, even with an unrecognized capability set', () => {
    const mystery = provider({ id: 'mystery', capabilities: ['some-future-capability'] as unknown as string[] });

    const groups = groupIntegrations([mystery]);

    const allIds = groups.flatMap((g) => g.providers.map((p) => p.id));
    expect(allIds).toContain('mystery');
  });

  it('maps ticketing to the Work tracking group, after the others', () => {
    const jira = provider({ id: 'jira', capabilities: ['ticketing'] as unknown as string[] });
    const slack = provider({ id: 'slack', capabilities: ['chat'] });

    const groups = groupIntegrations([jira, slack]);

    expect(groups.map((g) => g.key)).toEqual(['chat', 'ticketing']);
    expect(groups[1].label).toBe('Work tracking');
  });

  it('returns an empty array for an empty input, and never throws', () => {
    expect(groupIntegrations([])).toEqual([]);
  });
});
