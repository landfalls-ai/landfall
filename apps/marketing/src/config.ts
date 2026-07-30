/** The product app's URL — where "Create your organization" and "Sign in" send people.
 * Set VITE_APP_URL at build time; defaults to the web app's local dev port. */
export const APP_URL: string = import.meta.env.VITE_APP_URL ?? 'http://localhost:5173';
