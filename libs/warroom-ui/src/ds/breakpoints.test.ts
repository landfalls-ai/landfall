// breakpoints, specs/20261018-ui-overhaul (T016).
import { BREAKPOINTS, breakpointFor, isCompact, isPhone } from './breakpoints';

describe('breakpointFor', () => {
  it('holds the three numbers the stylesheets repeat', () => {
    expect(BREAKPOINTS).toEqual({ phone: 720, compact: 1280, regular: 1600 });
  });

  it('is phone below 720', () => {
    expect(breakpointFor(0)).toBe('phone');
    expect(breakpointFor(360)).toBe('phone');
    expect(breakpointFor(719)).toBe('phone');
  });

  it('is compact from 720 to 1279', () => {
    expect(breakpointFor(720)).toBe('compact');
    expect(breakpointFor(1024)).toBe('compact');
    expect(breakpointFor(1279)).toBe('compact');
  });

  it('is regular from 1280 to 1599', () => {
    expect(breakpointFor(1280)).toBe('regular');
    expect(breakpointFor(1440)).toBe('regular');
    expect(breakpointFor(1599)).toBe('regular');
  });

  it('is wide from 1600', () => {
    expect(breakpointFor(1600)).toBe('wide');
    expect(breakpointFor(2560)).toBe('wide');
  });
});

describe('isPhone and isCompact', () => {
  it('isPhone is true only below 720', () => {
    expect(isPhone(719)).toBe(true);
    expect(isPhone(720)).toBe(false);
  });

  it('isCompact includes phone and stops at 1280', () => {
    expect(isCompact(400)).toBe(true);
    expect(isCompact(1279)).toBe(true);
    expect(isCompact(1280)).toBe(false);
  });
});
