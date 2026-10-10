/**
 * Renders every template to `dist/email-preview/` so a human can open them in
 * a browser (and drop them into a client of choice) without an SMTP server.
 *
 * Email is the one surface with no staging environment — once it is sent it is
 * sent — so the review step has to be cheap enough that nobody skips it.
 *
 * Run: pnpm nx run email-templates:preview
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  incidentInviteEmail,
  incidentResolvedEmail,
  integrationStaleEmail,
  invitationAcceptedEmail,
  organizationInvitationEmail,
  passwordResetEmail,
  verifyEmailEmail,
  welcomeEmail,
} from '../src';
import type { RenderedEmail } from '../src';

const OUT_DIR = join(__dirname, '../../../dist/email-preview');

const SAMPLE_TOKEN = 'b7f3a1c95e2d4806a1f6c2b8d3e0975416a8c4d2e6f0b93715ca8d2f4e60b71c';

const SAMPLES: Array<{ file: string; email: RenderedEmail }> = [
  {
    file: 'organization-invitation.html',
    email: organizationInvitationEmail({
      acceptUrl: `https://app.landfalls.ai/invitations/accept?token=${SAMPLE_TOKEN}`,
      organizationName: 'Acme',
      role: 'admin',
      expiresInDays: 7,
    }),
  },
  {
    file: 'organization-invitation-minimal.html',
    email: organizationInvitationEmail({
      acceptUrl: `https://app.landfalls.ai/invitations/accept?token=${SAMPLE_TOKEN}`,
      expiresInDays: 7,
    }),
  },
  {
    file: 'incident-invite.html',
    email: incidentInviteEmail({
      shareUrl: `https://app.landfalls.ai/o/acme/incidents/redeem?ticket=${SAMPLE_TOKEN}`,
      displayId: 'Acme 42',
      title: 'CloudFront 5xx spike on the checkout path',
      severity: 'sev2',
      expiresInMinutes: 15,
    }),
  },
  {
    file: 'incident-invite-minimal.html',
    email: incidentInviteEmail({
      shareUrl: `https://app.landfalls.ai/o/acme/incidents/redeem?ticket=${SAMPLE_TOKEN}`,
      expiresInMinutes: 15,
    }),
  },
  {
    file: 'password-reset.html',
    email: passwordResetEmail({
      resetUrl: `https://app.landfalls.ai/?resetPassword=1&token=${SAMPLE_TOKEN}`,
      expiresInMinutes: 15,
    }),
  },

  {
    file: 'verify-email.html',
    email: verifyEmailEmail({
      verifyUrl: `https://app.landfalls.ai/?verifyEmail=1&token=${SAMPLE_TOKEN}`,
      expiresInHours: 24,
    }),
  },

  // ---- Lifecycle. No single-use credential, no stated link lifetime.
  {
    file: 'incident-resolved.html',
    email: incidentResolvedEmail({
      postmortemUrl: 'https://app.landfalls.ai/?postmortem=1&slug=acme&incident=019fb74a',
      displayId: 'Acme 42',
      title: 'CloudFront 5xx spike on the checkout path',
      severity: 'sev2',
      duration: '1h 22m',
      participantCount: 6,
    }),
  },
  {
    // A resolution with nothing recorded but the link — the shape a
    // trigger-created incident that nobody titled actually produces.
    file: 'incident-resolved-minimal.html',
    email: incidentResolvedEmail({
      postmortemUrl: 'https://app.landfalls.ai/?postmortem=1&slug=acme&incident=019fb74a',
    }),
  },
  {
    file: 'welcome.html',
    email: welcomeEmail({
      dashboardUrl: 'https://app.landfalls.ai/?org=1&slug=acme',
      organizationName: 'Acme',
    }),
  },
  {
    file: 'welcome-minimal.html',
    email: welcomeEmail({ dashboardUrl: 'https://app.landfalls.ai/?org=1&slug=acme' }),
  },
  {
    file: 'invitation-accepted.html',
    email: invitationAcceptedEmail({
      membersUrl: 'https://app.landfalls.ai/?org=1&slug=acme&tab=settings',
      memberName: 'Dana Okafor',
      organizationName: 'Acme',
    }),
  },
  {
    file: 'integration-stale.html',
    email: integrationStaleEmail({
      integrationsUrl: 'https://app.landfalls.ai/?org=1&slug=acme&tab=integrations',
      providerName: 'Datadog',
      connectionName: 'eu-prod',
      detail: '403 Forbidden — API key is not authorized for this endpoint',
    }),
  },
  {
    file: 'integration-stale-minimal.html',
    email: integrationStaleEmail({
      integrationsUrl: 'https://app.landfalls.ai/?org=1&slug=acme&tab=integrations',
      providerName: 'CloudWatch',
    }),
  },
];

mkdirSync(OUT_DIR, { recursive: true });

const index: string[] = [];
for (const { file, email } of SAMPLES) {
  writeFileSync(join(OUT_DIR, file), email.html, 'utf8');
  writeFileSync(join(OUT_DIR, file.replace(/\.html$/, '.txt')), email.text, 'utf8');
  const kb = (Buffer.byteLength(email.html, 'utf8') / 1024).toFixed(1);
  index.push(`<li><a href="${file}">${file}</a> — <code>${email.subject}</code> (${kb} KB)</li>`);
  // eslint-disable-next-line no-console
  console.log(`${file.padEnd(40)} ${kb.padStart(6)} KB  ${email.subject}`);
}

writeFileSync(
  join(OUT_DIR, 'index.html'),
  `<!doctype html><meta charset="utf-8"><title>Landfall email previews</title>` +
    `<body style="font-family:system-ui;padding:32px"><h1>Landfall email previews</h1><ul>${index.join('')}</ul></body>`,
  'utf8',
);

// eslint-disable-next-line no-console
console.log(`\nwrote ${SAMPLES.length} previews to ${OUT_DIR}`);
