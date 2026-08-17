// Pure per-route head metadata builders, shared by BOTH consumers of the page
// registry's title/description fields: src/head.ts (runtime DOM upserts on a
// client-side load) and scripts/prerender.mjs (build-time static HTML, via
// src/entry-prerender.tsx). Extracted from head.ts so the prerendered head and
// the runtime-synced head are the same computation and cannot drift; this
// module must therefore stay free of `document`/`window` (it runs under plain
// Node during the build).
import { PAGES } from './nav';

export const ORIGIN = 'https://docs.landfalls.ai';

/**
 * The canonical URL for a matched route. `route` must be a matched key from
 * App.tsx's ROUTES (never raw window.location), so the canonical is always
 * drawn from the fixed page registry and can never echo a query string or a
 * typo'd path. The canonical is the environment-neutral name (feature 092)
 * regardless of which alias served the page, which is exactly the point:
 * docs-dev and any future alias consolidate onto one indexed address. Root
 * stays bare '/'.
 */
export function canonicalFor(route: string): string {
  return route === '/' ? `${ORIGIN}/` : `${ORIGIN}${route}`;
}

/** The route's TechArticle (+BreadcrumbList where applicable) JSON-LD graph. */
export function buildJsonLd(route: string, title: string, description: string): object {
  const page = PAGES.find((p) => p.path === route);
  const publisher = {
    '@type': 'Organization',
    name: 'Landfall',
    url: 'https://landfalls.ai/',
    logo: { '@type': 'ImageObject', url: 'https://landfalls.ai/icon-512.png' },
  };
  const article = {
    '@type': 'TechArticle',
    headline: title,
    description,
    url: canonicalFor(route),
    publisher,
  };
  // Breadcrumb only for real docs pages: the homepage IS the trail root, and
  // the privacy notice sits outside the docs hierarchy. The middle level is
  // the nav.ts section, which has no landing page of its own, so its `item`
  // URL is deliberately omitted rather than pointed somewhere untrue; Google
  // may decline to render a name-only middle crumb, which costs a cosmetic
  // enhancement, whereas a wrong URL would be a false claim.
  const breadcrumb =
    page && route !== '/' && route !== '/privacy'
      ? {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Landfall Docs', item: `${ORIGIN}/` },
            { '@type': 'ListItem', position: 2, name: page.section },
            { '@type': 'ListItem', position: 3, name: page.label },
          ],
        }
      : null;
  return {
    '@context': 'https://schema.org',
    '@graph': breadcrumb ? [article, breadcrumb] : [article],
  };
}
