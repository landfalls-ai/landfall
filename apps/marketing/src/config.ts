/** The product app's URL — where "Create your organization" and "Sign in" send people.
 * Set VITE_APP_URL at build time; defaults to the web app's local dev port. */
export const APP_URL: string = import.meta.env.VITE_APP_URL ?? 'http://localhost:5173';

/** The docs site (apps/docs) — a separate subdomain, so always an absolute URL.
 * Set VITE_DOCS_URL at build time; defaults to the live docs deployment. */
export const DOCS_URL: string = import.meta.env.VITE_DOCS_URL ?? 'https://docs.landfalls.ai';

/** The public, open-source `landfall` CLI repo (feature 050). */
export const CLI_REPO_URL = 'https://github.com/landfalls-ai/landfall-cli';

/** The Landfall community Discord, the "come talk to us" channel. */
export const DISCORD_URL = 'https://discord.gg/G2CnbFhHH';

/** The Landfall X (Twitter) account. */
export const X_URL = 'https://x.com/landfallsai';

/** Direct contact — the operator's own address (also the domain's Google Workspace mailbox,
 * see deploy/aws/envs/shared's MX/SPF records). */
export const CONTACT_EMAIL = 'jhonny@landfalls.ai';

/** Feature 099 (FR-006): the privacy notice must be reachable from every
 * public surface. It lives on the docs site because that site already has
 * routing; marketing is a single page. */
export const PRIVACY_URL = `${DOCS_URL}/privacy`;
