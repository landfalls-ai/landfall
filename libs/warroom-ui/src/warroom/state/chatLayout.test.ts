import {
  CANVAS_MIN_WIDTH,
  CHAT_MAX_WIDTH,
  CHAT_MIN_WIDTH,
  chatWidthForRatio,
  fitChatWidth,
  ratioForChatWidth,
} from './chatLayout';

// specs/20261018-ui-overhaul (research R3, SC-003): the canvas keeps at least
// CANVAS_MIN_WIDTH whenever the room can hold both minimums, for any request.
describe('fitChatWidth', () => {
  it.each([828, 1024, 1244, 1724])('never leaves the canvas under its minimum in a %ipx room', (room) => {
    for (const requested of [0, 200, 340, 600, 760, 5000]) {
      const chat = fitChatWidth(requested, room);
      expect(chat).toBeGreaterThanOrEqual(CHAT_MIN_WIDTH);
      expect(chat).toBeLessThanOrEqual(CHAT_MAX_WIDTH);
      expect(room - chat).toBeGreaterThanOrEqual(CANVAS_MIN_WIDTH);
    }
  });

  it('caps a width dragged on a big monitor when the room is small (the 228px bug)', () => {
    // 1024px window with the expanded 196px rail: an 828px room.
    expect(fitChatWidth(600, 828)).toBe(828 - CANVAS_MIN_WIDTH);
  });

  it('keeps the chat minimum in a room too narrow for both', () => {
    expect(fitChatWidth(500, 700)).toBe(CHAT_MIN_WIDTH);
  });

  it('honours a request inside the range', () => {
    expect(fitChatWidth(450, 1400)).toBe(450);
  });
});

describe('ratio helpers', () => {
  it('returns null (CSS sizing) without a ratio or a measured room', () => {
    expect(chatWidthForRatio(null, 1200)).toBeNull();
    expect(chatWidthForRatio(0.4, 0)).toBeNull();
    expect(ratioForChatWidth(400, 0)).toBeNull();
  });

  it('round-trips a fitted width through its ratio', () => {
    const ratio = ratioForChatWidth(480, 1200)!;
    expect(chatWidthForRatio(ratio, 1200)).toBe(480);
  });

  it('re-fits a ratio saved on a wide room for a narrow one', () => {
    const ratio = ratioForChatWidth(560, 1724)!;
    expect(1000 - chatWidthForRatio(ratio, 1000)!).toBeGreaterThanOrEqual(CANVAS_MIN_WIDTH);
  });
});
