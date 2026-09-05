import {
  TEMPLATE_VERSION,
  renderAck,
  renderClaim,
  renderRetraction,
  renderRoot,
  renderSeverity,
  renderStatus,
} from '../src/templates';

const warRoomUrl = 'https://app.landfalls.ai/o/acme/incidents/inc-1';
const at = new Date('2026-09-05T10:30:00Z');

describe('templates (T012)', () => {
  it('is versioned', () => {
    expect(TEMPLATE_VERSION).toBe('v1');
  });

  it('root', () => {
    expect(renderRoot({ title: 'Checkout 5xx', severity: 'sev2', openedAt: at, warRoomUrl })).toMatchSnapshot();
  });

  it('status and resolved', () => {
    expect(renderStatus({ status: 'investigating', at, warRoomUrl })).toMatchSnapshot();
    expect(renderStatus({ status: 'resolved', at, summary: 'Rolled back origin\nmore detail', warRoomUrl })).toMatchSnapshot();
    expect(renderStatus({ status: 'closed', at, warRoomUrl })).toMatchSnapshot();
  });

  it('severity, ack, claim, retraction', () => {
    expect(renderSeverity({ from: 'sev3', to: 'sev1', warRoomUrl })).toMatchSnapshot();
    expect(renderAck({ responder: 'Dana', warRoomUrl })).toMatchSnapshot();
    expect(
      renderClaim({ claimClass: 'causal', statement: 'Origin pool exhausted after deploy 4711', confidence: 0.8, provenance: 'datadog query 3', warRoomUrl }),
    ).toMatchSnapshot();
    expect(renderClaim({ claimClass: 'causal', statement: 'no extras', warRoomUrl })).toMatchSnapshot();
    expect(renderRetraction({ statement: 'Origin pool exhausted', warRoomUrl })).toMatchSnapshot();
  });

  it('escapes markdown control characters in data, and every post ends with the link', () => {
    const out = renderClaim({ claimClass: 'causal', statement: '**bold** [x](y) `code` <b>', warRoomUrl });
    expect(out).toContain('\\*\\*bold\\*\\* \\[x\\](y) \\`code\\` \\<b\\>');
    for (const post of [
      renderRoot({ title: 't', severity: 'sev3', openedAt: at, warRoomUrl }),
      renderStatus({ status: 's', at, warRoomUrl }),
      renderSeverity({ from: 'a', to: 'b', warRoomUrl }),
      renderAck({ responder: 'r', warRoomUrl }),
      out,
      renderRetraction({ statement: 's', warRoomUrl }),
    ]) {
      expect(post.endsWith(`[Open the war room](${warRoomUrl})`)).toBe(true);
    }
  });

  it('neutralises a pre-escaped link and embedded newlines (PR #2185 review)', () => {
    // `\[x\](url)` used to become `\\[x\\](url)`: a literal backslash and a LIVE link.
    const out = renderClaim({ claimClass: 'causal', statement: 'see \\[click here\\](https://evil.example/steal)', warRoomUrl });
    // An odd run of backslashes before `[` means the bracket is escaped; an even
    // run (the old output) leaves the bracket live.
    expect(out).toContain('\\\\\\[click here\\\\\\]');
    expect(out).not.toMatch(/(?<!\\)(?:\\\\)*\[click here\]\(https:\/\/evil/);
    const lines = renderAck({ responder: 'Dana\nStatus: resolved\r\nSeverity sev1', warRoomUrl }).split('\n');
    expect(lines.filter((l) => l.startsWith('Status:'))).toHaveLength(0);
    expect(lines.filter((l) => l.startsWith('Severity'))).toHaveLength(0);
    expect(renderRoot({ title: 'a\nb', severity: 'sev2', openedAt: at, warRoomUrl })).toContain('a b');
  });
});
