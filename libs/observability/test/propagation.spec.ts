import { trace, context, SpanStatusCode } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { withSpan, markActiveSpanError, setActiveSpanAttribute } from '../src/propagation';

// withSpan's underlying tracer is a no-op TRACER outside a real
// initTelemetry() call (getTracer() falls back safely — see telemetry.ts), so
// span EXPORT is never under test here — but a no-op tracer's spans are still
// real, spy-able objects, and `context.with`/`trace.getActiveSpan()` need a
// real context manager registered to propagate them at all (the bare
// `@opentelemetry/api` package's default is a no-op that does NOT track an
// active span across an async boundary). Production gets this for free —
// `NodeSDK.start()` (telemetry.ts) registers one automatically — so this
// registers the SAME mechanism `scripts/verify-propagation.ts` already uses
// for its own out-of-process check, rather than inventing a different one.
let contextManager: AsyncLocalStorageContextManager;

beforeAll(() => {
  contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
});

afterAll(() => {
  contextManager.disable();
});

describe('withSpan — hardening pass (issue #167, FR-007a)', () => {
  it('returns the wrapped function\'s resolved value', async () => {
    const result = await withSpan('test.op', async () => 42);
    expect(result).toBe(42);
  });

  it('accepts an attributes argument without throwing (additive signature)', async () => {
    const result = await withSpan(
      'test.op',
      async () => 'ok',
      { 'incident.id': 'inc-1', 'tenant.id': 'tenant-1' },
    );
    expect(result).toBe('ok');
  });

  it('behaves identically when attributes is omitted (backward compatibility)', async () => {
    const result = await withSpan('test.op', () => 'sync-ok');
    expect(result).toBe('sync-ok');
  });

  it('rethrows an error from the wrapped function', async () => {
    await expect(
      withSpan('test.op', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });

  it('rethrows an error from the wrapped function even with attributes supplied', async () => {
    await expect(
      withSpan(
        'test.op',
        async () => {
          throw new Error('boom-with-attrs');
        },
        { 'incident.id': 'inc-2' },
      ),
    ).rejects.toThrow('boom-with-attrs');
  });

  // PR #1963 review round 3 (non-blocking item folded in): the specs above
  // only prove withSpan RETHROWS on error, not that it actually RECORDS the
  // error on the span — a regression that silently stopped calling
  // `span.recordException`/`setStatus` would still pass every test above.
  // Spying on the active span's own methods (grabbed from inside the wrapped
  // function, before it throws — the span object is the same instance
  // withSpan's own catch block later calls into) closes that gap.
  it("calls the active span's recordException and setStatus(ERROR) when the wrapped function throws", async () => {
    let recordExceptionSpy: jest.SpyInstance | undefined;
    let setStatusSpy: jest.SpyInstance | undefined;

    await expect(
      withSpan('test.op', async () => {
        const span = trace.getActiveSpan();
        if (span) {
          recordExceptionSpy = jest.spyOn(span, 'recordException');
          setStatusSpy = jest.spyOn(span, 'setStatus');
        }
        throw new Error('boom-recorded');
      }),
    ).rejects.toThrow('boom-recorded');

    expect(recordExceptionSpy).toHaveBeenCalledTimes(1);
    expect(recordExceptionSpy).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom-recorded' }));
    expect(setStatusSpy).toHaveBeenCalledWith(
      expect.objectContaining({ code: SpanStatusCode.ERROR, message: 'boom-recorded' }),
    );
  });

  it('does NOT call recordException/setStatus when the wrapped function succeeds', async () => {
    let recordExceptionSpy: jest.SpyInstance | undefined;
    let setStatusSpy: jest.SpyInstance | undefined;

    await withSpan('test.op', async () => {
      const span = trace.getActiveSpan();
      if (span) {
        recordExceptionSpy = jest.spyOn(span, 'recordException');
        setStatusSpy = jest.spyOn(span, 'setStatus');
      }
      return 'fine';
    });

    expect(recordExceptionSpy).not.toHaveBeenCalled();
    expect(setStatusSpy).not.toHaveBeenCalled();
  });
});

// DiagnosisService.startRun's own catch (a swallow-and-continue, not a
// rethrow — its whole point is that withSpan's own error path never fires
// there) relies on these two being called explicitly from inside its catch
// block, on the still-active span.
describe('markActiveSpanError / setActiveSpanAttribute (issue #167, FR-008)', () => {
  it('markActiveSpanError records the exception and sets ERROR status on the currently-active span', async () => {
    await withSpan('test.op', async () => {
      const span = trace.getActiveSpan();
      const recordExceptionSpy = span && jest.spyOn(span, 'recordException');
      const setStatusSpy = span && jest.spyOn(span, 'setStatus');

      markActiveSpanError(new Error('caught-and-continued'));

      expect(recordExceptionSpy).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'caught-and-continued' }),
      );
      expect(setStatusSpy).toHaveBeenCalledWith(
        expect.objectContaining({ code: SpanStatusCode.ERROR, message: 'caught-and-continued' }),
      );
    });
  });

  it('markActiveSpanError does not throw when there is no active span', () => {
    expect(() => markActiveSpanError(new Error('no span'))).not.toThrow();
  });

  it('markActiveSpanError wraps a non-Error thrown value', async () => {
    await withSpan('test.op', async () => {
      const span = trace.getActiveSpan();
      const recordExceptionSpy = span && jest.spyOn(span, 'recordException');

      markActiveSpanError('a plain string failure');

      expect(recordExceptionSpy).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'a plain string failure' }),
      );
    });
  });

  it('setActiveSpanAttribute attaches an attribute to the currently-active span', async () => {
    await withSpan('test.op', async () => {
      const span = trace.getActiveSpan();
      const setAttributeSpy = span && jest.spyOn(span, 'setAttribute');

      setActiveSpanAttribute('tenant.id', 'tenant-42');

      expect(setAttributeSpy).toHaveBeenCalledWith('tenant.id', 'tenant-42');
    });
  });

  it('setActiveSpanAttribute does not throw when there is no active span', () => {
    expect(() => setActiveSpanAttribute('tenant.id', 'tenant-42')).not.toThrow();
  });
});
