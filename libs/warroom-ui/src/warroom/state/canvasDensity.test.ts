import { DEFAULT_DENSITY, DENSITY_CHART_HEIGHT, DENSITY_GRAPH_HEIGHT, keepsOwnSize, loadDensity, saveDensity } from './canvasDensity';

describe('canvasDensity persistence', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('defaults to the wall people have today', () => {
    expect(loadDensity()).toBe('comfortable');
    expect(DEFAULT_DENSITY).toBe('comfortable');
  });

  it('round-trips a choice', () => {
    saveDensity('compact');
    expect(loadDensity()).toBe('compact');
    saveDensity('comfortable');
    expect(loadDensity()).toBe('comfortable');
  });

  it('treats anything it does not recognise as the default', () => {
    store.set('landfall.warroom.canvasDensity', 'enormous');
    expect(loadDensity()).toBe('comfortable');
  });

  it('gives the default wall rather than throwing when storage refuses', () => {
    // A private window that refuses to store should not break the canvas.
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => {
          throw new Error('denied');
        },
      },
    };
    expect(loadDensity()).toBe('comfortable');
    expect(() => saveDensity('compact')).not.toThrow();
  });
});

describe('keepsOwnSize', () => {
  it('leaves a card the viewer explicitly sized alone', () => {
    // An explicit choice outranks a global preference: somebody who dragged a card
    // wider did it because they wanted to see it.
    expect(keepsOwnSize({ h: 320 })).toBe(true);
    expect(keepsOwnSize({ span: 2 })).toBe(true);
    expect(keepsOwnSize({ span: 3, h: 400 })).toBe(true);
  });

  it('lets density decide for a card nobody has touched', () => {
    expect(keepsOwnSize(undefined)).toBe(false);
    expect(keepsOwnSize({})).toBe(false);
  });

  it('cannot tell a deliberate span of 1 from an untouched card, and says so', () => {
    // Recorded rather than hidden: the stored shape has no way to mean "deliberately
    // default". Same lossy-default class as the shared wall's adoption rule.
    expect(keepsOwnSize({ span: 1 })).toBe(false);
  });
});

describe('the heights each density asks for', () => {
  it('is shorter when compact, for both bodies that bake a height into their SVG', () => {
    expect(DENSITY_CHART_HEIGHT.compact).toBeLessThan(DENSITY_CHART_HEIGHT.comfortable);
    expect(DENSITY_GRAPH_HEIGHT.compact).toBeLessThan(DENSITY_GRAPH_HEIGHT.comfortable);
  });

  it('keeps today’s heights as the comfortable default, so nothing moves for anyone who does nothing', () => {
    expect(DENSITY_CHART_HEIGHT.comfortable).toBe(220);
    expect(DENSITY_GRAPH_HEIGHT.comfortable).toBe(280);
  });
});
