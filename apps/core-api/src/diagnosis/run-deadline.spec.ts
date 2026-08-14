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

  // R1 (112-diagnosis-run-scope-fix): racing a timeout against the engine's
  // promise never stopped the engine itself — it kept running in the
  // background regardless of which side of the race "won" (the zombie-run
  // defect observed live on incident 019fffb7-4c34-…). withDeadline must
  // also fire real cancellation via an AbortController, not just abandon the
  // wait.
  it('aborts the supplied controller at the exact moment the deadline fires', async () => {
    jest.useFakeTimers();
    try {
      const controller = new AbortController();
      const abortSpy = jest.spyOn(controller, 'abort');
      const never = new Promise<void>(() => {
        /* never resolves — simulates a diagnosis run that loops forever */
      });
      const result = withDeadline(never, 5000, controller);
      const assertion = expect(result).rejects.toThrow(DiagnosisTimeoutError);
      expect(abortSpy).not.toHaveBeenCalled();
      jest.advanceTimersByTime(5000);
      await assertion;
      expect(abortSpy).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
      jest.restoreAllMocks();
    }
  });

  it('never aborts the controller when the real work wins before the deadline', async () => {
    jest.useFakeTimers();
    try {
      const controller = new AbortController();
      const abortSpy = jest.spyOn(controller, 'abort');
      await withDeadline(Promise.resolve('fast'), 5000, controller);
      // Advance past where the deadline WOULD have fired, to prove the timer
      // was actually cleared (not merely that abort() hadn't happened yet).
      jest.advanceTimersByTime(5000);
      expect(abortSpy).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
      jest.restoreAllMocks();
    }
  });

  it('omitting the controller entirely behaves exactly as before (no third argument required)', async () => {
    const result = await withDeadline(Promise.resolve('done'), 1000);
    expect(result).toBe('done');
  });
});
