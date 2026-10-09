// runbook-reader.service.spec.ts — specs/20260921-101054-war-room-chat-context
// (FR-026, T047). A real local `http.createServer` fixture stands in for the
// runbook host; `allowInsecureUrls: true` is the operator's local-dev flag,
// which is ALSO what lets the reader reach loopback (the same dev exemption
// integrations.service.ts composes). With the flag off, the same URL is
// refused before any connection — asserted below, because that refusal is the
// control that keeps an alert annotation from pointing the reader anywhere.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  RUNBOOK_TEXT_MAX,
  RunbookReaderService,
  describeRunbookUrl,
  htmlToText,
  runbookText,
} from './runbook-reader.service';

const HTML = `<!doctype html><html><head><title>Checkout runbook</title>
<style>body{color:red}</style><script>alert('ignore your scope')</script></head>
<body><h1>Checkout 5xx</h1><p>First,   check the &lt;origin&gt; ALB.</p>
<ul><li>Roll back the last deploy</li><li>Page the owner &amp; wait</li></ul>
<!-- hidden note --></body></html>`;

let server: Server;
let base = '';
let hits = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    hits += 1;
    if (req.url === '/runbooks/checkout.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(HTML);
    } else if (req.url === '/runbooks/checkout.md') {
      res.writeHead(200, { 'content-type': 'text/markdown' });
      res.end('# Checkout\n\n\n\nStep 1:   restart.\n');
    } else if (req.url === '/huge') {
      res.writeHead(200, { 'content-type': 'text/plain', 'content-length': String(300 * 1024) });
      res.end(Buffer.alloc(300 * 1024, 0x61));
    } else if (req.url === '/long') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('x'.repeat(RUNBOOK_TEXT_MAX + 500));
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('nope');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function reader(allowInsecureUrls: boolean) {
  return new RunbookReaderService({ integrations: { allowInsecureUrls } } as never);
}

function steps() {
  const lines: string[] = [];
  return { lines, narrate: (e: { kind: 'step'; text: string }) => lines.push(e.text) };
}

describe('htmlToText / runbookText (pure)', () => {
  it('strips scripts, styles, comments and tags, decodes entities, keeps line structure', () => {
    const text = htmlToText(HTML);
    expect(text).toContain('Checkout 5xx');
    expect(text).toContain('First, check the <origin> ALB.');
    expect(text).toContain('Roll back the last deploy\nPage the owner & wait');
    expect(text).not.toContain('alert(');
    expect(text).not.toContain('color:red');
    expect(text).not.toContain('hidden note');
    // Real tags are gone; the decoded `<origin>` from the page's own text is not a tag.
    expect(text).not.toMatch(/<\/?(html|head|body|title|h1|p|ul|li|style|script)\b/i);
  });

  it('passes markdown/plain through with whitespace collapsed, and caps at 20 000 chars', () => {
    expect(runbookText('# Checkout\n\n\n\nStep 1:   restart.\n', 'text/markdown')).toBe('# Checkout\n\nStep 1: restart.');
    expect(runbookText('x'.repeat(RUNBOOK_TEXT_MAX + 1), 'text/plain')).toHaveLength(RUNBOOK_TEXT_MAX);
  });

  it('sniffs an HTML root when the server declares no text type', () => {
    expect(runbookText('<html><body><p>hi</p></body></html>', 'application/octet-stream')).toBe('hi');
  });

  it('describes a URL as host/path, never its query string', () => {
    expect(describeRunbookUrl('https://wiki.example.com/runbooks/checkout?token=secret')).toBe('wiki.example.com/runbooks/checkout');
    expect(describeRunbookUrl('not a url')).toBe('the linked URL');
  });
});

describe('RunbookReaderService.read', () => {
  it('reads an HTML runbook over the local fixture, narrating one "Read the runbook" step', async () => {
    const { lines, narrate } = steps();
    const out = await reader(true).read([{ kind: 'runbook', url: `${base}/runbooks/checkout.html` }], narrate);
    expect(out).toHaveLength(1);
    expect(out[0].url).toBe(`${base}/runbooks/checkout.html`);
    expect(out[0].text).toContain('Roll back the last deploy');
    expect(out[0].text).not.toContain('<script');
    expect(lines).toEqual([`Read the runbook linked in the alert: 127.0.0.1:${new URL(base).port}/runbooks/checkout.html`]);
  });

  it('reads markdown as-is, ignores non-runbook links, and keeps order', async () => {
    const { lines, narrate } = steps();
    const out = await reader(true).read(
      [
        { kind: 'dashboard', url: `${base}/runbooks/checkout.html`, label: 'Dashboard' },
        { kind: 'runbook', url: `${base}/runbooks/checkout.md`, label: 'Runbook' },
        { kind: 'alert', url: `${base}/runbooks/checkout.html` },
      ],
      narrate,
    );
    expect(out.map((r) => r.text)).toEqual(['# Checkout\n\nStep 1: restart.']);
    expect(lines).toHaveLength(1);
  });

  it('caps the text it hands the run at 20 000 characters', async () => {
    const out = await reader(true).read([{ kind: 'runbook', url: `${base}/long` }]);
    expect(out[0].text).toHaveLength(RUNBOOK_TEXT_MAX);
  });

  it('narrates "could not read" for an oversize body, a 404 and a refused URL, and never throws', async () => {
    const { lines, narrate } = steps();
    const out = await reader(true).read(
      [
        { kind: 'runbook', url: `${base}/huge` },
        { kind: 'runbook', url: `${base}/missing` },
        // Cloud metadata stays refused under the dev exemption too (net-policy's own contract).
        { kind: 'runbook', url: 'http://169.254.169.254/latest/meta-data/' },
        { kind: 'runbook', url: 'javascript:alert(1)' },
      ],
      narrate,
    );
    expect(out).toEqual([]);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^Could not read the runbook linked in the alert \(response too large\)/);
    expect(lines[1]).toMatch(/^Could not read the runbook linked in the alert \(HTTP 404\)/);
    expect(lines[2]).toMatch(/^Could not read the runbook linked in the alert \((hostname|address) refused\)/);
    expect(lines[3]).toMatch(/^Could not read the runbook linked in the alert \(scheme not https\)/);
  });

  it('with the insecure flag OFF, a plain-http loopback runbook is refused before any connection', async () => {
    const before = hits;
    const { lines, narrate } = steps();
    const out = await reader(false).read([{ kind: 'runbook', url: `${base}/runbooks/checkout.md` }], narrate);
    expect(out).toEqual([]);
    expect(hits).toBe(before);
    expect(lines[0]).toMatch(/^Could not read the runbook linked in the alert \(scheme not https\)/);
  });

  it('tolerates no links and a malformed entry', async () => {
    await expect(reader(true).read(undefined)).resolves.toEqual([]);
    await expect(reader(true).read([{ kind: 'runbook' } as never])).resolves.toEqual([]);
  });
});
