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
 * There were once six variants of this sentence live at the same time, so a
 * reader who touched two surfaces met two different products. This constant
 * is the source; it is rendered in the footer below. The same sentence is
 * hand-copied, verbatim, into places that cannot import it. When it changes,
 * move every copy in the same commit:
 *
 *   - apps/marketing/index.html, the three JSON-LD descriptions (Organization,
 *     SoftwareApplication, WebSite)
 *   - README.md line 5
 *   - apps/docs/src/nav.ts, the index page description
 *   - apps/docs/src/pages/DocsIndex.tsx, the lead paragraph
 *   - apps/marketing/social/x-post-queue.md, the voice guardrail
 *   - apps/web/index.html, the meta description
 *
 * Channels first, then the responder's favorite harness, then the room; "vetted"
 * carries the admission gate. Say "incident response", never "incident
 * management": every other surface says response. */
export const ONE_LINER =
  "Incidents fragment across Slack, Teams, Zoom, DMs and every responder's favorite harness. Landfall is the one war room where every finding lands, vetted.";

/** Direct contact — the operator's own address (also the domain's Google Workspace mailbox,
 * see deploy/aws/envs/shared's MX/SPF records). */
export const CONTACT_EMAIL = 'jhonny@landfalls.ai';

/** The design-partner path: a "Book a walkthrough" mailto with a fixed subject,
 * so a reply lands in one thread. Sits next to "Create your organization" in
 * the hero, the pricing section and the final CTA. */
export const WALKTHROUGH_MAILTO = 'mailto:' + CONTACT_EMAIL + '?subject=' + encodeURIComponent('Landfall walkthrough');

/** Feature 099 (FR-006): the privacy notice must be reachable from every
 * public surface. It lives on the docs site because that site already has
 * routing; marketing is a single page. */
export const PRIVACY_URL = `${DOCS_URL}/privacy`;
