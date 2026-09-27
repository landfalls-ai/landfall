// roomPolling.test.ts — the header and roster poll backs off while the socket
// is live, and the events that change the header are the ones that refetch it.
import {
  ROOM_POLL_CONNECTED_MS,
  ROOM_POLL_FALLBACK_MS,
  changesIncidentState,
  roomRefetchInterval,
} from './roomPolling';

describe('roomRefetchInterval', () => {
  it('keeps the 5s poll while the socket is down', () => {
    expect(roomRefetchInterval(false)).toBe(ROOM_POLL_FALLBACK_MS);
    expect(ROOM_POLL_FALLBACK_MS).toBe(5000);
  });

  it('backs off to a slow sweep, not zero, while the socket is connected', () => {
    expect(roomRefetchInterval(true)).toBe(ROOM_POLL_CONNECTED_MS);
    expect(ROOM_POLL_CONNECTED_MS).toBeGreaterThanOrEqual(15_000);
  });
});

describe('changesIncidentState', () => {
  it.each(['status.changed', 'severity.changed', 'stage.changed', 'category.changed', 'incident.opened'])(
    '%s refetches the header',
    (type) => expect(changesIncidentState(type)).toBe(true),
  );

  it.each(['chat.message', 'finding', 'agent.step', 'widget.upserted', undefined])(
    '%s does not',
    (type) => expect(changesIncidentState(type)).toBe(false),
  );
});
