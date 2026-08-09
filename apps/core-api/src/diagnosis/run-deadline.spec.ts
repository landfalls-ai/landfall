import { DiagnosisTimeoutError, withDeadline } from './run-deadline';

describe('withDeadline (#1035)', () => {
  it('resolves with the underlying value when it finishes before the deadline', async () => {
    const result = await withDeadline(Promise.resolve('done'), 1000);
    expect(result).toBe('done');
  });

  it('propagates the underlying rejection when it fails before the deadline', async () => {
    await expect(withDeadline(Promise.reject(new Error('engine blew up')), 1000)).rejects.toThrow(
      'engine blew up',
    );
  });

  it('rejects with DiagnosisTimeoutError when the promise never settles within the deadline', async () => {
    jest.useFakeTimers();
    try {
      const never = new Promise<void>(() => {
        /* never resolves — simulates a diagnosis run that loops forever */
      });
      const result = withDeadline(never, 5000);
      // Attach the rejection handler BEFORE advancing timers so Jest never
      // observes an unhandled rejection between the two.
      const assertion = expect(result).rejects.toThrow(DiagnosisTimeoutError);
      jest.advanceTimersByTime(5000);
      await assertion;
    } finally {
      jest.useRealTimers();
    }
  });

  it("does not fire the deadline timer once the real work already won", async () => {
    jest.useFakeTimers();
    try {
      const clearSpy = jest.spyOn(global, 'clearTimeout');
      await withDeadline(Promise.resolve('fast'), 5000);
      expect(clearSpy).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
      jest.restoreAllMocks();
    }
  });
});
