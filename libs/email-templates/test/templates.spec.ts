// Every template, checked for the things that make a transactional email
// either work or fail silently: the credential-bearing link survives to the
// reader, nothing is injected into the markup, and the plain-text alternative
// carries the same job as the HTML.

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

const ACCEPT_URL = 'https://app.landfalls.ai/invitations/accept?token=abc123def456ghi789jkl';
const SHARE_URL = 'https://app.landfalls.ai/o/acme/incidents/x/share/redeem?ticket=a.b.c';
const RESET_URL = 'https://app.landfalls.ai/?resetPassword=1&token=abc123def456ghi789jkl';
const VERIFY_URL = 'https://app.landfalls.ai/?verifyEmail=1&token=abc123def456ghi789jkl';

const POSTMORTEM_URL = 'https://app.landfalls.ai/?postmortem=1&slug=acme&incident=019fb74a';
const DASHBOARD_URL = 'https://app.landfalls.ai/?org=1&slug=acme';
const MEMBERS_URL = 'https://app.landfalls.ai/?org=1&slug=acme&tab=settings';
const INTEGRATIONS_URL = 'https://app.landfalls.ai/?org=1&slug=acme&tab=integrations';

type Sample = { name: string; email: RenderedEmail; url: string };

/**
 * The three that carry a single-use credential in the URL. Only these state a
 * link lifetime, because only these have one.
 */
const CREDENTIAL: Sample[] = [
  {
    name: 'organization invitation',
    email: organizationInvitationEmail({
      acceptUrl: ACCEPT_URL,
      organizationName: 'Acme',
      role: 'admin',
      expiresInDays: 7,
    }),
    url: ACCEPT_URL,
  },
  {
    name: 'incident invite',
    email: incidentInviteEmail({
      shareUrl: SHARE_URL,
      displayId: 'Acme 42',
      title: 'CloudFront 5xx spike',
      severity: 'sev2',
      expiresInMinutes: 15,
    }),
    url: SHARE_URL,
  },
  {
    name: 'password reset',
    email: passwordResetEmail({ resetUrl: RESET_URL, expiresInMinutes: 15 }),
    url: RESET_URL,
  },
  {
    name: 'verify email',
    email: verifyEmailEmail({ verifyUrl: VERIFY_URL, expiresInHours: 24 }),
    url: VERIFY_URL,
  },
];

/**
 * The lifecycle emails. Each links to an ordinary page behind the reader's own
 * session, so none of them may claim an expiry — a lifetime printed next to a
 * link that has none is simply false, and it teaches readers to ignore the one
 * place the clock genuinely is running.
 */
const LIFECYCLE: Sample[] = [
  {
    name: 'incident resolved',
    email: incidentResolvedEmail({
      postmortemUrl: POSTMORTEM_URL,
      displayId: 'Acme 42',
      title: 'CloudFront 5xx spike',
      severity: 'sev2',
      duration: '1h 22m',
      participantCount: 6,
    }),
    url: POSTMORTEM_URL,
  },
  {
    name: 'welcome',
    email: welcomeEmail({ dashboardUrl: DASHBOARD_URL, organizationName: 'Acme' }),
    url: DASHBOARD_URL,
  },
  {
    name: 'invitation accepted',
    email: invitationAcceptedEmail({
      membersUrl: MEMBERS_URL,
      memberName: 'Dana Okafor',
      organizationName: 'Acme',
    }),
    url: MEMBERS_URL,
  },
  {
    name: 'integration stale',
    email: integrationStaleEmail({
      integrationsUrl: INTEGRATIONS_URL,
      providerName: 'Datadog',
      connectionName: 'eu-prod',
      detail: '403 Forbidden',
    }),
    url: INTEGRATIONS_URL,
  },
];

const ALL: Sample[] = [...CREDENTIAL, ...LIFECYCLE];

