// fieldHelp.test.ts: specs/20261018-ui-overhaul (T056). Help leaves the
// placeholder; the placeholder keeps only an example that the help names.
import { exampleOf, tipText } from './fieldHelp';

describe('exampleOf', () => {
  it.each([
    ["Your Sentry organization's slug, e.g. acme-inc.", 'acme-inc'],
    ['e.g. #incidents', '#incidents'],
    ["Your Grafana server's base URL, e.g. http://grafana:3000 for this deployment's own instance.", 'http://grafana:3000'],
    ['Your Jira Cloud address, such as https://acme.atlassian.net, with no path', 'https://acme.atlassian.net'],
    ['Where follow-ups are created, such as OPS', 'OPS'],
    ['e.g. us-east-1', 'us-east-1'],
    ['How the room names this agent, e.g. orders-prod. The agent you run reports in.', 'orders-prod'],
    ['How this server appears in the catalog (e.g. "Grafana MCP")', 'Grafana MCP'],
  ])('finds the example in %j', (help, expected) => {
    expect(exampleOf(help)).toBe(expected);
  });

  it('returns nothing when the help names no example, or only an English word', () => {
    expect(exampleOf('Token from @BotFather')).toBeUndefined();
    expect(exampleOf('Point at a compatible endpoint (e.g. a sandbox).')).toBeUndefined();
    expect(exampleOf(undefined)).toBeUndefined();
    expect(exampleOf('')).toBeUndefined();
  });
});

describe('tipText', () => {
  it('keeps a short help whole', () => {
    expect(tipText('Datadog API key (DD-API-KEY)')).toEqual({ text: 'Datadog API key (DD-API-KEY)', trimmed: false });
  });

  it('cuts a long help at the last whole sentence inside the limit', () => {
    const long = `${'Word '.repeat(10).trim()}. ${'More '.repeat(60).trim()}.`;
    const tip = tipText(long, 40);
    expect(tip.trimmed).toBe(true);
    expect(tip.text).toBe(`${'Word '.repeat(10).trim()}.`);
  });

  it('does not cut at e.g. and falls back to an ellipsis at the word limit', () => {
    const long = `Give a name, e.g. ${'alpha '.repeat(60).trim()}`;
    const tip = tipText(long, 20);
    expect(tip.trimmed).toBe(true);
    expect(tip.text.endsWith('…')).toBe(true);
    expect(tip.text.split(' ').length).toBeLessThanOrEqual(20);
  });
});
