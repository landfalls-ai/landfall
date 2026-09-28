// StatusPage.test.tsx: the Status tab's Updates list (2026-09-28). A status
// update is several lines (headline, status, cause, next update), and the list
// must show them as lines, not collapse them into one run-on sentence.
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusUpdates } from './StatusPage';

const BODY = [
  '[SEV-2] CloudFront 5xx',
  'Status: Identified. We know what is wrong and are working on a fix.',
  'Cause: The 09:55 origin deploy shipped a bad cache config.',
  'Next update: within 30 minutes.',
].join('\n');

describe('<StatusUpdates>', () => {
  it('keeps each line of an approved update on its own line', () => {
    const html = renderToStaticMarkup(
      <StatusUpdates sent={[{ messageId: 'msg-1', kind: 'status-update', body: BODY, approvedByName: 'Dana Ops', simulated: false }]} />,
    );
    const body = /<span[^>]*data-testid="status-update-body"[^>]*>([\s\S]*?)<\/span>/.exec(html);
    expect(body).not.toBeNull();
    expect(body![0]).toContain('white-space:pre-line');
    // the newlines reach the markup; pre-line is what turns them into lines
    expect(body![1]).toBe(BODY);
    expect(html).toContain('Approved by Dana Ops');
    // the kind in plain words (room copy), never the raw `status-update`
    expect(html).toContain('>update<');
    expect(html).not.toContain('status-update<');
  });

  it('shows newest first and says when an update was recorded but not delivered', () => {
    const html = renderToStaticMarkup(
      <StatusUpdates
        sent={[
          { messageId: 'msg-1', kind: 'status-update', body: 'first', simulated: true },
          { messageId: 'msg-2', kind: 'status-update', body: 'second', simulated: false },
        ]}
      />,
    );
    expect(html.indexOf('second')).toBeLessThan(html.indexOf('first'));
    expect(html).toContain('recorded in the room, not delivered');
  });

  it('has a plain empty state', () => {
    expect(renderToStaticMarkup(<StatusUpdates sent={[]} />)).toContain(
      'No updates yet. An update shows here once a person approves it on the Comms tab.',
    );
  });
});
