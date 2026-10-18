// measure.mjs — the page measurement used by the 2026-10-18 UI review
// (specs/20261018-ui-overhaul, research R11). `measurePage` runs INSIDE the
// browser (Playwright `page.evaluate`), so it must stay self-contained: no
// imports, no closures over module scope. `judge` runs in Node and is the
// pure pass/fail rule the unit test pins.

/** Runs in the page. Returns the raw numbers for one route at one width. */
export function measurePage() {
  const vw = innerWidth;
  const vh = innerHeight;
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0;
  };
  const main = document.querySelector('main') || document.querySelector('.wr-root') || document.body;
  const words = (t) => (t || '').trim().split(/\s+/).filter(Boolean).length;
  // A helper paragraph: running text of 10+ words in a hint, description or
  // muted style, that is not itself a container of other paragraphs, and not
  // inside the user's own content (chat messages, widget bodies, wiki pages).
  const helperSel = 'p, small, [class*="hint"], [class*="desc"], [class*="sub"], [class*="muted"], [class*="help"], [class*="lede"], [class*="intro"], [class*="note"]';
  const contentSel = '.wr-stream, .wg-card, .wiki-page, [data-content="user"]';
  const helpers = [...main.querySelectorAll(helperSel)]
    .filter((el) => vis(el) && !el.querySelector('p') && !el.closest(contentSel))
    .filter((el) => words(el.innerText) >= 10);
  const helperWords = helpers.reduce((a, el) => a + words(el.innerText), 0);
  const longParas = helpers.filter((el) => words(el.innerText) > 20).length;
  const buttons = [...main.querySelectorAll('button, [role=button], a[class*="btn"]')].filter(vis);
  const primaries = buttons.filter((b) => /(^|\s)(ds-btn--primary|primary)(\s|$)/.test(b.className || '')).length;
  const titles = [...document.querySelectorAll('h1')].filter(vis).length;
  const docW = document.documentElement.scrollWidth;
  const overflowing = [...document.querySelectorAll('body *')]
    .filter((el) => {
      if (!vis(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.right <= vw + 1) return false;
      // inside its own horizontal scroll area is allowed (tables, code, diagrams)
      let p = el.parentElement;
      while (p && p !== document.body) {
        const ox = getComputedStyle(p).overflowX;
        if ((ox === 'auto' || ox === 'scroll' || ox === 'hidden') && p.getBoundingClientRect().right <= vw + 1) return false;
        p = p.parentElement;
      }
      return true;
    })
    .slice(0, 5)
    .map((el) => `${el.tagName.toLowerCase()}.${typeof el.className === 'string' ? el.className.split(' ')[0] : ''}`);
  return {
    vw,
    vh,
    horizontalScroll: docW > vw + 1,
    overflowing,
    helperWords,
    longParas,
    helperSamples: helpers.slice(0, 4).map((el) => el.innerText.trim().slice(0, 90)),
    buttons: buttons.length,
    primaries,
    titles,
    screens: Number((document.documentElement.scrollHeight / vh).toFixed(1)),
  };
}

/** Pure: decide pass/fail for one measurement against the spec's budgets (FR-001, FR-009, FR-010). */
export function judge(m, budget = { helperWords: 120, longParas: 0, titles: 1 }) {
  const failures = [];
  if (m.horizontalScroll || m.overflowing.length > 0) failures.push('overflow');
  if (m.helperWords > budget.helperWords) failures.push(`helper ${m.helperWords} > ${budget.helperWords}`);
  if (m.longParas > budget.longParas) failures.push(`${m.longParas} paragraph(s) over 20 words`);
  if (m.titles > budget.titles) failures.push(`${m.titles} titles`);
  return { pass: failures.length === 0, failures };
}
