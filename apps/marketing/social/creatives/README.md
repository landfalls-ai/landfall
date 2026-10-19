# Social creatives: the two LinkedIn documents

Built 2026-10-19 for `../linkedin-campaign.md` (posts L2, L5, P1 and P2). Each is a PDF of 1080x1350
pages, which LinkedIn renders as a swipeable document, plus a PNG of its first page for a preview or
for X. The text of `limits-doc` is the docs page `/limits` (`apps/docs/src/pages/Limits.tsx`),
shortened; when that page changes, this document changes in the same pull request. The text of
`five-agents-doc` is the landing page's problem and bring-your-own-agent sections.

| File | Title | Pages | Used by |
| --- | --- | --- | --- |
| `limits-doc.pdf` (`.html`, `-p1.png`) | What Landfall does and does not do | 10 | L5, P2; X post N2 uses the PNG |
| `five-agents-doc.pdf` (`.html`, `-p1.png`) | Five channels. Five coding agents. Zero shared context. | 8 | L2, P1 |

## Build

```
node apps/marketing/social/creatives/tools/build-docs.mjs
node apps/marketing/social/creatives/tools/build-docs.mjs --pngs /tmp/pages   # every page as a PNG
```

`tools/build-docs.mjs` inlines `tools/doc.css`, the app's own fonts (Ploni Esh and Ploni ML from
`libs/warroom-ui/src/ds/assets/fonts/`, base64) and the brand mark (the pixel peak from
`apps/marketing/src/assets/sprites/`, one SVG per ground) into each source page, so the render makes
no network request, then prints the PDF through the repo's own `@playwright/test` Chromium. It
fails, and writes nothing for that document, on an em or en dash in visible text, a font that did
not load, a network request, a page count that differs from `body[data-pages]`, a wrong page
number, a missing mark, or copy that runs into the strip or past the page. The web app serves the
same Ploni faces to the public; whether that licence also covers embedding them in a PDF is a
question for the operator before the first upload.

## Rules the pages follow

- The strip at the foot is identical on every page of a document: the product line and, for the
  limits document, the date it was checked against the product.
- No link on a page. LinkedIn renders pages as pictures; the link goes in the post's first comment
  (`../linkedin-campaign.md`, section 2).
- Every claim on a page is also on the docs site or the landing page, in the same words or
  shorter. A statistic carries its source, date and sample on the same page.
- The sites' own look, from `libs/warroom-ui/src/ds/tokens.css` (the monochrome editorial system
  of the 2026-10-18 UI overhaul, which the landing page and the docs now share): white pages with
  near-black text, hairline rows, rounded cards, the black pill, Ploni Esh for headlines and Ploni
  ML for body; the first and last page are the near-black band the landing page uses for its sea
  sections, with the pixel mark on it. Not the older Storm to Shore navy of the video playbook and
  the paid-test images (`specs/20261006-landing-review/ad-test/creatives/`), which predate the
  overhaul; those three approved images are unchanged here, and re-rendering them in this look is
  a separate decision.
