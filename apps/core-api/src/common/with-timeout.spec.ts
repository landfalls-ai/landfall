import { withTimeout } from './with-timeout';

describe('withTimeout', () => {
  afterEach(() => jest.useRealTimers());

  it('returns the value when the promise settles in time, and clears its timer', async () => {
    jest.useFakeTimers();
    const result = withTimeout(Promise.resolve('value'), 1000, 'fallback');
    await expect(result).resolves.toBe('value');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('returns the fallback when the promise is too slow', async () => {
    jest.useFakeTimers();
    const result = withTimeout(new Promise<string>(() => undefined), 1000, 'fallback');
    jest.advanceTimersByTime(1000);
    await expect(result).resolves.toBe('fallback');
  });

  it('returns the fallback when the promise rejects', async () => {
    await expect(withTimeout(Promise.reject(new Error('down')), 1000, 'fallback')).resolves.toBe('fallback');
  });
});
