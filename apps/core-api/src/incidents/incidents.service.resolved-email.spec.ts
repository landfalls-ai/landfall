// The resolved wrap-up email links to a page of the WEB app. It was built on
// `publicBaseUrl`, the API's host, where `/?postmortem=1&...` is not a page, so
// every emailed "Read the postmortem" link was dead on a deployed environment
// (production: PUBLIC_BASE_URL is api.landfalls.ai, WEB_BASE_URL app.landfalls.ai).
import { IncidentsService } from './incidents.service';

const API = 'https://api.landfalls.ai';
const WEB = 'https://app.landfalls.ai';
const PERSON = '22222222-2222-4222-8222-222222222222';
const INCIDENT = '33333333-3333-4333-8333-333333333333';

function build() {
  const send = jest.fn(async () => undefined);
  const prisma = { user: { findMany: jest.fn(async () => [{ email: 'ana@example.com' }]) } };
  const config = { publicBaseUrl: `${API}/`, webBaseUrl: `${WEB}/` };
  const service = new IncidentsService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    { send } as never,
    config as never,
    {} as never,
  );
  return { service, send };
}

const notice = {
  number: 7,
  title: 'Checkout 5xx',
  severity: 'sev2',
  durationMs: 600_000,
  participantCount: 3,
  humanActorIds: [PERSON, 'guest:abc'],
};

describe('IncidentsService resolved email link', () => {
  it('points at the web app, never the API host', async () => {
    const { service, send } = build();
    await (service as unknown as {
      sendIncidentResolvedEmails(o: string, s: string, i: string, n: typeof notice): Promise<void>;
    }).sendIncidentResolvedEmails('Acme', 'acme', INCIDENT, notice);

    expect(send).toHaveBeenCalledTimes(1);
    const [to, email] = send.mock.calls[0] as unknown as [string, { html: string; text: string }];
    expect(to).toBe('ana@example.com');
    const url = `${WEB}/?postmortem=1&slug=acme&incident=${INCIDENT}`;
    expect(email.text).toContain(url);
    expect(email.html).toContain(`postmortem=1&amp;slug=acme&amp;incident=${INCIDENT}`);
    expect(email.html).toContain(WEB);
    expect(email.html).not.toContain(API);
    expect(email.text).not.toContain(API);
  });
});
