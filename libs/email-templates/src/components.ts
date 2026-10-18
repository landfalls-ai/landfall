/**
 * The brand's UI primitives, restated as email-safe HTML fragments.
 *
 * Each one mirrors a class from `apps/marketing/src/ds/ds.css`, which went
 * flat in PR #2391: a 1px hairline border or none, 12px corners, no shadows.
 * Every style is inlined at the element, because Gmail's classic clients and
 * Outlook's Word renderer between them drop stylesheets, custom properties,
 * and most selectors. A rounded cell needs `border-collapse:separate` on its
 * table, which is why those tables say so. The `<style>` block in `layout.ts`
 * carries only progressive enhancement (webfonts, mobile stacking); nothing
 * here depends on it.
 */

import { escapeAttribute } from './pixel-art';
import {
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  BAND_RULE,
  HAIRLINE,
  INK,
  INK_MUTED,
  PAPER,
  PAPER_MUTED,
  RADIUS,
  RADIUS_SM,
  SIGNAL,
} from './tokens';

/** Escapes text for HTML output. Every interpolated value goes through this. */
export function escapeHtml(value: string): string {
  return escapeAttribute(value).replace(/'/g, '&#39;');
}

/**
 * Flattens a tenant-supplied string to one bounded line, for the places that
 * are NOT HTML — chiefly the subject, which is a mail header.
 *
 * `escapeHtml` protects the body; a header has a different injection model
 * entirely, where a CR or LF ends the field and starts another one. Nodemailer
 * does strip those when it encodes a header, so this is defence in depth
 * rather than a live hole — but "we are safe because the transport library
 * happens to sanitise for us" is a property nobody here controls, and it would
 * fail silently the day the transport changes. Control characters go first,
 * then whitespace collapses, then the value is clamped so an organization with
 * a 4KB name cannot produce a 4KB subject line.
 */
export function singleLine(value: string, maxLength = 64): string {
  // eslint-disable-next-line no-control-regex
  const flattened = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flattened.length <= maxLength
    ? flattened
    : `${flattened.slice(0, maxLength - 1).trimEnd()}…`;
}

/** An empty presentational table — the email layout unit. */
function table(attrs: string, inner: string): string {
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" ${attrs}><tbody>${inner}</tbody></table>`;
}

/**
 * The primary call to action (`.lf-btn--primary`): a flat, rounded fill with a
 * border in its own colour. Rendered as a table cell rather than a padded
 * `<a>`, because Outlook's Word renderer ignores padding on inline elements
 * and would collapse the button to bare underlined text. Outlook also drops
 * the radius, and the square button it draws is still a button.
 */
export function button(
  label: string,
  href: string,
  {
    center = false,
    background = SIGNAL,
    color = PAPER,
  }: { center?: boolean; background?: string; color?: string } = {},
): string {
  // A table with no align attribute is already left-aligned and block-level;
  // `align="left"` would *float* it and let the next block wrap alongside the
  // button, which is how a CTA ends up sharing a line with the expiry note.
  // Only centring needs the attribute.
  return table(
    `${center ? 'align="center" ' : ''}style="border-collapse:separate;mso-table-lspace:0;mso-table-rspace:0"`,
    `<tr><td bgcolor="${background}" style="background-color:${background};border:1px solid ${background};border-radius:${RADIUS}px;padding:14px 24px;font-family:${FONT_DISPLAY};font-size:14px;line-height:1;font-weight:600;text-align:center">` +
      `<a href="${escapeAttribute(href)}" style="color:${color};text-decoration:none;display:block;font-family:${FONT_DISPLAY};font-size:14px;line-height:1;font-weight:600">${escapeHtml(label)}</a>` +
      `</td></tr>`,
  );
}

/** Section label: small, uppercase and spaced, like the app's `ds-label` ("THE NAME"). */
export function eyebrow(text: string, { color = SIGNAL }: { color?: string } = {}): string {
  return (
    `<p style="margin:0 0 10px;font-family:${FONT_DISPLAY};font-size:12px;font-weight:600;letter-spacing:0.06em;` +
    `text-transform:uppercase;color:${color}">${escapeHtml(text)}</p>`
  );
}

/** Headline (`.lf-h1` / `.lf-h2`), sized for a 600px canvas. */
export function heading(
  text: string,
  { level = 2, color = INK }: { level?: 1 | 2 | 3; color?: string } = {},
): string {
  const size = level === 1 ? 28 : level === 2 ? 22 : 16;
  return (
    `<h${level} style="margin:0 0 14px;font-family:${FONT_DISPLAY};font-size:${size}px;line-height:1.2;` +
    `font-weight:600;letter-spacing:-0.01em;color:${color}">${escapeHtml(text)}</h${level}>`
  );
}

/**
 * Body copy (`.lf-lead` / `.lf-card-body`). Accepts pre-escaped inline HTML.
 *
 * `whiteSpace` defaults to `'normal'` (today's behavior, unchanged for every
 * existing call site). Pass `'pre-wrap'` for content whose own newlines must
 * render as visual line breaks (e.g. a plain-text page body that is already
 * escaped and must not be touched with a second string transform like a
 * `\n` → `<br>` replacement — `incident-page.ts`'s use case).
 */
export function paragraph(
  html: string,
  {
    color = INK_MUTED,
    size = 15,
    margin = '0 0 18px',
    whiteSpace = 'normal',
  }: { color?: string; size?: number; margin?: string; whiteSpace?: 'normal' | 'pre-wrap' } = {},
): string {
  return `<p style="margin:${margin};font-family:${FONT_BODY};font-size:${size}px;line-height:1.6;color:${color};white-space:${whiteSpace}">${html}</p>`;
}

/** Monospace detail line (`.lf-data` — expiry, ids, timestamps). */
export function dataLine(text: string, { color = INK_MUTED }: { color?: string } = {}): string {
  return (
    `<p style="margin:0 0 6px;font-family:${FONT_MONO};font-size:12px;line-height:1.5;` +
    `color:${color}">${escapeHtml(text)}</p>`
  );
}

/** A card (`.lf-card`): a hairline border, 12px corners, no shadow. */
export function card(
  inner: string,
  {
    background = PAPER,
    border = HAIRLINE,
    width,
  }: { background?: string; border?: string; width?: number } = {},
): string {
  return table(
    `width="${width ?? ''}" style="border-collapse:separate${width ? `;width:${width}px` : ''}"`,
    `<tr><td bgcolor="${background}" style="background-color:${background};border:1px solid ${border};border-radius:${RADIUS}px;padding:22px">${inner}</td></tr>`,
  );
}

/**
 * The literal link, spelled out under the button. Every transactional email
 * here carries a single-use credential in its URL, and a reader whose client
 * mangles or strips the button still has to be able to finish the job — so
 * the URL is always present as selectable text, never only as a link target.
 */
export function linkFallback(href: string, label = 'Button not working? Paste this link:'): string {
  return (
    `<p style="margin:22px 0 0;font-family:${FONT_BODY};font-size:12px;line-height:1.5;color:${INK_MUTED}">${escapeHtml(label)}</p>` +
    `<p style="margin:6px 0 0;font-family:${FONT_MONO};font-size:12px;line-height:1.5;word-break:break-all;color:${SIGNAL}">` +
    `<a href="${escapeAttribute(href)}" style="color:${SIGNAL};text-decoration:underline;word-break:break-all">${escapeHtml(href)}</a></p>`
  );
}

/**
 * The agent-transcript block from the "Meet Beacon" section
 * (`.lf-transcript`): a dark, mono-typed quote. Used to show, rather than
 * describe, what the room sounds like.
 */
export function transcript(speaker: string, line: string): string {
  return table(
    `width="100%" style="border-collapse:separate;width:100%"`,
    `<tr><td style="border:1px solid ${BAND_RULE};border-radius:${RADIUS_SM}px;padding:13px 16px">` +
      `<p style="margin:0 0 6px;font-family:${FONT_MONO};font-size:11px;letter-spacing:0.04em;text-transform:uppercase;color:${PAPER_MUTED};opacity:0.72">${escapeHtml(speaker)}</p>` +
      `<p style="margin:0;font-family:${FONT_MONO};font-size:13px;line-height:1.55;color:${PAPER}">${escapeHtml(line)}</p>` +
      `</td></tr>`,
  );
}

/** A row of table cells with a gutter between them, stacking on narrow screens. */
export function columns(cells: string[], { gutter = 16 }: { gutter?: number } = {}): string {
  const inner = cells
    .map((cellHtml, index) => {
      const spacer =
        index < cells.length - 1
          ? `<td class="lf-gutter" width="${gutter}" style="width:${gutter}px;font-size:0;line-height:0">&#8203;</td>`
          : '';
      return `<td class="lf-stack" valign="top" style="vertical-align:top">${cellHtml}</td>${spacer}`;
    })
    .join('');
  return table(`width="100%" style="border-collapse:collapse;width:100%"`, `<tr>${inner}</tr>`);
}

/** Vertical spacing that survives clients which collapse empty elements. */
export function spacer(height: number): string {
  return `<div style="height:${height}px;line-height:${height}px;font-size:0">&#8203;</div>`;
}
