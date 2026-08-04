/**
 * The shell every Landfall email is built in.
 *
 * It is the landing page compressed to 600px: the light `horizon` nav bar with
 * the pixel mark, a sea-dark hero that carries the message's one idea, a paper
 * card holding the action, the "two landfalls" story strip, and the deep-sea
 * footer. A person who has seen landfalls.ai should recognise the message
 * before reading a word of it — which is also the cheapest anti-phishing
 * signal a transactional email has.
 *
 * Structure is tables, not divs, and every rule is inlined: Outlook renders
 * mail through Word, and Gmail's classic clients drop stylesheets. The one
 * `<style>` block is strictly progressive — webfonts for Apple Mail and
 * stacking for narrow screens — and the layout is correct without it.
 */

import { columns, escapeHtml, hardShadow, spacer } from './components';
import { renderSprite, type Sprite } from './pixel-art';
import { BEACON, MARK_ON_DEEP_SEA, MARK_ON_LIGHT } from './sprites';
import {
  CANVAS_WIDTH,
  DEEP_SEA,
  FONT_DISPLAY,
  FONT_MONO,
  HORIZON,
  INK,
  OPEN_WATER,
  PAPER,
  PAPER_MUTED,
  SHORE,
  SKY,
} from './tokens';

export interface EmailShell {
  /** Subject line — also the document title. */
  subject: string;
  /**
   * The grey preview line clients show next to the subject. Always set it
   * explicitly: left empty, clients scrape the first visible text, which here
   * would be the hero eyebrow.
   */
  preheader: string;
  /** Small mono label in the top-right of the nav bar (e.g. "Invitation"). */
  navLabel: string;
  /** Hero eyebrow, headline, and lead — the message's one idea. */
  hero: {
    eyebrow: string;
    heading: string;
    lead: string;
    /** Sprite shown beside the hero copy. Defaults to Beacon. */
    sprite?: Sprite;
    /** Background of the hero band. Defaults to the sea-dark `open-water`. */
    background?: string;
    /** Optional extra block under the lead (a transcript, a detail list). */
    extra?: string;
  };
  /** The paper card: the actual message and its call to action. */
  body: string;
  /** Footer line explaining why this message was received. */
  footerNote: string;
}

/** The brand lockup: pixel mark + wordmark, as it appears in the site nav. */
function brandLockup(sprite: Sprite, color: string, background: string): string {
  return (
    `<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="border-collapse:collapse">` +
    `<tbody><tr>` +
    `<td valign="middle" style="padding-right:8px;font-size:0;line-height:0">${renderSprite(sprite, { scale: 2, background })}</td>` +
    `<td valign="middle" style="font-family:${FONT_DISPLAY};font-size:16px;line-height:1;letter-spacing:0.02em;` +
    `text-transform:uppercase;color:${color}">Landfall</td>` +
    `</tr></tbody></table>`
  );
}

/**
 * "Two landfalls, one voyage" — the name story from the landing page, in two
 * cards. It appears in every email on purpose: these are often the first
 * Landfall surface a new person sees (an invitation arrives before an
 * account does), and the name is the fastest way to explain what the product
 * is for.
 */
function storyStrip(): string {
  const cardHtml = (background: string, label: string, title: string, body: string): string =>
    `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;width:100%">` +
    `<tbody><tr><td bgcolor="${background}" style="background-color:${background};border:2px solid ${INK};padding:16px">` +
    `<p style="margin:0 0 8px;font-family:${FONT_DISPLAY};font-size:11px;line-height:1.4;letter-spacing:0.04em;text-transform:uppercase;color:${PAPER_MUTED}">${escapeHtml(label)}</p>` +
    `<p style="margin:0 0 6px;font-family:${FONT_DISPLAY};font-size:14px;line-height:1.3;text-transform:uppercase;color:${PAPER}">${escapeHtml(title)}</p>` +
    `<p style="margin:0;font-family:${FONT_MONO};font-size:12px;line-height:1.5;color:${PAPER_MUTED}">${escapeHtml(body)}</p>` +
    `</td></tr></tbody></table>`;

  return (
    `<tr><td bgcolor="${SKY}" class="lf-pad" style="background-color:${SKY};border-top:2px solid ${INK};padding:24px">` +
    `<p style="margin:0 0 6px;font-family:${FONT_DISPLAY};font-size:12px;line-height:1.4;letter-spacing:0.04em;text-transform:uppercase;color:${INK}">&#9656;&nbsp;The name</p>` +
    `<p style="margin:0 0 16px;font-family:${FONT_MONO};font-size:12px;line-height:1.55;color:rgba(4,18,46,0.78)">` +
    `Landfall is the moment a storm hits the coast &mdash; and the moment a sailor first sights land after a long crossing. ` +
    `Impact and arrival. The product lives between those two beats.</p>` +
    columns([
      cardHtml(
        DEEP_SEA,
        "The storm's landfall",
        'Incident triggered',
        'The alert fires, severity is set, the clock starts.',
      ),
      cardHtml(
        SHORE,
        "The sailor's landfall",
        'Incident resolved',
        'The fix lands, the sea calms, the report closes the loop.',
      ),
    ]) +
    `</td></tr>`
  );
}

