import { walkthroughMailto } from './links';

/** The product app's URL, where "Create your organization" and "Sign in" send people.
 * Set VITE_APP_URL at build time; defaults to the web app's local dev port. */
export const APP_URL: string = import.meta.env.VITE_APP_URL ?? 'http://localhost:5173';

/** The docs site (apps/docs), a separate subdomain, so always an absolute URL.
 * Set VITE_DOCS_URL at build time; defaults to the live docs deployment. */
export const DOCS_URL: string = import.meta.env.VITE_DOCS_URL ?? 'https://docs.landfalls.ai';

/** The public, open-source `landfall` CLI repo (feature 050). */
export const CLI_REPO_URL = 'https://github.com/landfalls-ai/landfall-cli';

/** The @landfallsai X account. Already claimed by this site's `Organization`
 * JSON-LD `sameAs` (index.html), but until now nothing on any page actually
 * linked to it: PR #1933 added a footer link and PR #1935 reverted the whole
 * commit to undo an unrelated illustration, taking the link with it.
 *
 * (The Discord constant that sat above this one went on 2026-10-06: its invite
 * had expired, and nobody staffs a server yet.) */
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
 *     SoftwareApplication, WebSite) and the meta, Open Graph and Twitter
 *     descriptions
 *   - README.md line 5
 *   - apps/docs/src/nav.ts, the index page description
 *   - apps/docs/src/pages/DocsIndex.tsx, the lead paragraph
 *   - apps/marketing/social/x-post-queue.md, the voice guardrail
 *   - apps/web/index.html, the meta, Open Graph and Twitter descriptions
 *
 * Channels first, then the responder's own coding agent, then the room. Say
 * "incident response", never "incident management": every other surface says
 * response.
 *
 * 2026-10-06: the second sentence used to say every finding lands "vetted".
 * Only what a responder's harness shares is staged for the room; Beacon's own
 * findings are not, so the sentence now names the shared context instead of
 * claiming a gate it cannot keep for every finding (landing review D1).
 *
 * 2026-10-19: "favorite harness" became "own coding agent" in this sentence
 * and in every other place a stranger reads cold (the h1, share cards, the
 * docs index). The audience's own vendors say "coding agent" (Anthropic,
 * Cursor, Stack Overflow, JetBrains), no competitor says "harness", and every
 * engineer already reads "harness" as "test harness". "Favorite harness" stays
 * Landfall's own term, introduced right after the plain one
 * (specs/20261019-site-alignment/plan.md, D1). */
export const ONE_LINER =
  "Incidents fragment across Slack, Teams, Zoom, DMs and every responder's own coding agent. Landfall is the one war room where the whole crew works from the same live context.";

/** Direct contact: the operator's own address (also the domain's Google Workspace mailbox,
 * see deploy/aws/envs/shared's MX/SPF records). Shown as visible text under the
 * walkthrough buttons and in the footer, because a mailto link often opens
 * nothing in a phone's in-app browser. */
export const CONTACT_EMAIL = 'jhonny@landfalls.ai';

/** The design-partner path: a "Book a walkthrough" mailto with a fixed subject,
 * so a reply lands in one thread. Sits next to "Create your organization" in
 * the hero and the final CTA. This is the build-time value; the page swaps in
 * a subject carrying the visit's campaign code after it mounts. */
export const WALKTHROUGH_MAILTO = walkthroughMailto(CONTACT_EMAIL);

/** Feature 099 (FR-006): the privacy notice must be reachable from every
 * public surface. It lives on the docs site because that site already has
 * routing; marketing is a single page. */
export const PRIVACY_URL = `${DOCS_URL}/privacy`;

/** The docs pages the landing page links to. */
export const QUICKSTART_URL = `${DOCS_URL}/getting-started`;
export const MANAGER_CONNECTOR_URL = `${DOCS_URL}/integrations/manager-connector`;
