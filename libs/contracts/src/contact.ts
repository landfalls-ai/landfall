// The address a customer writes to when something has to be turned on by Landfall: single sign-on,
// SCIM, a higher member limit. One constant, read by the API's refusal messages and by the web
// app's copies of them, so the address changes in one place. It is the same public contact the
// marketing site and the privacy page use (`apps/marketing/src/config.ts` CONTACT_EMAIL).
export const LANDFALL_CONTACT_EMAIL = 'jhonny@landfalls.ai';
