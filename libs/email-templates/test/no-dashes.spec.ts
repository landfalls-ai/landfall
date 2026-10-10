// no-dashes.spec.ts: every email Landfall sends reads without an em dash or an
// en dash, in its subject, its HTML part and its plain-text part, the shared
// brand shell included (landing review 2026-10-06, the global writing rule).
// It also pins the incident invite to suggest only: it used to say every
// state-changing action "still waits for a human", which implies an agent
// writes once someone attends, and Landfall never runs a fix.
import {
  incidentInviteEmail,
  incidentPageEmail,
  incidentResolvedEmail,
  integrationStaleEmail,
  invitationAcceptedEmail,
  organizationInvitationEmail,
  passwordResetEmail,
  verifyEmailEmail,
  welcomeEmail,
  type RenderedEmail,
} from '../src';
import { INCIDENT_INVITE_SUGGEST_ONLY_LINE } from '../src/templates/incident-invite';

const DASH = /[–—]|&mdash;|&ndash;|&#8212;|&#8211;|&#x2014;|&#x2013;/i;

/** Each template with its optional context filled in, so every branch's copy is rendered. */
const EMAILS: Array<[string, RenderedEmail]> = [
  ['welcome', welcomeEmail({ dashboardUrl: 'https://app.landfalls.ai/?org=1&slug=acme', organizationName: 'Acme' })],
  ['welcome without a name', welcomeEmail({ dashboardUrl: 'https://app.landfalls.ai/?org=1&slug=acme' })],
  [
    'organization invitation',
    organizationInvitationEmail({
      acceptUrl: 'https://app.landfalls.ai/invitations/accept?token=t',
      organizationName: 'Acme',
      role: 'admin',
      expiresInDays: 7,
    }),
  ],
  [
    'organization invitation without a name',
    organizationInvitationEmail({ acceptUrl: 'https://app.landfalls.ai/invitations/accept?token=t', expiresInDays: 7 }),
  ],
  [
    'incident invite',
    incidentInviteEmail({
      shareUrl: 'https://app.landfalls.ai/o/acme/incidents/redeem?ticket=a.b.c',
      displayId: 'Acme 42',
      title: 'CloudFront 5xx spike',
      severity: 'sev2',
      expiresInMinutes: 15,
    }),
  ],
  [
    'incident invite with nothing known yet',
    incidentInviteEmail({ shareUrl: 'https://app.landfalls.ai/o/acme/incidents/redeem?ticket=a.b.c', expiresInMinutes: 15 }),
  ],
  ['incident page', incidentPageEmail({ body: 'You are on-call (primary) and have been paged.' })],
  [
    'incident resolved',
    incidentResolvedEmail({
      postmortemUrl: 'https://app.landfalls.ai/?postmortem=1&slug=acme&incident=1',
      displayId: 'Acme 42',
      title: 'CloudFront 5xx spike',
      severity: 'sev2',
      duration: '1h 22m',
      participantCount: 6,
    }),
  ],
  [
    'invitation accepted',
    invitationAcceptedEmail({
      membersUrl: 'https://app.landfalls.ai/?org=1&slug=acme&tab=settings',
      memberName: 'Dana Okafor',
      organizationName: 'Acme',
    }),
  ],
  [
    'integration stale',
    integrationStaleEmail({
      integrationsUrl: 'https://app.landfalls.ai/?org=1&slug=acme&tab=integrations',
      providerName: 'Datadog',
      connectionName: 'eu-prod',
      detail: '403 Forbidden',
    }),
  ],
  ['password reset', passwordResetEmail({ resetUrl: 'https://app.landfalls.ai/?resetPassword=1&token=t', expiresInMinutes: 15 })],
  ['verify email', verifyEmailEmail({ verifyUrl: 'https://app.landfalls.ai/?verifyEmail=1&token=t', expiresInHours: 24 })],
];

describe.each(EMAILS)('%s', (_name, email) => {
  it('carries no em dash or en dash, as a character or an entity', () => {
    expect(email.subject).not.toMatch(DASH);
    expect(email.html).not.toMatch(DASH);
    expect(email.text).not.toMatch(DASH);
  });
});

describe('incident invite: suggest only', () => {
  const email = incidentInviteEmail({
    shareUrl: 'https://app.landfalls.ai/o/acme/incidents/redeem?ticket=a.b.c',
    expiresInMinutes: 15,
  });

  it('says Landfall never runs a fix, in both parts', () => {
    expect(email.html).toContain(INCIDENT_INVITE_SUGGEST_ONLY_LINE);
    expect(email.text.replace(/\s+/g, ' ')).toContain(INCIDENT_INVITE_SUGGEST_ONLY_LINE);
  });

  it('never implies a state-changing action runs once a person is there', () => {
    for (const part of [email.html, email.text]) {
      expect(part).not.toMatch(/state-changing|waits for a human|unattended|dry-run/i);
    }
  });
});
