// Runtime head management for the docs SPA, dependency-free by the same
// minimalist choice that keeps this app router-free (see App.tsx). CloudFront
// serves one index.html for every route, so anything per-page (title,
// description, canonical, JSON-LD) has to be set client-side. Before this
// existed, every route shipped the homepage's title, description, and a
// hardcoded canonical of https://docs.landfalls.ai/, which told Google all
// 12 pages were duplicates of one document.
//
// "Upsert" throughout: find the existing tag and update it, else create and
// append. Route changes in this app are full page loads (plain <a> links, no
// history API), so upserting is mostly future-proofing, but it also makes
// this idempotent if that ever changes.
import { PAGES } from './nav';

const ORIGIN = 'https://docs.landfalls.ai';

function upsertMeta(name: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string): void {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function upsertJsonLd(json: object): void {
  let el = document.head.querySelector<HTMLScriptElement>('script[data-lf-jsonld]');
  if (!el) {
    el = document.createElement('script');
    el.setAttribute('type', 'application/ld+json');
    el.setAttribute('data-lf-jsonld', '');
    document.head.appendChild(el);
  }
  el.textContent = JSON.stringify(json);
}

/**
 * Set this route's title, meta description, canonical, and JSON-LD.
 * `route` must be a matched key from App.tsx's ROUTES (never raw
 * window.location), so the canonical is always drawn from the fixed page
 * registry and can never echo a query string or a typo'd path.
 */
export function syncHead(route: string, title: string, description: string): void {
  document.title = title;
  upsertMeta('description', description);
  // The canonical is the environment-neutral name (feature 092) regardless of
  // which alias served the page, which is exactly the point: docs-dev and any
  // future alias consolidate onto one indexed address. Root stays bare '/'.
  upsertCanonical(route === '/' ? `${ORIGIN}/` : `${ORIGIN}${route}`);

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
    url: route === '/' ? `${ORIGIN}/` : `${ORIGIN}${route}`,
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
  upsertJsonLd({
    '@context': 'https://schema.org',
    '@graph': breadcrumb ? [article, breadcrumb] : [article],
  });
}