describe.each(ALL)('$name', ({ email, url }) => {
  it('carries a subject, an HTML part, and a plain-text alternative', () => {
    expect(email.subject.length).toBeGreaterThan(0);
    expect(email.html).toContain('<!DOCTYPE html');
    expect(email.text.length).toBeGreaterThan(0);
    // A text/plain part is what a terminal client, a screen reader, and most
    // spam filters read. An HTML-only transactional email is a deliverability
    // problem, not a styling preference.
    expect(email.text).not.toContain('<');
  });

  it('puts the link in the button AND in copyable text', () => {
    // `&` is escaped to `&amp;` in markup, which is correct HTML and what a
    // client unescapes back into the request — the reset link's
    // `?resetPassword=1&token=…` is the case that matters.
    const inMarkup = url.replace(/&/g, '&amp;');
    expect(email.html).toContain(`href="${inMarkup}"`);
    // The literal URL must survive as visible text too: the reader whose
    // client eats the button still has a single-use credential to redeem.
    const withoutHrefs = email.html.replace(/href="[^"]*"/g, '');
    expect(withoutHrefs).toContain(inMarkup);
    expect(email.text).toContain(url);
  });

  it('renders the brand shell — mark, story, footer', () => {
    expect(email.html).toContain('Landfall');
    expect(email.html).toContain('The name');
    expect(email.html).toContain('Real-time incident management as a co-op voyage.');
    // The pixel mark is a table of coloured cells, never an <img>: remote
    // images are blocked by default and SVG is stripped outright.
    expect(email.html).not.toContain('<img');
    expect(email.html).not.toContain('<svg');
  });

  it('is flat like the site: a hairline, rounded corners, no shadow', () => {
    // Marketing and the app went flat in PR #2391. The old shell drew a 2px ink
    // border and a hard shadow, which in email was an ink-filled cell revealed
    // by padding on the right and bottom, so there is no box-shadow to grep for.
    expect(email.html).not.toContain('box-shadow');
    expect(email.html).not.toContain('padding:0 4px 4px 0');
    expect(email.html).not.toMatch(/\b[2-9]px solid/);
    expect(email.html).toContain('border:1px solid #ebebeb');
    expect(email.html).toContain('border-radius:12px');
    // The white message sits on the site's light page colour, so it still reads
    // as a card where a client drops the hairline or the corners (Outlook).
    expect(email.html).toMatch(/<body style="[^"]*background-color:#fafafa/);
    // Outlook drops rgba() on a border and paints nothing, so every border
    // colour is a six-digit hex.
    for (const [, colour] of email.html.matchAll(/border(?:-top|-bottom)?:\s*\d+px solid ([^;"]+)/g)) {
      expect(colour).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('sets an explicit preheader so clients do not scrape one', () => {
    expect(email.html).toMatch(/max-height:0[^>]*>[^<]+/);
  });

  it('stays well under the 102KB Gmail clipping threshold', () => {
    expect(Buffer.byteLength(email.html, 'utf8')).toBeLessThan(60 * 1024);
  });

});

describe.each(CREDENTIAL)('$name (credential-bearing)', ({ email }) => {
  it('states how long the link is valid, in both parts', () => {
    expect(email.html.toLowerCase()).toContain('valid for');
    expect(email.text.toLowerCase()).toContain('valid for');
    expect(email.html.toLowerCase()).toContain('single use');
  });
});

describe.each(LIFECYCLE)('$name (lifecycle)', ({ email }) => {
  it('claims no link lifetime, because its link has none', () => {
    expect(email.html.toLowerCase()).not.toContain('valid for');
    expect(email.text.toLowerCase()).not.toContain('valid for');
    expect(email.html.toLowerCase()).not.toContain('single use');
  });
});

describe('escaping', () => {
  it('escapes interpolated values rather than emitting them as markup', () => {
    const email = organizationInvitationEmail({
      acceptUrl: 'https://app.landfalls.ai/invitations/accept?token=t',
      organizationName: '<script>alert(1)</script>',
      role: '"><b>admin',
      expiresInDays: 7,
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).not.toContain('"><b>admin');
  });

  it('keeps a CRLF-bearing organization name out of the subject header', () => {
    // The body is protected by escapeHtml; the subject is a mail HEADER, where
    // a bare CR or LF ends the field and starts another one. Nodemailer strips
    // those itself, but that is the transport's behaviour, not ours.
    const email = organizationInvitationEmail({
      acceptUrl: ACCEPT_URL,
      organizationName: 'Acme\r\nBcc: victim@example.com',
      expiresInDays: 7,
    });
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.subject).toBe('You have been invited to Acme Bcc: victim@example.com on Landfall');
  });

  it('clamps a pathologically long organization name', () => {
    const email = organizationInvitationEmail({
      acceptUrl: ACCEPT_URL,
      organizationName: 'A'.repeat(4096),
      expiresInDays: 7,
    });
    expect(email.subject.length).toBeLessThan(120);
    expect(email.subject).toContain('…');
  });

  it('flattens a multi-line incident title so it cannot restructure the message', () => {
    const email = incidentInviteEmail({
      shareUrl: SHARE_URL,
      displayId: 'Acme 42',
      title: 'Checkout down\nSeverity: sev1 (not really)',
      expiresInMinutes: 15,
    });
    // One `Title:` line in the text part, and no injected second line.
    expect(email.text.match(/^Title: /gm)?.length).toBe(1);
    expect(email.text).not.toMatch(/^Severity: sev1 \(not really\)$/m);
  });

  it('escapes a hostile URL into the href without breaking out of the attribute', () => {
    const email = passwordResetEmail({
      resetUrl: 'https://app.landfalls.ai/?token=t"><script>alert(1)</script>',
      expiresInMinutes: 15,
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&quot;&gt;&lt;script&gt;');
  });
});

describe('optional context', () => {
  it('invitation falls back to generic copy without an organization name', () => {
    const email = organizationInvitationEmail({ acceptUrl: ACCEPT_URL, expiresInDays: 7 });
    expect(email.subject).toBe('You have been invited to Landfall');
    expect(email.html).toContain('Join your crew on Landfall.');
    expect(email.html).not.toContain('undefined');
    expect(email.text).not.toContain('undefined');
  });

  it('invitation names the organization when it is known', () => {
    const email = organizationInvitationEmail({
      acceptUrl: ACCEPT_URL,
      organizationName: 'Acme',
      expiresInDays: 7,
    });
    expect(email.subject).toBe('You have been invited to Acme on Landfall');
    expect(email.html).toContain('Join Acme on Landfall.');
  });

  it('incident invite keeps a stable subject the integration suite matches on', () => {
    // apps/core-api/test/integration/incident-share.integration-spec.ts finds
    // the ticket by this subject fragment; password-reset matches its own
    // subject exactly. Changing either silently breaks those suites.
    expect(incidentInviteEmail({ shareUrl: SHARE_URL, expiresInMinutes: 15 }).subject).toContain(
      'invited to a Landfall incident',
    );
    expect(passwordResetEmail({ resetUrl: RESET_URL, expiresInMinutes: 15 }).subject).toBe(
      'Reset your Landfall password',
    );
  });

  it('incident invite omits the detail block entirely when nothing is known yet', () => {
    const bare = incidentInviteEmail({ shareUrl: SHARE_URL, expiresInMinutes: 15 });
    expect(bare.html).toContain('An incident is live');
    expect(bare.html).not.toContain('undefined');
    expect(bare.text).not.toContain('Title:');
  });

  it('incident invite never carries a raw incident UUID', () => {
    const email = incidentInviteEmail({
      shareUrl: 'https://app.landfalls.ai/o/acme/incidents/redeem?ticket=a.b.c',
      displayId: 'Acme 42',
      title: 'CloudFront 5xx spike',
      severity: 'sev2',
      expiresInMinutes: 15,
    });
    expect(email.html).toContain('Acme 42');
    expect(email.html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });
});

describe('lifecycle context', () => {
  it('incident-resolved names the incident and its duration in the subject', () => {
    expect(
      incidentResolvedEmail({
        postmortemUrl: POSTMORTEM_URL,
        displayId: 'Acme 42',
        duration: '1h 22m',
      }).subject,
    ).toBe('Acme 42 resolved after 1h 22m');
  });

  it('incident-resolved degrades to a generic subject when nothing is projected', () => {
    // A trigger-created incident nobody titled is a real shape (feature 040
    // fixed exactly that class of null), so the bare case has to read as a
    // finished sentence rather than as a template with holes in it.
    const bare = incidentResolvedEmail({ postmortemUrl: POSTMORTEM_URL });
    expect(bare.subject).toBe('Your Landfall incident is resolved');
    expect(bare.html).not.toContain('undefined');
    expect(bare.text).not.toContain('undefined');
    expect(bare.text).not.toContain('Title:');
  });

  it('incident-resolved never carries a raw incident UUID', () => {
    // Identity guardrail (feature 024). Email is forwarded, archived and
    // indexed well outside our control, so it is the worst place to leak one.
    const email = incidentResolvedEmail({
      postmortemUrl: 'https://app.landfalls.ai/?postmortem=1&slug=acme&incident=short',
      displayId: 'Acme 42',
      title: 'CloudFront 5xx spike',
      duration: '1h 22m',
    });
    expect(email.html).toContain('Acme 42');
    expect(email.html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it('incident-resolved omits a participant count it does not have', () => {
    // NB: "in the room" also appears in the footer note ("you were in the room
    // for this incident"), so this asserts the ledger LINE, not the phrase.
    const none = incidentResolvedEmail({ postmortemUrl: POSTMORTEM_URL, participantCount: 0 });
    expect(none.html).not.toMatch(/\d+ in the room/);
    expect(none.text).not.toContain('In the room:');

    const some = incidentResolvedEmail({ postmortemUrl: POSTMORTEM_URL, participantCount: 6 });
    expect(some.html).toMatch(/6 in the room/);
    expect(some.text).toContain('In the room: 6');
  });

  it('welcome names the organization, and still reads without one', () => {
    expect(welcomeEmail({ dashboardUrl: DASHBOARD_URL, organizationName: 'Acme' }).subject).toBe(
      "Acme is ready. Here's the 2-minute version.",
    );
    const bare = welcomeEmail({ dashboardUrl: DASHBOARD_URL });
    expect(bare.subject).toBe('Your Landfall organization is ready.');
    expect(bare.html).not.toContain('undefined');
  });

  it('invitation-accepted degrades through both missing fields', () => {
    expect(
      invitationAcceptedEmail({
        membersUrl: MEMBERS_URL,
        memberName: 'Dana Okafor',
        organizationName: 'Acme',
      }).subject,
    ).toBe('Dana Okafor joined Acme');
    expect(
      invitationAcceptedEmail({ membersUrl: MEMBERS_URL, memberName: 'Dana Okafor' }).subject,
    ).toBe('Dana Okafor joined your organization');
    const bare = invitationAcceptedEmail({ membersUrl: MEMBERS_URL });
    expect(bare.subject).toBe('Your invitation was accepted');
    expect(bare.html).not.toContain('undefined');
  });

  it('keeps a CRLF-bearing member name out of the subject header', () => {
    // `memberName` is chosen by the person who just joined — the one value in
    // this set an outsider controls directly, and it lands in a mail header.
    const email = invitationAcceptedEmail({
      membersUrl: MEMBERS_URL,
      memberName: 'Dana\r\nBcc: victim@example.com',
      organizationName: 'Acme',
    });
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.subject).toBe('Dana Bcc: victim@example.com joined Acme');
  });

  it('integration-stale names the connection when there is more than one', () => {
    const named = integrationStaleEmail({
      integrationsUrl: INTEGRATIONS_URL,
      providerName: 'Datadog',
      connectionName: 'eu-prod',
    });
    expect(named.subject).toBe('Landfall lost access to Datadog');
    expect(named.html).toContain('Datadog (eu-prod)');
  });

  it("integration-stale shows the provider's own error as a diagnostic, or not at all", () => {
    const withDetail = integrationStaleEmail({
      integrationsUrl: INTEGRATIONS_URL,
      providerName: 'Datadog',
      detail: '403 Forbidden',
    });
    expect(withDetail.html).toContain('Provider said: 403 Forbidden');
    // Never the headline: it is written for an operator, not for whoever opens
    // the email.
    expect(withDetail.subject).not.toContain('403');

    const without = integrationStaleEmail({
      integrationsUrl: INTEGRATIONS_URL,
      providerName: 'CloudWatch',
    });
    expect(without.html).not.toContain('Provider said');
    expect(without.html).not.toContain('undefined');
  });

  it('integration-stale escapes a hostile provider error rather than emitting markup', () => {
    // `detail` is relayed verbatim from a third-party API response.
    const email = integrationStaleEmail({
      integrationsUrl: INTEGRATIONS_URL,
      providerName: 'Datadog',
      detail: '<script>alert(1)</script>',
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
  });
});

// --- incidentPageEmail (epic #197, notification channel breadth) -----------
// Body-driven by design (senior design review finding M1): the template takes
// the single already-composed plain-text page body, never separate
// severity/entity/impact/responderName/role/dashboardUrl/onboardingSnippet/
// ackUrl fields — see incident-page.ts's own doc comment for why.
describe('incidentPageEmail', () => {
  const MINIMAL_BODY = 'You are on-call (primary) and have been paged.\nDashboard: https://app.example/o/acme/incidents/inc123';

  it('renders all three RenderedEmail parts non-empty for a minimal body', () => {
    const email = incidentPageEmail({ body: MINIMAL_BODY });
    expect(email.subject.length).toBeGreaterThan(0);
    expect(email.text.length).toBeGreaterThan(0);
    expect(email.html.length).toBeGreaterThan(0);
    expect(email.text).toContain(MINIMAL_BODY.split('\n')[0]);
  });

  it('has a fixed, non-UUID, non-incident-identifying subject', () => {
    const email = incidentPageEmail({ body: MINIMAL_BODY });
    expect(email.subject).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i); // no UUID shape
    expect(email.subject.toLowerCase()).toContain('on-call');
  });

  it('does NOT double-escape a body already pre-escaped by escapeUntrusted() (research.md S2 regression)', () => {
    // Shaped exactly the way libs/oncall/src/paging.ts's escapeUntrusted()
    // actually produces it: a hostile severity/entity/impact turned into
    // &amp;/&lt;/&gt; upstream, BEFORE this template ever sees it.
    const preEscapedBody = [
      'You are on-call (primary) and have been paged.',
      '[SEV-2] Incident on &lt;script&gt;alert(1)&lt;/script&gt; — a &amp; b &gt; c.',
      'Dashboard: https://app.example/o/acme/incidents/inc123',
    ].join('\n');
    const email = incidentPageEmail({ body: preEscapedBody });

    // The already-escaped entities must appear EXACTLY ONCE encoded, never
    // double-encoded (&amp;amp;, &amp;lt;, &amp;gt; must never appear).
    expect(email.html).not.toContain('&amp;amp;');
    expect(email.html).not.toContain('&amp;lt;');
    expect(email.html).not.toContain('&amp;gt;');
    // The escaped tag must still read as inert markup, never as a live tag.
    expect(email.html).not.toContain('<script>alert(1)</script>');
    expect(email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('preserves a multi-line body\'s line breaks via white-space:pre-wrap, not a <br> transform', () => {
    const multiline = 'Line one.\nLine two.\nLine three.';
    const email = incidentPageEmail({ body: multiline });

    expect(email.html).toContain('white-space:pre-wrap');
    // The raw newlines are still present in the HTML source (CSS renders
    // them, no string transform replaced them with <br> tags).
    expect(email.html).toContain('Line one.\nLine two.\nLine three.');
    expect(email.html).not.toContain('<br>');
    // The text part preserves the body's own lines exactly.
    expect(email.text).toContain('Line one.');
    expect(email.text).toContain('Line two.');
    expect(email.text).toContain('Line three.');
  });

  it('omitting renderText\'s url/urlLabel produces no dangling "undefined" fragments', () => {
    const email = incidentPageEmail({ body: MINIMAL_BODY });
    expect(email.text).not.toContain('undefined');
  });
});

// --- renderText's now-optional url/urlLabel (Phase 2 foundational change) --
describe('renderText backward compatibility (url/urlLabel now optional)', () => {
  it('every existing caller (which passes both) is unaffected', () => {
    // incidentInviteEmail is renderText's original caller; its text part must
    // still carry the URL block exactly as before.
    const email = incidentInviteEmail({ shareUrl: SHARE_URL, expiresInMinutes: 15 });
    expect(email.text).toContain('Open the war room:');
    expect(email.text).toContain(SHARE_URL);
  });
});
