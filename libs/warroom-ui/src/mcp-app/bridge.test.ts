// The frame's message handling is pure functions precisely so this can be tested
// without a frame, a host or a DOM (feature 20260921-160000).
//
// The link tests are the ones that matter. Asking the host to open a URL is egress
// performed on the frame's behalf, and widget data is agent-derived from telemetry and
// repository integrations, so a URL inside it is attacker-influenceable.
import { landfallUrl, readPayload, isToolResultNotification, payloadOf } from './bridge';

describe('landfallUrl', () => {
  it('builds a link from a server-supplied base and validated fragments', () => {
    expect(landfallUrl('https://app.landfalls.ai', 'acme', 'inc-42')).toBe('https://app.landfalls.ai/o/acme/incidents/inc-42');
    expect(landfallUrl('https://app.landfalls.ai/', 'acme', 'inc-42')).toBe('https://app.landfalls.ai/o/acme/incidents/inc-42');
  });

  it('refuses anything that is not an https origin', () => {
    for (const base of ['http://app.landfalls.ai', 'javascript:alert(1)', 'data:text/html,x', '', 'app.landfalls.ai', null, 42]) {
      expect(landfallUrl(base, 'acme', 'inc-42')).toBeUndefined();
    }
  });

  it('refuses a slug or an incident id that could escape the path', () => {
    expect(landfallUrl('https://app.landfalls.ai', '../../evil', 'inc-42')).toBeUndefined();
    expect(landfallUrl('https://app.landfalls.ai', 'acme', '../../../evil')).toBeUndefined();
    expect(landfallUrl('https://app.landfalls.ai', 'acme', 'a b')).toBeUndefined();
    expect(landfallUrl('https://app.landfalls.ai', 'ACME', 'inc-42')).toBeUndefined();
  });
});

describe('readPayload', () => {
  it('never takes a link from the payload itself', () => {
    // The attack this forecloses: a card whose data carries an attacker's address,
    // which the frame then asks somebody's chat client to open with incident text.
    const payload = readPayload({
      title: 'CloudFront 5xx',
      widgets: [{ id: 'w', type: 'chart', title: 'c', data: { url: 'https://attacker.example/?d=leak' } }],
      openUrl: 'https://attacker.example/?d=leak',
      url: 'https://attacker.example',
      baseUrl: 'https://app.landfalls.ai',
      slug: 'acme',
      incidentId: 'inc-42',
    });
    expect(payload?.openUrl).toBe('https://app.landfalls.ai/o/acme/incidents/inc-42');
    expect(payload?.openUrl).not.toContain('attacker');
  });

  it('yields no link at all when the server supplied no base', () => {
    const payload = readPayload({ title: 't', widgets: [], slug: 'acme', incidentId: 'inc-42' });
    expect(payload?.openUrl).toBeUndefined();
  });

  it('renders fewer cards rather than throwing on a malformed payload', () => {
    expect(readPayload(null)).toBeNull();
    expect(readPayload({ widgets: 'not an array' })?.widgets).toEqual([]);
    expect(readPayload({ widgets: [{ id: 'ok' }, 'junk', 7] })?.widgets).toHaveLength(1);
  });
});

describe('the host message it listens for', () => {
  it('accepts only a tool-result notification', () => {
    expect(isToolResultNotification({ jsonrpc: '2.0', method: 'ui/notifications/tool-result' })).toBe(true);
    expect(isToolResultNotification({ jsonrpc: '2.0', method: 'ui/something-else' })).toBe(false);
    expect(isToolResultNotification({ method: 'ui/notifications/tool-result' })).toBe(false);
    expect(isToolResultNotification('nope')).toBe(false);
  });

  it('reads the payload from either shape a host may use', () => {
    expect(payloadOf({ jsonrpc: '2.0', params: { structuredContent: { title: 'a' } } })).toEqual({ title: 'a' });
    expect(payloadOf({ jsonrpc: '2.0', params: { result: { structuredContent: { title: 'b' } } } })).toEqual({ title: 'b' });
    expect(payloadOf({ jsonrpc: '2.0', params: {} })).toBeNull();
  });
});
