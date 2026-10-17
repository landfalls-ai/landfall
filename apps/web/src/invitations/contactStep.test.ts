import { showContactStep } from './contactStep';

describe('showContactStep (invitation page, S1)', () => {
  it('shows after the password step and before the welcome card', () => {
    expect(showContactStep({ organizationSlug: 'acme', passwordStepDone: true, contactStepDone: false })).toBe(true);
  });
  it('waits for the password step', () => {
    expect(showContactStep({ organizationSlug: 'acme', passwordStepDone: false, contactStepDone: false })).toBe(false);
  });
  it('goes straight to the welcome card once saved or skipped', () => {
    expect(showContactStep({ organizationSlug: 'acme', passwordStepDone: true, contactStepDone: true })).toBe(false);
  });
  it('is skipped when the accept response named no organization', () => {
    expect(showContactStep({ organizationSlug: undefined, passwordStepDone: true, contactStepDone: false })).toBe(false);
    expect(showContactStep({ organizationSlug: '', passwordStepDone: true, contactStepDone: false })).toBe(false);
  });
});
