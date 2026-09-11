// credential-invalidation-hub.spec.ts — feature 091 (GitHub issue #308, epic
// #307), senior design review M1. Unit coverage for the dependency-free hub
// that replaces the earlier `useExisting`/`@Optional()` design (which
// deadlocked Nest's bootstrap — see the class's own header comment).
import { CredentialInvalidationHub } from './credential-invalidation-hub';

describe('CredentialInvalidationHub', () => {
  it('has zero constructor parameters — the entire fix for the M1 bootstrap deadlock', () => {
    // A provider with no dependencies of its own cannot sit on a
    // construction-order cycle. This assertion is deliberately about the
    // constructor's arity, not its behavior: a future change that adds a
    // dependency here should fail this test and prompt re-running the
    // empirical bootstrap check (credential-invalidation-wiring.spec.ts).
    expect(CredentialInvalidationHub.length).toBe(0);
  });

  it('calls every registered callback on invalidate()', () => {
    const hub = new CredentialInvalidationHub();
    const a = jest.fn();
    const b = jest.fn();
    hub.register(a);
    hub.register(b);

    hub.invalidate('t1', 'datadog');

    expect(a).toHaveBeenCalledWith('t1', 'datadog');
    expect(b).toHaveBeenCalledWith('t1', 'datadog');
  });

  it('one throwing registrant does not stop the others from running', () => {
    const hub = new CredentialInvalidationHub();
    const broken = jest.fn(() => {
      throw new Error('boom');
    });
    const healthy = jest.fn();
    hub.register(broken);
    hub.register(healthy);

    expect(() => hub.invalidate('t1', 'datadog')).not.toThrow();
    expect(healthy).toHaveBeenCalledWith('t1', 'datadog');
  });

  it('invalidate() with zero registrants is a harmless no-op', () => {
    const hub = new CredentialInvalidationHub();
    expect(() => hub.invalidate('t1', 'datadog')).not.toThrow();
  });

  it('size reflects the number of registered callbacks (test/wiring-proof seam, M3)', () => {
    const hub = new CredentialInvalidationHub();
    expect(hub.size).toBe(0);
    hub.register(jest.fn());
    hub.register(jest.fn());
    expect(hub.size).toBe(2);
  });
});
