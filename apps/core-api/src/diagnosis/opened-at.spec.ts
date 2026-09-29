// The incident's opening time Beacon is told, next to the server's clock (2026-09-29: without
// the date it wrote widget windows in 2024).
import { openedAtOf } from './chat-reaction.service';

describe('openedAtOf', () => {
  it('reads incident.opened, as ISO UTC', () => {
    expect(openedAtOf([{ type: 'chat.message', occurredAt: '2026-09-29T06:00:00Z' }, { type: 'incident.opened', occurredAt: '2026-09-29T05:22:00+00:00' }])).toEqual({
      openedAt: '2026-09-29T05:22:00.000Z',
    });
    expect(openedAtOf([{ type: 'incident.opened', occurredAt: new Date('2026-09-29T05:22:00Z') as unknown as string }])).toEqual({
      openedAt: '2026-09-29T05:22:00.000Z',
    });
  });

  it('is empty when the timeline has no usable opening', () => {
    expect(openedAtOf([])).toEqual({});
    expect(openedAtOf([{ type: 'incident.opened', occurredAt: 'not a date' }])).toEqual({});
  });
});
