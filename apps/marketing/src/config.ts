/** The product app's URL — where "Create your organization" and "Sign in" send people.
 * Set VITE_APP_URL at build time; defaults to the web app's local dev port. */
export const APP_URL: string = import.meta.env.VITE_APP_URL ?? 'http://localhost:5173';

/** The docs site (apps/docs) — a separate subdomain, so always an absolute URL.
 * Set VITE_DOCS_URL at build time; defaults to the live docs deployment. */
export const DOCS_URL: string = import.meta.env.VITE_DOCS_URL ?? 'https://docs.landfalls.ai';

/** The public, open-source `landfall` CLI repo (feature 050). */
export const CLI_REPO_URL = 'https://github.com/landfalls-ai/landfall-cli';

/** The Landfall community Discord — the "come talk to us" channel. */
export const DISCORD_URL = 'https://discord.gg/G2CnbFhHH';

/** The @landfallsai X account. Already claimed by this site's `Organization`
 * JSON-LD `sameAs` (index.html), but until now nothing on any page actually
 * linked to it: PR #1933 added a footer link and PR #1935 reverted the whole
 * commit to undo an unrelated illustration, taking the link with it. */
export const X_URL = 'https://x.com/landfallsai';

/** The single canonical one-line description of the product.
 *
 * There were six of these in production simultaneously (the title tag, the
 * marketing hero, the docs index, apps/landing, README, PRODUCT_PLAN), which
 * meant a reader who touched two surfaces met two different products. This is
 * the one the docs index used, because it is the only version that names both
 * the war room and the human-plus-agent pairing. Note "incident response", not
 * "incident management": every other surface says response. */
export const ONE_LINER =
  'Real-time incident response, where humans and AI agents work the same incident in one live war room.';

/** Direct contact — the operator's own address (also the domain's Google Workspace mailbox,
 * see deploy/aws/envs/shared's MX/SPF records). */
export const CONTACT_EMAIL = 'jhonny@landfalls.ai';

/** Feature 099 (FR-006): the privacy notice must be reachable from every
 * public surface. It lives on the docs site because that site already has
 * routing; marketing is a single page. */
export const PRIVACY_URL = `${DOCS_URL}/privacy`;
