// contactStep.ts — when the invitation page shows the contact step
// (specs/20261017-oncall-contact-details, S1). Pure, so it is testable without
// the page's session and network wiring.

/** The step follows the password step and comes before the welcome card. It
 * needs the organization just joined (`organizationSlug` from the accept
 * response); without one the page goes straight to the welcome card. */
export function showContactStep(args: {
  organizationSlug: string | undefined;
  passwordStepDone: boolean;
  contactStepDone: boolean;
}): boolean {
  return Boolean(args.organizationSlug) && args.passwordStepDone && !args.contactStepDone;
}
