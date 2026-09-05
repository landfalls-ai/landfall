import { encodeBuzzTarget, isBuzzTarget, parseBuzzTarget } from '../src/target';

const channelId = '11111111-2222-4333-8444-555555555555';
const root = '1'.repeat(64);
const reply = '2'.repeat(64);

describe('target (T009)', () => {
  it.each([
    [{ channelId }, `buzz:${channelId}`],
    [{ channelId, root }, `buzz:${channelId}!root=${root}`],
    [{ channelId, root, reply }, `buzz:${channelId}!root=${root}!reply=${reply}`],
    [{ channelId, canvas: true }, `buzz:${channelId}!canvas`],
  ])('round-trips %j', (target, encoded) => {
    expect(encodeBuzzTarget(target)).toBe(encoded);
    expect(parseBuzzTarget(encoded)).toEqual(target);
    expect(isBuzzTarget(encoded)).toBe(true);
  });

  it('rejects malformed strings', () => {
    expect(() => parseBuzzTarget('slack:C123')).toThrow(/not a buzz target/);
    expect(() => parseBuzzTarget('buzz:not-a-uuid')).toThrow(/UUID/);
    expect(() => parseBuzzTarget(`buzz:${channelId}!reply=${reply}`)).toThrow(/thread root/);
    expect(() => parseBuzzTarget(`buzz:${channelId}!root=abc`)).toThrow(/64 lowercase hex/);
    expect(() => parseBuzzTarget(`buzz:${channelId}!bogus=1`)).toThrow(/unknown target modifier/);
    expect(() => parseBuzzTarget(`buzz:${channelId}!canvas!root=${root}`)).toThrow(/canvas target/);
    expect(() => encodeBuzzTarget({ channelId, reply })).toThrow(/thread root/);
    expect(isBuzzTarget('slack:C1')).toBe(false);
  });
});
