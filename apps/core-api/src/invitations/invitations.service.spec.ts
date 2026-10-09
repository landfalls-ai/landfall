// invitations.service.spec.ts: the member-limit refusal (operator decision
// 2026-10-06, plan language D4). What it pins:
//   - a plan with an explicit limit still refuses the invitation that would
//     pass it, with HTTP 402, and the owner reads a sentence that offers no
//     plan, no price and no upgrade: only who to write to;
//   - the starter plan's null limit never refuses, however many people the
//     organization already has.
// The HTTP path against a real Postgres is
// `test/integration/invitations.integration-spec.ts`.
import { HttpException, HttpStatus } from '@nestjs/common';
import type { AppConfigService } from '@landfall/config';
import type { PrismaService } from '@landfall/persistence';
import type { Authorizer } from '@landfall/auth';
import type { AuditService } from '@landfall/observability';
import type { OutboxService } from '@landfall/events';

import { InvitationsService, MEMBER_LIMIT_REACHED_MESSAGE } from './invitations.service';
import type { MailerService } from '../onboarding/mailer.service';
import type { OrganizationsService } from '../organizations/organizations.service';
import type { AnalyticsService } from '../analytics/analytics.service';
import type { CliRefreshService } from '../tenant-idp/cli-refresh.service';

const TENANT = '00000000-0000-7000-8000-000000000001';
const SLUG = 'acme';
const OWNER = '00000000-0000-7000-8000-0000000000aa';

/** The tenant's state the fake transaction reads. Reset before each test. */
const state: {
  seatLimit: number | null;
  activeMembers: number;
  pendingInvites: number;
  created: Array<Record<string, unknown>>;
} = { seatLimit: null, activeMembers: 0, pendingInvites: 0, created: [] };

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === SLUG ? TENANT : null)),
  orgByTenantId: jest.fn(async () => ({ name: 'Acme', slug: SLUG })),
  resolveInvitationByTokenHash: jest.fn(async () => null),
  withTenant: jest.fn(async (_p: unknown, _t: string, fn: (tx: unknown) => unknown) =>
    fn({
      subscription: {
        findUnique: async () => ({ plan: { seatLimit: state.seatLimit, featureFlags: {} } }),
      },
      membership: { count: async () => state.activeMembers },
      invitation: {
        count: async () => state.pendingInvites,
        create: async (args: { data: Record<string, unknown> }) => {
          state.created.push(args.data);
          return { id: 'inv-1', status: 'pending', ...args.data };
        },
      },
      role: { findUnique: async () => ({ id: 'role-responder', key: 'responder' }) },
    }),
  ),
}));

// The admin check has its own spec (`organizations/org-admin.spec.ts`); here the
// caller is always an owner.
jest.mock('../organizations/org-admin', () => ({
  ADMIN_ROLE_KEYS: new Set(['owner', 'admin']),
  requireOrgAdmin: jest.fn(async () => undefined),
}));

function makeService(): { service: InvitationsService; mailer: { send: jest.Mock } } {
  const mailer = { send: jest.fn(async () => undefined) };
  const service = new InvitationsService(
    {} as PrismaService,
    { record: jest.fn(async () => undefined) } as unknown as AuditService,
    { enqueue: jest.fn(async () => undefined) } as unknown as OutboxService,
    { webBaseUrl: 'https://app.landfalls.ai' } as AppConfigService,
    {} as Authorizer,
    mailer as unknown as MailerService,
    {} as OrganizationsService,
    { capture: jest.fn() } as unknown as AnalyticsService,
    {} as CliRefreshService,
  );
  return { service, mailer };
}

async function refusal(promise: Promise<unknown>): Promise<HttpException> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) return error;
    throw error;
  }
  throw new Error('expected the invitation to be refused');
}

beforeEach(() => {
  state.seatLimit = null;
  state.activeMembers = 0;
  state.pendingInvites = 0;
  state.created.length = 0;
  jest.clearAllMocks();
});

describe('InvitationsService member limit (plan language D4)', () => {
  it('names who to write to, and offers no plan, price or upgrade', () => {
    expect(MEMBER_LIMIT_REACHED_MESSAGE).toBe(
      'Your organization has reached its member limit. Write to jhonny@landfalls.ai and we will raise it.',
    );
    expect(MEMBER_LIMIT_REACHED_MESSAGE).not.toMatch(/upgrade|paid|plan|seat|price/i);
    expect(MEMBER_LIMIT_REACHED_MESSAGE).not.toMatch(/[\u2013\u2014]/);
  });

  it('refuses an invitation past an explicit limit with 402 and that sentence', async () => {
    state.seatLimit = 3;
    state.activeMembers = 2;
    state.pendingInvites = 1;
    const { service, mailer } = makeService();
    const error = await refusal(service.invite(OWNER, SLUG, { email: 'four@example.com', role: 'responder' }));
    expect(error.getStatus()).toBe(HttpStatus.PAYMENT_REQUIRED);
    expect(error.message).toBe(MEMBER_LIMIT_REACHED_MESSAGE);
    expect(error.getResponse()).toBe(MEMBER_LIMIT_REACHED_MESSAGE);
    expect(state.created).toHaveLength(0);
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('never refuses on the starter plan, whose limit is null', async () => {
    state.seatLimit = null;
    state.activeMembers = 40;
    state.pendingInvites = 10;
    const { service, mailer } = makeService();
    const invitation = await service.invite(OWNER, SLUG, { email: 'fifty-one@example.com', role: 'responder' });
    expect(invitation).toMatchObject({ email: 'fifty-one@example.com', role: 'responder', status: 'pending' });
    expect(state.created).toHaveLength(1);
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });
});
