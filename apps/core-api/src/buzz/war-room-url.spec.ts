import { warRoomUrl } from './war-room-url';

describe('warRoomUrl', () => {
  it('matches the inlined `${webBaseUrl}/o/${slug}/incidents/${id}` shape', () => {
    expect(warRoomUrl('https://app.landfalls.ai', 'acme', 'inc-1')).toBe(
      'https://app.landfalls.ai/o/acme/incidents/inc-1',
    );
  });

  it('appends a fragment for a sub-surface such as the canvas', () => {
    expect(warRoomUrl('https://app.landfalls.ai', 'acme', 'inc-1', 'canvas')).toBe(
      'https://app.landfalls.ai/o/acme/incidents/inc-1#canvas',
    );
  });

  it('tolerates a trailing slash on the base and escapes path pieces', () => {
    expect(warRoomUrl('https://app.landfalls.ai/', 'a b', 'x/y')).toBe(
      'https://app.landfalls.ai/o/a%20b/incidents/x%2Fy',
    );
  });
});
