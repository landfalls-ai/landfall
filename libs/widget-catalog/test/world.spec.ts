import { isLand, landDots, project } from '../src';

describe('world outline', () => {
  it('knows land from sea at the resolution the map needs', () => {
    expect(isLand(-6.3, 53.3)).toBe(true); // Ireland
    expect(isLand(8.7, 50.1)).toBe(true); // Frankfurt
    expect(isLand(-77.4, 38.9)).toBe(true); // Virginia
    expect(isLand(139.7, 35.7)).toBe(true); // Tokyo
    expect(isLand(-30, 30)).toBe(false); // mid-Atlantic
    expect(isLand(-150, -30)).toBe(false); // South Pacific
  });

  it('projects the design band and rasterizes a dot grid', () => {
    const [x, y] = project(0, 76, 360, 136);
    expect(x).toBe(180);
    expect(y).toBe(0);
    const dots = landDots(680, 260, 10);
    expect(dots.length).toBeGreaterThan(400);
    expect(dots.length).toBeLessThan(1000);
  });
});
