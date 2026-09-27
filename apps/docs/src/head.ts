// Runtime head management for the docs SPA, dependency-free by the same
// minimalist choice that keeps this app router-free (see App.tsx). Each route
// is now also PRERENDERED at build time (scripts/prerender.mjs) with the same
// metadata already in the served HTML; this runtime path stays because (a) a
// route served through the CloudFront SPA fallback (trailing-slash variants,
// unknown paths) still gets the homepage's file and needs its head corrected
// client-side, and (b) it keeps local `vite` dev correct with no prerender
// step. The values themselves come from src/head-data.ts, the ONE computation
// both the prerenderer and this file share, so the two can never disagree.
// Before any of this existed, every route shipped the homepage's title,
// description, and a hardcoded canonical of https://docs.landfalls.ai/, which
// told Google all 12 pages were duplicates of one document.
//
// "Upsert" throughout: find the existing tag and update it, else create and
// append. That made this idempotent as future-proofing when routes were only
// ever client-rendered; with prerendering it is load-bearing: the prerendered
// head already carries these exact tags (the JSON-LD script carries the same
// data-lf-jsonld marker), and syncHead must update them in place, never append
// duplicates.
import { buildJsonLd, canonicalFor } from './head-data';

function upsertMeta(name: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/** Same as upsertMeta, keyed on `property` (the Open Graph tags) rather than `name`. */
function upsertMetaByProperty(property: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[property="${property}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('property', property);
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
 * Set this route's title, meta description, social-card title and
 * description (Open Graph and Twitter), canonical, and JSON-LD.
 * `route` must be a matched key from App.tsx's ROUTES (never raw
 * window.location), so the canonical is always drawn from the fixed page
 * registry and can never echo a query string or a typo'd path.
 */
export function syncHead(route: string, title: string, description: string): void {
  document.title = title;
  upsertMeta('description', description);
  // Mirrors the four per-route social-card replacements in
  // scripts/prerender.mjs, so a route served through the SPA fallback
  // carries the same card as its prerendered file.
  upsertMetaByProperty('og:title', title);
  upsertMeta('twitter:title', title);
  upsertMetaByProperty('og:description', description);
  upsertMeta('twitter:description', description);
  upsertCanonical(canonicalFor(route));
  upsertJsonLd(buildJsonLd(route, title, description));
}
