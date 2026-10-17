import { triggerEntityOf } from '../src/incident-inputs';

describe('triggerEntityOf', () => {
  it('reads a typed entity from the triggering alert', () => {
    expect(triggerEntityOf([{ type: 'incident.triggered', payload: { entity: { kind: 'service', id: 'checkout-api', label: 'Checkout API' } } }])).toEqual({ id: 'checkout-api', kind: 'service', label: 'Checkout API' });
  });
  it('reads a bare string entity', () => {
    expect(triggerEntityOf([{ type: 'incident.triggered', payload: { entity: ' orders-db ' } }])).toEqual({ id: 'orders-db' });
  });
  it('is null without a trigger, for an unknown entity, or for nonsense', () => {
    expect(triggerEntityOf([{ type: 'incident.opened', payload: {} }])).toBeNull();
    expect(triggerEntityOf([{ type: 'incident.triggered', payload: { entity: 'unknown' } }])).toBeNull();
    expect(triggerEntityOf([{ type: 'incident.triggered', payload: { entity: { id: 42 } } }])).toBeNull();
    expect(triggerEntityOf([{ type: 'incident.triggered', payload: null }])).toBeNull();
  });
});
