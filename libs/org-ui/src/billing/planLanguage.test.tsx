// planLanguage.test.tsx: the organization pages promise no plan, price or
// upgrade (operator decision 2026-10-06, plan language D4). Nothing can be
// bought, so where a feature is not on for an organization the copy says so
// and names who turns it on. What it pins, surface by surface:
//   - the member-limit fallback for an invitation refused with a bare 402;
//   - SCIM and Vendor Status Watch when the organization is not entitled (Vendor
//     Status Watch says it once, with no address: specs/20261018-ui-overhaul T058);
//   - the Billing section's self-serve plan switch stays unrendered, and a
//     null member limit reads as no limit rather than "null seats";
//   - the Integrations tips state what Landfall does and does not do (the intro
//     paragraph became two InfoTips: specs/20261018-ui-overhaul T055).
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { MEMBER_LIMIT_REACHED_MESSAGE, invitationErrorMessage } from '../api/invitations';
import type { VendorStatusProviderView } from '../api';
import { SCIM_NOT_TURNED_ON } from '../features/settings/ScimSettings';
import {
  ProviderWatchPanel,
  VENDOR_STATUS_WATCH_NOT_TURNED_ON,
} from '../features/vendor-status/ProviderWatchPanel';
import { CHAT_TIP, CREDENTIAL_WALL_TIP, IntegrationsPanel } from '../features/integrations/IntegrationsPanel';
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

  it('Vendor Status Watch says once that it is not turned on, and names no address', () => {
    const client = new QueryClient();
    const view = (provider: VendorStatusProviderView['provider'], displayName: string): VendorStatusProviderView => ({
      provider,
      displayName,
      entitled: false,
      subscription: null,
      health: { lastSuccessAt: null, blindSince: null, consecutiveFailures: 0 },
    });
    client.setQueryData(['vendor-status-providers', SLUG], [view('cloudflare', 'Cloudflare'), view('stripe', 'Stripe')]);
    const html = render(<ProviderWatchPanel slug={SLUG} />, client);
    expect(VENDOR_STATUS_WATCH_NOT_TURNED_ON).toBe('Not turned on for your organization.');
    expect(VENDOR_STATUS_WATCH_NOT_TURNED_ON).not.toMatch(PLAN_LANGUAGE);
    expect(VENDOR_STATUS_WATCH_NOT_TURNED_ON).not.toMatch(DASHES);
    expect(html.match(/Not turned on for your organization\./g)).toHaveLength(1);
    expect(html).not.toContain('@');
    expect(html).not.toMatch(/upgrade/i);
  });

  it('keeps the self-serve plan switch unrendered, and reads a null limit as no limit', () => {
    expect(SELF_SERVE_PLAN_SWITCH).toBe(false);
    expect(formatSeatLimit(null)).toBe('No member limit');
    expect(formatSeatLimit(undefined)).toBe('No member limit');
    expect(formatSeatLimit(-1)).toBe('No member limit');
    expect(formatSeatLimit(25)).toBe('25 seats');
  });

  it('the Integrations tips say what Landfall reads, never changes, and never sends unapproved', () => {
    const client = new QueryClient();
    client.setQueryData(['integrations', SLUG], [
      { id: 'slack', name: 'Slack', capabilities: ['chat'], configSchema: { fields: [] }, configured: false },
    ]);
    client.setQueryData(['marketplace', SLUG], []);
    const html = render(<IntegrationsPanel slug={SLUG} />, client).replace(/\s+/g, ' ');
    expect(CREDENTIAL_WALL_TIP).toBe('Reads use the credential wall. Landfall never changes your systems.');
    expect(CHAT_TIP).toBe("Nothing is sent without a person's approval.");
    expect(CREDENTIAL_WALL_TIP + CHAT_TIP).not.toMatch(DASHES);
    // The tips hang off an "i" beside the count and the Chat heading; the intro paragraph is gone.
    expect(html).toContain('aria-label="About integrations"');
    expect(html).toContain('aria-label="About chat integrations"');
    expect(html).not.toContain('Connect the systems your agents investigate with');
    expect(html).not.toContain('credential-walled');
    expect(html).not.toContain('approval-gated');
  });
});
