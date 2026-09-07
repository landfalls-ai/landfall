// ProviderLogo — the mark in an integration card's / detail pane's logo slot.
//
// Was `provider.name.charAt(0)`: a letter monogram standing in for a logo, so
// the catalog read as "A / A / C / D / G / G / M / O / P / S / T" and two of
// those letters collided outright (AWS/Azure, GitHub/GCP).
//
// ── WHERE THE ARTWORK COMES FROM ──────────────────────────────────────────
//
// These are real third-party trademarks, so every mark is ADOPTED from the
// holder (or from a set the holder permits), never drawn, traced or
// approximated here. Two sources, in two shapes:
//
//   1. `simple-icons` (CC0-1.0) — monochrome single-path data. Colored by the
//      luminance rule below so it survives both themes.
//   2. A file vendored into `../../assets/brands/`, straight from the
//      company's own published asset. Rendered as-is, in the brand's real
//      colors — the luminance rule does not apply, there is no single path to
//      recolor. See that directory's README for each file's source URL and
//      the exact terms it is used under.
//
// ── THE AWS / AZURE / TEAMS / SLACK MARKS ─────────────────────────────────
//
// These four had no mark for two rounds. The blocking language found then was
// real, but re-reading it showed it is aimed at a DIFFERENT use: AWS scopes
// "Powered by AWS" to identifying your own content as running on AWS, Slack
// says don't use a Slack asset "as a substitute for your own" logo, Microsoft
// says don't use its icons "to represent your product or service". All three
// govern using someone else's mark to stand for YOU.
//
// This slot is the opposite direction. The mark identifies the third-party
// service the row is about — "this row is AWS, and you have connected it" —
// and never Landfall. The product owner made that nominative-fair-use call
// explicitly; it is theirs to make, and it is recorded verbatim in
// `../../assets/brands/README.md`. Do not re-litigate it here, and do not
// extend it: it covers this catalog row and nothing else. Using any of these
// marks on a Landfall listing, landing page, or co-branded asset is the case
// the guidelines actually forbid, and is still off the table.
//
// Every file is the holder's OWN published asset, byte-identical to its
// source, renamed only. Nothing is redrawn, recolored, cropped or traced, and
// nothing comes from a third-party icon mirror. Sources per file in the README.
//
// The monogram stays a real fallback rather than an error path: `mock` (the
// template adapter, not a brand) and any provider added in future with no
// entry here land on it.
import React from 'react';
import {
  siDatadog,
  siGithub,
  siGooglecloud,
  siModelcontextprotocol,
  siOpsgenie,
  siPagerduty,
  siTelegram,
  type SimpleIcon,
} from 'simple-icons';
import awsIcon from '../../assets/brands/aws-icon.svg';
import azureIcon from '../../assets/brands/azure-icon.svg';
import coralogixIcon from '../../assets/brands/coralogix-icon.png';
import slackIcon from '../../assets/brands/slack-icon.svg';
import teamsIcon from '../../assets/brands/teams-icon.ico';

/**
 * Provider id (`IntegrationAdapter.id` — `libs/integrations/src/*-adapter.ts`,
 * e.g. `aws-adapter.ts:203`) → single-path brand mark from `simple-icons`.
 * Keyed off the id, not the display name, because that is what `Provider.id`
 * carries through the API.
 *
 * Intentionally absent: `aws`, `azure`, `teams` and `slack` — the four brands
 * `simple-icons` removed at the holders' request, so they come from
 * `BRAND_IMAGES` below instead — and `mock`, which is not a brand at all.
 */
const BRAND_ICONS: Readonly<Record<string, SimpleIcon>> = {
  datadog: siDatadog,
  gcp: siGooglecloud,
  github: siGithub,
  // pluggable-core US4: the generic MCP source (`mcp-server-adapter.ts`). Not a vendor
  // brand but the protocol's own mark, from `simple-icons` like the rest; its near-black
  // #000000 fails the luminance band below and renders as `currentColor`, which is how
  // the protocol's own monochrome mark is meant to be shown.
  'mcp-server': siModelcontextprotocol,
  opsgenie: siOpsgenie,
  pagerduty: siPagerduty,
  telegram: siTelegram,
};

/**
 * Provider id → a mark vendored from the holder's own published asset, used
 * verbatim in the brand's real colors. Provenance and terms per file:
 * `../../assets/brands/README.md`.
 */
const BRAND_IMAGES: Readonly<Record<string, { src: string; title: string }>> = {
  aws: { src: awsIcon, title: 'Amazon Web Services' },
  azure: { src: azureIcon, title: 'Microsoft Azure' },
  coralogix: { src: coralogixIcon, title: 'Coralogix' },
  slack: { src: slackIcon, title: 'Slack' },
  teams: { src: teamsIcon, title: 'Microsoft Teams' },
};

/**
 * Relative luminance (WCAG) of a `RRGGBB` hex.
 *
 * Used to decide whether a brand's own color is usable as a fill here. The
 * logo slot sits on `--acdim` over the card surface, which inverts between
 * light and dark themes, so a brand color at either extreme (GitHub's
 * near-black #181717, Opsgenie's #172B4D) would vanish into one of the two.
 * Those fall back to `currentColor`, which the slot already resolves to a
 * theme-correct `--ac` — and rendering those two marks monochrome is both
 * common and within their own guidelines. Mid-range brand colors (Datadog
 * purple, Telegram/Google blue, PagerDuty green) are kept, because the color
 * is a real part of how those marks are recognized.
 */
function luminance(hex: string): number {
  const n = parseInt(hex, 16);
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255)
  );
}

/** Widest band that stays legible on BOTH the light and the dark card. */
const MIN_L = 0.05;
const MAX_L = 0.75;

function fillFor(icon: SimpleIcon): string {
  const l = luminance(icon.hex);
  return l >= MIN_L && l <= MAX_L ? `#${icon.hex}` : 'currentColor';
}

export function ProviderLogo({
  id,
  name,
  large,
}: {
  /** `Provider.id` — the adapter id, e.g. `'pagerduty'`. */
  id: string;
  /** Display name; the monogram fallback and the a11y label both use it. */
  name: string;
  /** The 48px detail-pane variant (`.integ-logo--lg`). */
  large?: boolean;
}): React.ReactElement {
  const cls = large ? 'integ-logo integ-logo--lg' : 'integ-logo';

  const icon = BRAND_ICONS[id];
  if (icon) {
    return (
      <span className={cls}>
        <svg
          className="integ-logo-mark"
          role="img"
          aria-label={`${icon.title} logo`}
          viewBox="0 0 24 24"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path d={icon.path} fill={fillFor(icon)} />
        </svg>
      </span>
    );
  }

  // A vendored asset: same slot, same box, but the brand's own artwork and
  // colors — nothing to recolor and nothing we are permitted to recolor.
  const image = BRAND_IMAGES[id];
  if (image) {
    return (
      <span className={cls}>
        <img className="integ-logo-mark" src={image.src} alt={`${image.title} logo`} />
      </span>
    );
  }

  // No mark for this provider: the original letter monogram, unchanged.
  return <span className={cls}>{name.charAt(0)}</span>;
}