/** Renders a complete HTML email document. */
export function renderEmail(shell: EmailShell): string {
  const heroSprite = shell.hero.sprite ?? BEACON;
  const heroBackground = shell.hero.background ?? OPEN_WATER;

  const heroCopy =
    `<p style="margin:0 0 10px;font-family:${FONT_DISPLAY};font-size:12px;letter-spacing:0.04em;text-transform:uppercase;color:#3ddbd9">&#9656;&nbsp;${escapeHtml(shell.hero.eyebrow)}</p>` +
    `<h1 style="margin:0 0 14px;font-family:${FONT_DISPLAY};font-size:26px;line-height:1.18;font-weight:400;color:${PAPER}">${escapeHtml(shell.hero.heading)}</h1>` +
    `<p style="margin:0;font-family:${FONT_MONO};font-size:13px;line-height:1.6;color:${PAPER_MUTED}">${escapeHtml(shell.hero.lead)}</p>` +
    (shell.hero.extra ? `${spacer(18)}${shell.hero.extra}` : '');

  const message =
    `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="${CANVAS_WIDTH}" ` +
    // The canvas restores a sane text baseline: the hard-shadow wrapper zeroes
    // font-size and line-height so its ink cell cannot grow a text line, and
    // without this reset every descendant would inherit that and collapse
    // stacked lines on top of each other.
    `class="lf-canvas" style="border-collapse:collapse;width:${CANVAS_WIDTH}px;max-width:${CANVAS_WIDTH}px;` +
    `border:2px solid ${INK};background-color:${PAPER};font-size:15px;line-height:1.6;color:${INK}">` +
    `<tbody>` +
    // ---- Nav bar
    `<tr><td bgcolor="${HORIZON}" class="lf-pad" style="background-color:${HORIZON};border-bottom:2px solid ${INK};padding:16px 24px">` +
    columns([
      brandLockup(MARK_ON_LIGHT, INK, HORIZON),
      `<p style="margin:0;font-family:${FONT_MONO};font-size:11px;letter-spacing:0.08em;text-transform:uppercase;text-align:right;color:rgba(4,18,46,0.72)">${escapeHtml(shell.navLabel)}</p>`,
    ]) +
    `</td></tr>` +
    // ---- Hero. Deliberately a FLAT band, where the landing page runs a
    // deep-sea → open-water gradient: the sprite's transparent pixels have to
    // be painted with the surface colour (an unpainted cell goes white in some
    // clients), and a flat fill behind a gradient reads as a box around the
    // mascot. Outlook drops gradients anyway, so flat is what most readers see.
    `<tr><td bgcolor="${heroBackground}" class="lf-pad" style="background-color:${heroBackground};padding:30px 24px">` +
    columns(
      [
        heroCopy,
        `<div class="lf-hero-art" style="text-align:right">${renderSprite(heroSprite, { scale: 6, background: heroBackground })}</div>`,
      ],
      { gutter: 18 },
    ) +
    `</td></tr>` +
    // ---- Message body
    `<tr><td bgcolor="${PAPER}" class="lf-pad" style="background-color:${PAPER};border-top:2px solid ${INK};padding:28px 24px">${shell.body}</td></tr>` +
    storyStrip() +
    // ---- Footer
    `<tr><td bgcolor="${DEEP_SEA}" class="lf-pad" style="background-color:${DEEP_SEA};border-top:2px solid ${INK};padding:22px 24px">` +
    brandLockup(MARK_ON_DEEP_SEA, PAPER, DEEP_SEA) +
    `<p style="margin:12px 0 0;font-family:${FONT_MONO};font-size:11px;line-height:1.6;color:rgba(238,244,255,0.7)">` +
    `Real-time incident management as a co-op voyage.</p>` +
    `<p style="margin:8px 0 0;font-family:${FONT_MONO};font-size:11px;line-height:1.6;color:rgba(238,244,255,0.55)">${escapeHtml(shell.footerNote)}</p>` +
    `</td></tr>` +
    `</tbody></table>`;

  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="x-apple-disable-message-reformatting" />
<meta name="color-scheme" content="light" />
<meta name="supported-color-schemes" content="light" />
<title>${escapeHtml(shell.subject)}</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
  /* Progressive only. Gmail and Outlook drop most of this; the inlined
     styles above already carry the design. */
  @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;600&family=Silkscreen&display=swap');
  body { margin: 0 !important; padding: 0 !important; width: 100% !important; }
  a { color: ${'#0f62fe'}; }
  @media only screen and (max-width: 620px) {
    .lf-canvas { width: 100% !important; max-width: 100% !important; }
    .lf-stack { display: block !important; width: 100% !important; }
    /* Stacked columns need the gutter back as vertical space, or the two
       story cards end up welded together along one shared border. */
    .lf-gutter { display: block !important; width: 100% !important; height: 16px !important; }
    .lf-pad { padding-left: 18px !important; padding-right: 18px !important; }
    .lf-hero-art { text-align: center !important; }
    .lf-hero-art table { margin: 0 auto !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:${HORIZON};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
<div style="display:none;font-size:1px;color:${HORIZON};line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden">${escapeHtml(shell.preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;width:100%;background-color:${HORIZON}">
<tbody><tr><td align="center" style="padding:28px 12px 36px">
${hardShadow(message, { center: true })}
</td></tr></tbody></table>
</body>
</html>`;
}
