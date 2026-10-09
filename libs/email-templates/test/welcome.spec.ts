// welcome.spec.ts: the day-0 email every new organization's creator receives
// (landing review 2026-10-06, conversion-m02 and conversion-05). What it pins,
// in both the HTML and the plain-text part:
//   - suggest only: it never implies an agent can change infrastructure once
//     somebody approves, and it says Landfall never changes infrastructure;
//   - the guided demo is called simulated, never a real incident;
//   - the laptop line is there, and in the text part it sits right above the
//     link it calls "this link";
//   - no em dash or en dash anywhere, the shared brand shell included.
import { welcomeEmail } from '../src';
import { WELCOME_LAPTOP_LINE, WELCOME_SUGGEST_ONLY_LINE } from '../src/templates/welcome';

const DASHBOARD_URL = 'https://app.landfalls.ai/?org=1&slug=acme';

const named = welcomeEmail({ dashboardUrl: DASHBOARD_URL, organizationName: 'Acme' });
const bare = welcomeEmail({ dashboardUrl: DASHBOARD_URL });

/** The words a reader sees in the HTML part, entities decoded where it matters. */
function visibleText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
}

/** The plain-text part with its hard wraps joined back into sentences. */
function flatText(text: string): string {
  return text.replace(/\s+/g, ' ');
}

describe.each([
  ['named', named],
  ['without an organization name', bare],
])('welcome email (%s)', (_label, email) => {
  const html = visibleText(email.html);
  const text = flatText(email.text);

  it('never implies an agent can change infrastructure after an approval', () => {
    for (const part of [html, text]) {
      expect(part).not.toMatch(/approv/i);
      expect(part).toContain(WELCOME_SUGGEST_ONLY_LINE);
      expect(part).toContain('Nothing here needs a credit card.');
    }
  });

  it('calls the guided demo a simulated outage, never a real incident', () => {
    for (const part of [html, text]) {
      expect(part).toContain('A simulated outage on a hosted sandbox. Nothing in it can touch your systems.');
      expect(part).not.toMatch(/real incident/i);
    }
  });

  it('says connecting a coding agent takes a laptop, in both parts', () => {
    expect(WELCOME_LAPTOP_LINE).toBe('Connecting your coding agent takes a laptop. Open this link there to finish.');
    expect(html).toContain(WELCOME_LAPTOP_LINE);
    expect(text).toContain(WELCOME_LAPTOP_LINE);
  });

  it('puts the laptop line right above the link in the text part', () => {
    const laptop = text.indexOf(WELCOME_LAPTOP_LINE);
    const link = text.indexOf(`Open your dashboard: ${DASHBOARD_URL}`);
    expect(laptop).toBeGreaterThan(-1);
    expect(link).toBeGreaterThan(laptop);
    expect(text.slice(laptop + WELCOME_LAPTOP_LINE.length, link).trim()).toBe('');
  });

  it('carries no em dash or en dash, as a character or an entity', () => {
    for (const part of [email.subject, email.html, email.text]) {
      expect(part).not.toMatch(/[\u2013\u2014]|&mdash;|&ndash;|&#8212;|&#8211;|&#x2014;|&#x2013;/i);
    }
  });
});
