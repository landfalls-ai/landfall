// planLanguage.test.tsx: the organization pages promise no plan, price or
// upgrade (operator decision 2026-10-06, plan language D4). Nothing can be
// bought, so where a feature is not on for an organization the copy says so
// and names who turns it on. What it pins, surface by surface:
//   - the member-limit fallback for an invitation refused with a bare 402;
//   - SCIM and Vendor Status Watch when the organization is not entitled;
//   - the Billing section's self-serve plan switch stays unrendered, and a
//     null member limit reads as no limit rather than "null seats";
//   - the Integrations page intro states what Landfall does and does not do.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { MEMBER_LIMIT_REACHED_MESSAGE, invitationErrorMessage } from '../api/invitations';
import type { VendorStatusProviderView } from '../api';
import { SCIM_NOT_TURNED_ON } from '../features/settings/ScimSettings';
import {
  ProviderWatchPanel,
  VENDOR_STATUS_WATCH_NOT_TURNED_ON,
} from '../features/vendor-status/ProviderWatchPanel';
import { IntegrationsPanel } from '../features/integrations/IntegrationsPanel';
import { SELF_SERVE_PLAN_SWITCH, formatSeatLimit } from './Billing';

const SLUG = 'acme';
const PLAN_LANGUAGE = /paid|upgrade|price|trial|plan's|your plan/i;
const DASHES = /[\u2013\u2014]/;

function render(node: React.ReactElement, client = new QueryClient()): string {
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

describe('plan language (D4)', () => {
  describe('the invitation member limit', () => {
    it('names who to write to when a 402 carries no message of its own', () => {
      expect(invitationErrorMessage(402, 'Request failed (402)')).toBe(MEMBER_LIMIT_REACHED_MESSAGE);
      expect(MEMBER_LIMIT_REACHED_MESSAGE).toBe(
        'Your organization has reached its member limit. Write to jhonny@landfalls.ai and we will raise it.',
      );
      expect(MEMBER_LIMIT_REACHED_MESSAGE).not.toMatch(PLAN_LANGUAGE);
      expect(MEMBER_LIMIT_REACHED_MESSAGE).not.toMatch(DASHES);
    });

    it("passes the server's own message through", () => {
      expect(invitationErrorMessage(402, 'Something specific')).toBe('Something specific');
      expect(invitationErrorMessage(409, 'Request failed (409)')).toBe('Request failed (409)');
    });
  });

  it('SCIM says it is not on yet and who turns it on', () => {
    expect(SCIM_NOT_TURNED_ON).toBe(
      'SCIM user provisioning is not turned on for your organization yet. Any existing provisioning keeps working. Write to jhonny@landfalls.ai to turn it on.',
    );
    expect(SCIM_NOT_TURNED_ON).not.toMatch(PLAN_LANGUAGE);
    expect(SCIM_NOT_TURNED_ON).not.toMatch(DASHES);
  });

  it('Vendor Status Watch shows the same pattern on a provider the organization is not entitled to', () => {
    const client = new QueryClient();
    const view: VendorStatusProviderView = {
      provider: 'cloudflare',
      displayName: 'Cloudflare',
      entitled: false,
      subscription: null,
      health: { lastSuccessAt: null, blindSince: null, consecutiveFailures: 0 },
    };
    client.setQueryData(['vendor-status-providers', SLUG], [view]);
    const html = render(<ProviderWatchPanel slug={SLUG} />, client);
    expect(VENDOR_STATUS_WATCH_NOT_TURNED_ON).toBe(
      'Vendor Status Watch is not turned on for your organization yet. Write to jhonny@landfalls.ai to turn it on.',
    );
    expect(html).toContain(VENDOR_STATUS_WATCH_NOT_TURNED_ON);
    expect(html).not.toMatch(/upgrade/i);
  });

  it('keeps the self-serve plan switch unrendered, and reads a null limit as no limit', () => {
    expect(SELF_SERVE_PLAN_SWITCH).toBe(false);
    expect(formatSeatLimit(null)).toBe('No member limit');
    expect(formatSeatLimit(undefined)).toBe('No member limit');
    expect(formatSeatLimit(-1)).toBe('No member limit');
    expect(formatSeatLimit(25)).toBe('25 seats');
  });

  it('the Integrations intro says what Landfall reads, never changes, and never sends unapproved', () => {
    const html = render(<IntegrationsPanel slug={SLUG} />).replace(/\s+/g, ' ');
    expect(html).toContain(
      'Connect the systems your agents investigate with. Reads go through the credential wall, Landfall never changes your infrastructure, and nothing is sent out without a person&#x27;s approval.',
    );
    expect(html).not.toContain('credential-walled');
    expect(html).not.toContain('approval-gated');
  });
});
