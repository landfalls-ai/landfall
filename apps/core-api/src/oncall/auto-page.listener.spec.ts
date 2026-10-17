// auto-page.listener.spec.ts — specs/20261017-oncall-routing-autopage (review 1):
// the instant path wakes on `severity.proposed` only, and never throws back
// into the bus.
import { AutoPageListener } from './auto-page.listener';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  orgByTenantId: jest.fn(async () => ({ slug: 'acme' })),
}));

function build() {
  const autoPage = { route: jest.fn(async () => ({ status: 'decided', outcome: 'paged' })) };
  const bus = { subscribe: jest.fn(async () => undefined) };
  const config = { runsBackgroundRole: jest.fn(() => true) };
  const listener = new AutoPageListener(config as never, bus as never, {} as never, autoPage as never);
  return { listener, autoPage, bus, config };
}

const event = (type: string, streamKey = 'incident:inc-1') => ({ id: 'e', tenantId: 't-1', type, streamKey, seq: 1, actorType: 'system', actorId: 'datadog', payload: {}, occurredAt: '' }) as never;

describe('AutoPageListener', () => {
  it('routes on severity.proposed, as the reactor', async () => {
    const h = build();
    await h.listener.onEvent(event('severity.proposed'));
    expect(h.autoPage.route).toHaveBeenCalledWith('t-1', 'acme', 'inc-1', 'reactor');
  });

  it('ignores every other event, including incident.triggered and repeats', async () => {
    const h = build();
    for (const type of ['incident.triggered', 'trigger.repeated', 'trigger.recovered', 'status.changed']) await h.listener.onEvent(event(type));
    await h.listener.onEvent(event('severity.proposed', 'org:x'));
    expect(h.autoPage.route).not.toHaveBeenCalled();
  });

  it('swallows a failure (the backstop routes it)', async () => {
    const h = build();
    h.autoPage.route.mockRejectedValueOnce(new Error('db down'));
    await expect(h.listener.onEvent(event('severity.proposed'))).resolves.toBeUndefined();
  });

  it('subscribes only where the reactors role runs', async () => {
    const h = build();
    h.config.runsBackgroundRole.mockReturnValue(false);
    await h.listener.onModuleInit();
    expect(h.bus.subscribe).not.toHaveBeenCalled();
  });
});
