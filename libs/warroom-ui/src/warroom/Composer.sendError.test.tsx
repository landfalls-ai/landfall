// Composer.sendError.test.tsx — a refused send is said out loud and its text comes back.
//
// Found recording the demo on app.landfalls.ai (2026-09-29): a chat message was
// refused by the edge's rate limit, the composer had already cleared the box, and
// neither host passed `useComposer().error` to the room, so the message was gone
// and nothing on screen said so.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LastSend } from './Composer';
import { draftToRestore } from './Composer';
import { RoomPanel } from './RoomPanel';

const LAST: LastSend = { text: '@maya config fix, not the rollback', attachments: [] };

describe('draftToRestore', () => {
  it('puts a refused message back when the box is still empty', () => {
    expect(draftToRestore(true, false, 'Failed to fetch', '', LAST)).toBe(LAST);
    expect(draftToRestore(true, false, 'Failed to fetch', '   ', LAST)).toBe(LAST);
  });

  it('leaves a sent message gone', () => {
    expect(draftToRestore(true, false, null, '', LAST)).toBeNull();
  });

  it('waits until the send has settled', () => {
    expect(draftToRestore(true, true, 'Failed to fetch', '', LAST)).toBeNull();
  });

  it('never overwrites what the person started typing since', () => {
    expect(draftToRestore(true, false, 'Failed to fetch', 'actually, never mind', LAST)).toBeNull();
  });

  it('does nothing when this composer did not start a send', () => {
    expect(draftToRestore(false, false, 'Failed to fetch', '', LAST)).toBeNull();
    expect(draftToRestore(true, false, 'Failed to fetch', '', null)).toBeNull();
  });
});

describe('RoomPanel shows the send error in the composer', () => {
  function render(sendError?: string | null): string {
    return renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <RoomPanel
          slug="acme"
          incident="inc-1"
          events={[{ seq: 0, type: 'incident.opened', payload: {} }]}
          presence={[]}
          summary={[]}
          investigation="idle"
          onSend={() => undefined}
          sendError={sendError}
          sending={false}
        />
      </QueryClientProvider>,
    );
  }

  it('renders it in the inline alert', () => {
    const html = render('Failed to fetch');
    expect(html).toMatch(/class="wr-composer-error" role="alert">[^<]*Failed to fetch/);
  });

  it('renders no alert when the send went through', () => {
    expect(render(null)).not.toContain('wr-composer-error');
  });
});
