// widgets-data-windows.spec.ts — specs/20260921-102919-widget-brush-zoom T001.
// `WidgetsDataSchema.windows` is an optional map of widgetId -> TimeWindow
// (contracts/widget-data-windows.md); the top level stays strict.
import { WidgetsDataSchema } from '../src/dto/dashboards';

describe('WidgetsDataSchema.windows', () => {
  it('accepts a map with lookback and from/to values', () => {
    const parsed = WidgetsDataSchema.parse({
      widgetIds: ['w-5xx', 'w-top'],
      window: { lookback: '3h' },
      windows: {
        'w-5xx': { from: '2026-09-21T14:02:00.000Z', to: '2026-09-21T14:19:00.000Z' },
        'w-top': { lookback: '15m' },
      },
    });
    expect(parsed.windows).toEqual({
      'w-5xx': { from: '2026-09-21T14:02:00.000Z', to: '2026-09-21T14:19:00.000Z' },
      'w-top': { lookback: '15m' },
    });
  });

  it('is optional', () => {
    const parsed = WidgetsDataSchema.parse({ widgetIds: ['w-5xx'] });
    expect(parsed.windows).toBeUndefined();
  });

  it('rejects a value that is not a window', () => {
    expect(
      WidgetsDataSchema.safeParse({
        widgetIds: ['w-5xx'],
        windows: { 'w-5xx': { since: '3h' } },
      }).success,
    ).toBe(false);
    expect(
      WidgetsDataSchema.safeParse({
        widgetIds: ['w-5xx'],
        windows: { 'w-5xx': { from: '2026-09-21T14:02:00.000Z' } },
      }).success,
    ).toBe(false);
    expect(
      WidgetsDataSchema.safeParse({ widgetIds: ['w-5xx'], windows: { 'w-5xx': 'last 3h' } })
        .success,
    ).toBe(false);
  });

  it('rejects an empty key', () => {
    expect(
      WidgetsDataSchema.safeParse({ widgetIds: ['w-5xx'], windows: { '': { lookback: '3h' } } })
        .success,
    ).toBe(false);
  });

  it('keeps the strict top level', () => {
    expect(
      WidgetsDataSchema.safeParse({
        widgetIds: ['w-5xx'],
        windows: { 'w-5xx': { lookback: '3h' } },
        extra: true,
      }).success,
    ).toBe(false);
  });
});
