/**
 * `@landfall/email-templates` — every email Landfall sends, in the landing
 * page's own design system.
 *
 * Templates are pure functions of their inputs: `(input) => { subject, text,
 * html }`. Nothing here reads config, touches a transport, or does I/O, so an
 * email can be rendered and asserted in a unit test and previewed in a browser
 * without an SMTP server anywhere in the loop.
 *
 * Preview them all: `pnpm nx run email-templates:preview`.
 */

export { renderEmail, type EmailShell } from './layout';
export { renderSprite, type Sprite, type SpriteRun } from './pixel-art';
export { renderText, type RenderedEmail } from './rendered-email';
export * as brand from './tokens';
export * as sprites from './sprites';

export {
  organizationInvitationEmail,
  type OrganizationInvitationInput,
} from './templates/organization-invitation';
export { incidentInviteEmail, type IncidentInviteInput } from './templates/incident-invite';
export { passwordResetEmail, type PasswordResetInput } from './templates/password-reset';
