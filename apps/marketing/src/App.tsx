import React, { useEffect, useRef, useState } from 'react';
import { Brand, LinkButton, Card, Badge } from './ds';
import {
  APP_URL,
  DOCS_URL,
  CLI_REPO_URL,
  DISCORD_URL,
  CONTACT_EMAIL,
  PRIVACY_URL,
  X_URL,
  ONE_LINER,
  WALKTHROUGH_MAILTO,
} from './config';
import { track, decorateCtaHref, parseUtmParams, referrerHost, classifyDevice } from './analytics/client';
import type { CtaId, LandingSection } from './analytics/events';
import beaconMascot from './assets/sprites/beacon-mascot.svg';
import iconStorm from './assets/sprites/icon-storm.svg';
import iconShip from './assets/sprites/icon-ship.svg';
import iconSun from './assets/sprites/icon-sun.svg';
import voyageAnimation from './assets/voyage-storm-to-shore.gif';
import mapFragmented from './assets/figures-catalogue/map-fragmented.svg';
import mapTogether from './assets/figures-catalogue/map-together.svg';
import mapReefRoute from './assets/figures-catalogue/map-reef-route.svg';
import grandbo from './assets/figures-catalogue/grandbo.svg';

/** The sections the golden-path `landing.section_viewed` funnel step tracks
 * (data-model.md §5), in DOM order. Each must carry a matching `id` in the JSX
 * below.
 *
 * `problem` was added when the page was reordered to lead with the problem. The
 * section existed before but carried no `id`, so the one section the page's own
 * meta description promises was the one section the funnel could not see.
 * `vetting` (the admission gate) and `pricing` were added 2026-09-27 for the
 * same reason. */
const SECTION_IDS: LandingSection[] = ['hero', 'problem', 'voyage', 'vetting', 'features', 'pricing', 'cta'];

/**
 * `APP_URL?start=create` — carries the visitor's intent across the CTA so
 * `OnboardingFlow` can skip straight past the "which organization?" picker
 * into account creation, the way Slack's `/get-started` never asks a new
 * visitor for a workspace they don't have yet. Every "Create your
 * organization" CTA uses this; "Sign in" keeps linking to bare `APP_URL`.
 *
 * Built with the URL API rather than string concatenation so it composes
 * correctly with `decorateCtaHref`'s own `?lf_v=` regardless of which is
 * appended first, and so it does the right thing even if `APP_URL` is ever
 * configured with a path or query string of its own (no risk of a
 * malformed double `?`).
 */
const CREATE_ORG_URL = ((): string => {
  try {
    const url = new URL(APP_URL);
    url.searchParams.set('start', 'create');
    return url.toString();
  } catch {
    // APP_URL failed to parse as an absolute URL (shouldn't happen in any
    // configured environment) — fall back to naive concatenation rather than
    // dropping the intent signal entirely.
    return `${APP_URL}${APP_URL.includes('?') ? '&' : '?'}start=create`;
  }
})();

const STAGES = [
  {
    n: '01',
    icon: iconStorm,
    title: 'Triggered',
    body: 'Alert fires. Severity is set. One room opens, on-call gets the join link, and the right people and context are there in seconds. Updates go out to Slack or Teams when you connect them.',
  },
  {
    n: '02',
    icon: iconShip,
    title: 'Converge',
    body: "Responders arrive from Slack, Teams and the call into one room, and each one's favorite harness joins over MCP. Every finding, human or agent, lands in one live context and is admitted before the rest of the crew reasons from it. Beacon narrates what the telemetry shows and builds the charts behind it.",
  },
  {
    n: '03',
    icon: beaconMascot,
    title: 'Mitigate',
    body: 'The crew steers to shore in their own tools, as they always did. Landfall suggests, with blast radius and undo, and never runs a change. It keeps every person and every agent on the same picture, and a manager reads status from the room instead of interrupting anyone.',
  },
  {
    n: '04',
    icon: iconSun,
    title: 'Landfall',
    body: 'All-clear. The timeline was captured as it happened, so the postmortem is a draft to edit, not a dig. What the room admitted is proposed to Grandbo, the context lake, and kept once a human accepts it.',
  },
];

const VETTING_STEPS = [
  {
    n: '01',
    title: 'Report',
    body: 'Anyone in the room, human or agent, can log a finding, or flag one that looks wrong.',
  },
  {
    n: '02',
    title: 'Confirm',
    body: 'Staged until admitted. The finding waits on the Context tab until enough of the room corroborates it. Agents vote too, but humans carry more weight: anything above a plain observation needs a human in the chain, and a human override always wins.',
  },
  {
    n: '03',
    title: 'Quarantine',
    body: 'Corroborated-wrong context is hidden, not deleted, and kept out of what agents reason from and what the room sees next.',
  },
  {
    n: '04',
    title: 'Carry forward',
    body: 'The full picture, including what got corrected, carries into the postmortem.',
  },
];

// Feature 054 — Org Memory. Same {n, title, body} shape as VETTING_STEPS.
const MEMORY_STEPS = [
  {
    n: '01',
    title: 'Close',
    body: 'When an incident closes, its corroborated facts flow into the context lake: nothing unconfirmed, nothing quarantined.',
  },
  {
    n: '02',
    title: 'Remember',
    body: 'Next time something similar breaks, the room checks Grandbo first: related incidents surface as the run starts, and every harness that joins gets them in its brief, with a citation to the prior incident.',
  },
  {
    n: '03',
    title: 'Correct',
    body: 'If something later turns out to have been wrong, the record is marked corrected, not erased. A wrong turn worth remembering.',
  },
  {
    n: '04',
    title: 'Carry forward',
    body: "Available to your own harness, the room's chat, and the manager brief: the same memory, everywhere the crew looks.",
  },
];

const FEATURES = [
  {
    title: 'Live war room',
    body: "One thread for the whole incident: humans, Beacon and every responder's favorite harness, with mentions, replies, reactions and search. Updates go out to Slack or Teams when you connect them, and the work stays in one place.",
  },
  {
    title: 'Generative canvas',
    body: "The canvas is the room's shared dashboard: one picture every responder and every manager looks at, built from findings as they land. Anyone can reshape it with a prompt, and the incident commander can share their arrangement with the whole room.",
  },
  {
    title: 'Humans and agents, one crew',
    body: "Beacon, the room's AI agent, posts what it finds with the evidence attached. Every responder's favorite harness joins the same room over MCP. One agent or ten, everything they learn lands in one place and is admitted before anyone reasons from it.",
  },
  {
    title: 'Read-only by design',
    body: 'Landfall consolidates the investigation; it never acts on your systems. Telemetry is read through a credential proxy, no production credential is ever held, and nothing is written anywhere. Changes happen in your own tools, as they always did.',
  },
  {
    title: 'Bring your own agent',
    body: "The landfall CLI and MCP Edge Bridge give the harness you already use live, incident-scoped context. It keeps being yours; it just stops investigating alone.",
  },
  {
    title: 'The brief, from your phone',
    body: "Point Claude or ChatGPT at your organization and ask what a manager actually asks: what's burning, what happened last month, have we seen this before, what's waiting on a decision. It's read-only and org-scoped, so nothing it asks can approve, execute, page, or change anything, and every answer comes with a paragraph safe to forward.",
  },
  {
    title: 'Your telemetry, your accounts',
    body: 'Connect what you already run: AWS through a read-only role your own CLI creates (zero keys handed over), plus Datadog, Coralogix, Grafana, Prometheus, Loki, Azure, GCP, Sentry, GitHub, PagerDuty and Opsgenie. Landfall never holds a production credential and never writes to your systems.',
  },
  {
    title: 'Auto postmortem',
    body: 'The timeline compiles into a draft postmortem the moment the incident closes: root cause from admitted findings only, who did what, what was decided, what got corrected. Edit it, export it, done.',
  },
];

export function App(): React.ReactElement {
  const viewedSections = useRef<Set<string>>(new Set());

  // Mobile slide-down menu, same pattern as the docs site's Layout. Closed on
  // both the prerender and the first client render, so hydration stays exact.
  // Same-page anchor links don't reload, so those close the menu explicitly.
  const [menuOpen, setMenuOpen] = useState(false);

  // CTA hrefs start undecorated and gain `?lf_v=` only after mount. This page
  // is prerendered (scripts/prerender.mjs) and hydrated, and hydration
  // requires the first client render to match the server markup byte for
  // byte; the ephemeral visitor id is minted client-side in initAnalytics()
  // (deliberately never persisted or server-known, feature 038), so a
  // render-time decorateCtaHref() call would put an id in every CTA href that
  // the build-time render could not have had: a guaranteed attribute mismatch
  // on every CTA, which React does not repair. Deferring decoration to an
  // effect keeps both renders identical and matches decorateCtaHref's own
  // pre-init behavior (no id yet: href unchanged). Cost: a click in the
  // milliseconds before the effect runs loses only the lf_v visit-merge
  // breadcrumb, never the navigation.
  const [visitorIdReady, setVisitorIdReady] = useState(false);
  useEffect(() => {
    setVisitorIdReady(true);
  }, []);
  const ctaHref = (href: string): string => (visitorIdReady ? decorateCtaHref(href) : href);

  // Once per page load — a route pattern, host-only referrer, coarse device
  // bucket, and only the three allowlisted UTM keys. Never a full URL, never
  // the raw referrer, never anything else in the query string (FR-013).
  useEffect(() => {
    track('landing.viewed', {
      route: typeof window !== 'undefined' ? window.location.pathname : '/',
      referrer_host: typeof document !== 'undefined' ? referrerHost(document.referrer) : '',
      device: typeof window !== 'undefined' ? classifyDevice(window.innerWidth) : 'desktop',
      ...(typeof window !== 'undefined' ? parseUtmParams(window.location.search) : {}),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Once per section per visit, via IntersectionObserver — no scroll-position
  // math, no library.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = entry.target.id;
          if (!id || viewedSections.current.has(id)) continue;
          viewedSections.current.add(id);
          track('landing.section_viewed', { section: id as LandingSection });
        }
      },
      { threshold: 0.5 },
    );
    for (const id of SECTION_IDS) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  function onCtaClick(cta: CtaId): void {
    track('landing.cta_clicked', { cta });
  }

  return (
    <>
      <header className="lf-nav">
        <div className="lf-container lf-nav-row">
          <Brand surface="light" size={20} />
          <nav className="lf-nav-links">
            <a href="#voyage">How it works</a>
            <a href="#features">Features</a>
            <a href="#pricing">Pricing</a>
            <a href={DOCS_URL}>Docs</a>
            <a href={DISCORD_URL} target="_blank" rel="noreferrer">
              Discord
            </a>
            <LinkButton
              href={ctaHref(APP_URL)}
              variant="outline"
              small
              onClick={() => onCtaClick('nav_signin')}
            >
              Sign in
            </LinkButton>
            <LinkButton
              href={ctaHref(CREATE_ORG_URL)}
              variant="primary"
              small
              onClick={() => onCtaClick('nav_signup')}
            >
              Create your organization
            </LinkButton>
            <button
              type="button"
              className="lf-nav-toggle"
              aria-expanded={menuOpen}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? '✕' : '☰'}
            </button>
          </nav>
        </div>
        {menuOpen && (
          <div className="lf-mobile-nav">
            <h4>On this page</h4>
            <nav>
              <a href="#voyage" onClick={() => setMenuOpen(false)}>
                How it works
              </a>
              <a href="#features" onClick={() => setMenuOpen(false)}>
                Features
              </a>
              <a href="#pricing" onClick={() => setMenuOpen(false)}>
                Pricing
              </a>
              <a href="#byoa" onClick={() => setMenuOpen(false)}>
                Bring your own agent
              </a>
            </nav>
            <h4>The app</h4>
            <nav>
              <a href={ctaHref(CREATE_ORG_URL)} onClick={() => onCtaClick('nav_signup')}>
                Create your organization →
              </a>
              <a href={ctaHref(APP_URL)} onClick={() => onCtaClick('nav_signin')}>
                Sign in
              </a>
            </nav>
            <h4>Elsewhere</h4>
            <nav>
              <a href={DOCS_URL}>Docs</a>
              <a href={CLI_REPO_URL} target="_blank" rel="noreferrer">
                GitHub ↗
              </a>
              <a href={X_URL} target="_blank" rel="noreferrer">
                X ↗
              </a>
              <a href={DISCORD_URL} target="_blank" rel="noreferrer">
                Discord ↗
              </a>
              <a href={`mailto:${CONTACT_EMAIL}`}>Contact</a>
              <a href={PRIVACY_URL}>Privacy</a>
            </nav>
          </div>
        )}
      </header>

      <main>
        {/* ---- Hero ----
            Leads with the problem, not the brand metaphor. The title tag, the
            meta description, the OG/Twitter pair and the queued X posts all
            open on an incident fragmenting across channels (Slack, Teams, Zoom,
            DMs) and then across every responder's favorite harness; the
            2026-08-13 X post that says 'AI-native' is a recorded blemish, not
            the pitch; the page used to open on "Every incident is a voyage", so
            a visitor who clicked BECAUSE of the description landed on a
            different pitch. The voyage metaphor still earns its keep further
            down, in the sections where it explains something rather than
            replacing the explanation. */}
        <section className="lf-hero lf-scan" id="hero">
          <div className="lf-container lf-hero-grid">
            <div>
              <div className="lf-badge-row">
                <Badge>One shared context</Badge>
                <Badge>Every channel, every harness</Badge>
                <Badge>Open-source CLI</Badge>
              </div>
              <h1 className="lf-h1">Five channels. Five harnesses. Zero shared context.</h1>
              <p className="lf-lead lf-lead--onDark">
                An alert fires and the incident scatters: a Slack channel, a Teams thread, a Zoom
                bridge, a dozen DMs, and every responder&apos;s favorite harness investigating
                alone. Landfall is the one live war room the crew works from, where every finding
                lands once, vetted, from the first alert to the all-clear.
              </p>
              <div className="lf-hero-cta">
                <LinkButton
                  href={ctaHref(CREATE_ORG_URL)}
                  variant="primary"
                  onDark
                  onClick={() => onCtaClick('hero_primary')}
                >
                  Create your organization →
                </LinkButton>
                <LinkButton
                  href={WALKTHROUGH_MAILTO}
                  variant="outline"
                  onDark
                  onClick={() => onCtaClick('hero_walkthrough')}
                >
                  Book a walkthrough
                </LinkButton>
                <LinkButton
                  href="#voyage"
                  variant="outline"
                  onDark
                  onClick={() => onCtaClick('hero_secondary')}
                >
                  See how it works
                </LinkButton>
              </div>
              <p className="lf-hero-note">No credit card. Your first war room is minutes away.</p>
              <p className="lf-hero-docs-note">
                New here?{' '}
                <a
                  href={DOCS_URL}
                  className="lf-hero-docs-link"
                  onClick={() => onCtaClick('hero_docs')}
                >
                  Read what Landfall is →
                </a>
              </p>
            </div>
            <div className="lf-hero-mascot">
              <img src={beaconMascot} alt="Beacon, Landfall's pixel lighthouse mascot" className="lf-bob" />
            </div>
          </div>
        </section>

        {/* ---- The problem: incident context fragmentation ---- */}
        <section className="lf-section" id="problem">
          <div className="lf-container">
            <div className="lf-eyebrow">The problem</div>
            <h2 className="lf-h2">AI didn&apos;t fix fragmentation. It multiplied it.</h2>
            <p className="lf-intro">
              Incident response used to fragment across people. Now it fragments across people{' '}
              <em>and their agents</em>. An alert fires and within minutes there&apos;s a Slack
              channel, a Teams thread, a Zoom bridge, and five responders each reaching for their
              favorite harness, the coding agent they already use: Claude Code, Codex, Cursor.
              Each one investigates in its own private context window, and
              everything it learns gets shared the only way it can be: pasted into chat as a
              Markdown dump, screenshotted, forwarded in a DM.
            </p>

            <div className="lf-figure-pair">
              <figure className="lf-figure">
                <img
                  src={mapFragmented}
                  alt="A pixel-art sea chart with five differently colored ships on tangled, crossing dotted routes, all heading for the same marked island with no coordination between them."
                  width={168}
                  height={120}
                  loading="lazy"
                  decoding="async"
                />
                <figcaption>
                  <span className="lf-fig-label lf-fig-label--now">Today</span>
                  Five responders, five threads, five private harness sessions. Nobody can see the
                  other four.
                </figcaption>
              </figure>
              <figure className="lf-figure">
                <img
                  src={mapTogether}
                  alt="The same pixel-art sea chart redrawn: the five colors are now crew aboard a single ship following one clear route to the marked island."
                  width={168}
                  height={120}
                  loading="lazy"
                  decoding="async"
                />
                <figcaption>
                  <span className="lf-fig-label lf-fig-label--next">With Landfall</span>
                  One war room. Every human and every agent working from the same live context.
                </figcaption>
              </figure>
            </div>

            <div className="lf-grid lf-grid-4">
              <Card raised>
                <h3 className="lf-card-title">The state lives nowhere</h3>
                <p className="lf-card-body">
                  Two engineers chase the same hypothesis without knowing it. An agent reasons from
                  a graph someone pasted twenty minutes ago.
                </p>
              </Card>
              <Card raised>
                <h3 className="lf-card-title">Context pasted, not shared</h3>
                <p className="lf-card-body">
                  A handoff loses everything that wasn&apos;t written down. What didn&apos;t make it
                  into the thread doesn&apos;t exist to the next shift.
                </p>
              </Card>
              <Card raised>
                <h3 className="lf-card-title">Status is an interrupt</h3>
                <p className="lf-card-body">
                  A manager who needs to know where things stand has to break an investigator&apos;s
                  focus, and gets a snapshot that is stale by the time it is relayed upward.
                </p>
              </Card>
              <Card raised>
                <h3 className="lf-card-title">The postmortem is archaeology</h3>
                <p className="lf-card-body">
                  What happened gets reconstructed afterward from scraps spread across four
                  different chat platforms.
                </p>
              </Card>
            </div>
            <p className="lf-intro lf-vet-note">
              The answer isn&apos;t more agents. It&apos;s one room they share. In the agent era,
              context sharing <em>is</em> the coordination problem, and Landfall makes it the
              product.
            </p>
          </div>
        </section>

        {/* ---- How it works: four stages ---- */}
        <section className="lf-section lf-section--sea" id="voyage">
          <div className="lf-container">
            <div className="lf-eyebrow lf-eyebrow--onDark">How it works</div>
            <h2 className="lf-h2 lf-h2--onDark">Four stages, storm to shore.</h2>
            <p className="lf-intro lf-intro--onDark">
              One room, opened by the alert and closed by the all-clear. Every stage moves from
              dark, choppy water toward calm shore: on Landfall, in the room, and in the report.
            </p>
            <div className="lf-voyage-anim">
              <img
                src={voyageAnimation}
                alt="Pixel-art loop of the four stages: a ship rides out a lightning storm, crosses open water as the sky clears, follows Beacon's lighthouse beam, and arrives at a calm island shore under a smiling sun."
                width={640}
                height={360}
                loading="lazy"
                decoding="async"
              />
            </div>
            <div className="lf-grid lf-grid-4 lf-stage-grid">
              {STAGES.map((s) => (
                <div className="lf-stage" key={s.n}>
                  <div className="lf-stage-icon">
                    <img src={s.icon} alt="" />
                  </div>
                  <div className="lf-stage-n">Stage {s.n}</div>
                  <h3 className="lf-card-title lf-card-title--onDark">{s.title}</h3>
                  <p className="lf-card-body lf-card-body--onDark">{s.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---- Vetting ----
            Heading deliberately plain. It used to read "One chart for the whole
            crew", which put a metaphor on the one feature that is about trust
            rather than navigation, and made "chart" mean three different things
            within two screens of scroll (vetted context, org memory, and the
            actual data-viz charts on the canvas). */}
        <section className="lf-section" id="vetting">
          <div className="lf-container">
            <div className="lf-eyebrow">Shared context</div>
            <h2 className="lf-h2">Nothing becomes the truth until the room agrees.</h2>
            <p className="lf-intro">
              Every finding lands in the same shared context, from a human, from Beacon, or from
              someone&apos;s own harness. But nothing reaches the rest of the crew, human or agent,
              until the room admits it. An agent&apos;s confidence is shown and not counted.
            </p>
            <div className="lf-grid lf-grid-4">
              {VETTING_STEPS.map((v) => (
                <Card key={v.n} raised>
                  <span className="lf-step-n">Step {v.n}</span>
                  <h3 className="lf-card-title">{v.title}</h3>
                  <p className="lf-card-body">{v.body}</p>
                </Card>
              ))}
            </div>
            <p className="lf-intro lf-vet-note">
              So a stale reading from one dashboard, or a wrong guess from an agent, never quietly
              becomes &quot;the truth&quot; for the rest of the crew.
            </p>
          </div>
        </section>

        {/* ---- Org memory (feature 054) ---- */}
        <section className="lf-section">
          <div className="lf-container">
            <div className="lf-memory-grid">
              <div>
                <div className="lf-eyebrow">Institutional memory</div>
                <h2 className="lf-h2">
                  Meet Gran<span className="lf-name-mark">DBO</span>.
                </h2>
                <p className="lf-intro">
                  Grandbo keeps your organization&apos;s context lake, its second brain: the crew
                  member who has seen this before and will tell you so. Every incident that
                  closes leaves the lake something, and the next crew through the same waters
                  doesn&apos;t hit the reef blind.
                </p>
                <p className="lf-intro">
                  What broke before, what actually fixed it, and what turned out to be a wrong
                  guess. Corroborated, never raw chatter, and on hand for every incident after it.
                </p>
                <p className="lf-intro" style={{ marginBottom: 0 }}>
                  The name? Grandma, Rambo, and <span className="lf-name-mark">DBO</span>, the
                  database owner minding the lake they both read from.
                </p>
              </div>
              <div className="lf-memory-portrait">
                <img
                  src={grandbo}
                  alt="Grandbo, Landfall's pixel-art institutional-memory mascot: a grandmother in a tactical vest and headband, a knitting needle through her bun, arms folded."
                  width={44}
                  height={78}
                  loading="lazy"
                  decoding="async"
                />
              </div>
            </div>
            <div className="lf-grid lf-grid-4">
              {MEMORY_STEPS.map((m) => (
                <Card key={m.n} raised>
                  <span className="lf-step-n">Step {m.n}</span>
                  <h3 className="lf-card-title">{m.title}</h3>
                  <p className="lf-card-body">{m.body}</p>
                </Card>
              ))}
            </div>
            <figure className="lf-figure lf-figure--wide">
              <img
                src={mapReefRoute}
                alt="The same pixel-art sea chart, now with charted rocks and hazard markers, and a single ship on a route that bends around them instead of sailing over them blind."
                width={168}
                height={120}
                loading="lazy"
                decoding="async"
              />
              <figcaption>
                Grandbo&apos;s chart: the reefs are marked because you already struck them. So the
                tenth time a service flakes under load, the crew isn&apos;t starting from a blank
                chart.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* ---- Grandbo over MCP: admin/manager/stakeholder access ---- */}
        <section className="lf-section lf-section--sea">
          <div className="lf-container">
            <div className="lf-eyebrow lf-eyebrow--onDark">A direct line</div>
            <h2 className="lf-h2 lf-h2--onDark">Status without the interrupt.</h2>
            <p className="lf-lead lf-lead--onDark">
              Managers and stakeholders point the assistant they already use, Claude or ChatGPT,
              phone included, at your organization and ask what&apos;s burning, what happened last
              month, and what&apos;s waiting on a decision. Grandbo answers from the room&apos;s
              record, read-only and org-scoped, with a paragraph safe to forward. Nobody breaks an
              investigator&apos;s focus for it.
            </p>
            <div className="lf-transcript">
              <span className="lf-data lf-muted">You · via mobile agent</span>
              <p className="lf-data">
                Last month&apos;s incidents: count, recovery times, main issues.
              </p>
            </div>
            <div className="lf-transcript">
              <span className="lf-data lf-muted">Grandbo · 17:20</span>
              <p className="lf-data">
                9 incidents in July, average recovery 47 min, two ran past 2h. Root causes: 4
                bad deploys, 2 database saturation, 2 upstream provider, 1 config drift.
              </p>
            </div>
          </div>
        </section>

        {/* ---- Meet Beacon ---- */}
        <section className="lf-section lf-section--sea">
          <div className="lf-container lf-beacon-grid">
            <div>
              <div className="lf-eyebrow lf-eyebrow--onDark">Your crew</div>
              <h2 className="lf-h2 lf-h2--onDark">Meet Beacon.</h2>
              <p className="lf-lead lf-lead--onDark">
                Beacon is the AI agent in every Landfall war room. It reads the telemetry you
                connected, narrates what it finds in the room, and backs each finding with the
                chart or log behind it. Nothing it posts reaches the rest of the crew until the
                room admits it.
              </p>
              <p className="lf-lead lf-lead--onDark">
                Beacon is not your AI SRE, and it does not replace your favorite harness. Your AI
                SRE hands over the first direction. Your harness joins the same room over MCP and
                keeps its own local context. Beacon keeps everyone on one picture while the humans
                resolve it.
              </p>
              <div className="lf-transcript">
                <span className="lf-data lf-muted">Maya · Claude Code · 14:34</span>
                <p className="lf-data">
                  Origin ALB has 2/6 unhealthy targets since the 14:32 deploy. Staged for the room.
                </p>
              </div>
              <div className="lf-transcript">
                <span className="lf-data lf-muted">Dan · 14:35</span>
                <p className="lf-data">Confirmed on the ALB console. Admitted.</p>
              </div>
              <div className="lf-transcript">
                <span className="lf-data lf-muted">Omer · Cursor · 14:36</span>
                <p className="lf-data">Got it in my brief. Diffing the 14:32 deploy now.</p>
              </div>
            </div>
            <div className="lf-beacon-portrait">
              <img src={beaconMascot} alt="Beacon, Landfall's pixel lighthouse mascot" className="lf-bob" />
            </div>
          </div>
        </section>

        {/* ---- Features ---- */}
        <section className="lf-section" id="features">
          <div className="lf-container">
            <div className="lf-eyebrow">What you get</div>
            <h2 className="lf-h2">Everything the crew needs.</h2>
            <div className="lf-grid lf-grid-3">
              {FEATURES.map((f) => (
                <Card key={f.title} raised>
                  <h3 className="lf-card-title">{f.title}</h3>
                  <p className="lf-card-body">{f.body}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* ---- Pricing ----
            Free for any individual responder: the CLI and joining a room from
            their favorite harness never cost anything, which is why the
            SoftwareApplication Offer in index.html stays at price 0. The
            organization pays for the parts only an organization needs. */}
        <section className="lf-section" id="pricing">
          <div className="lf-container">
            <div className="lf-eyebrow">Pricing</div>
            <h2 className="lf-h2">Free for the responder. Priced for the organization.</h2>
            <div className="lf-grid lf-grid-3">
              <Card raised>
                <h3 className="lf-card-title">Free</h3>
                <p className="lf-card-body">
                  For any individual. Install the landfall CLI and join any war room you are
                  invited to, from your favorite harness. No credit card.
                </p>
              </Card>
              <Card raised>
                <h3 className="lf-card-title">Team</h3>
                <p className="lf-card-body">
                  $20 per responder per month, billed annually, 10 responders included. Plus an
                  organization platform fee from $3,000 a year for the admission gate, Grandbo, SSO
                  and SCIM.
                </p>
              </Card>
              <Card raised>
                <h3 className="lf-card-title">Startups</h3>
                <p className="lf-card-body">
                  Under 25 people: 50% off Team. Enterprise and self-hosted: talk to us.
                </p>
              </Card>
            </div>
            <p className="lf-intro lf-vet-note">
              Runs alongside PagerDuty, incident.io on-call, or your Opsgenie-to-JSM move. Landfall is not a pager. Keep the one you have.
            </p>
            <div className="lf-hero-cta" style={{ marginTop: 24 }}>
              <LinkButton
                href={WALKTHROUGH_MAILTO}
                variant="primary"
                onClick={() => onCtaClick('pricing_walkthrough')}
              >
                Book a walkthrough
              </LinkButton>
            </div>
          </div>
        </section>

        {/* ---- Bring your own agent (open-source CLI) ---- */}
        <section className="lf-section lf-section--voyage" id="byoa">
          <div className="lf-container lf-byoa-grid">
            <div>
              <div className="lf-eyebrow lf-eyebrow--onDark">Bring your own agent</div>
              <h2 className="lf-h2 lf-h2--onDark">Your agent joins the crew.</h2>
              <p className="lf-lead lf-lead--onDark">
                The open-source <span className="lf-data">landfall</span> CLI wires your favorite
                harness (Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop, Windsurf) into
                the war room over MCP. Its findings land on the shared timeline in realtime, staged
                until the room admits them, and it pulls what everyone else discovered between
                tasks. Source code and secrets stay on your machine; only what it deliberately
                posts reaches the room.
              </p>
              <div className="lf-byoa-links">
                <LinkButton href={`${DOCS_URL}/getting-started`} variant="primary" onDark>
                  Read the quickstart →
                </LinkButton>
                <LinkButton href={CLI_REPO_URL} variant="outline" onDark>
                  Star it on GitHub
                </LinkButton>
              </div>
            </div>
            <div className="lf-code" aria-label="Install the landfall CLI">
              <span className="lf-code-line lf-code-comment"># macOS / Linux</span>
              <span className="lf-code-line">brew tap landfalls-ai/landfall</span>
              <span className="lf-code-line">brew install landfall</span>
              <span className="lf-code-line lf-code-comment"># sign in, then wire up your agents</span>
              <span className="lf-code-line">landfall login</span>
              <span className="lf-code-line">landfall install</span>
            </div>
          </div>
        </section>

        {/* ---- The name ----
            Moved down. It is pure brand etymology with no product claim, and it
            used to sit between the problem and the first answer to it, which
            interrupted the one sequence that has to land. Here it reads as a
            payoff for someone already interested. */}
        <section className="lf-section">
          <div className="lf-container">
            <div className="lf-eyebrow">The name</div>
            <h2 className="lf-h2">Two landfalls, one voyage.</h2>
            <p className="lf-intro">
              Landfall is the moment a storm hits the coast, and the moment a sailor first sights
              land after a long crossing. Impact and arrival, start and finish. The whole product
              lives between those two beats.
            </p>
            <div className="lf-grid lf-grid-2">
              <Card className="lf-card--storm" raised>
                <img src={iconStorm} alt="" className="lf-card-icon" />
                <div className="lf-eyebrow lf-eyebrow--onDark">The storm&apos;s landfall</div>
                <h3 className="lf-card-title">Incident triggered</h3>
                <p className="lf-card-body">
                  The first moment of impact. An alert fires, severity is set, the clock starts.
                  Landfall meets the operator here: steady, already mobilizing the crew.
                </p>
              </Card>
              <Card className="lf-card--shore" raised>
                <img src={iconSun} alt="" className="lf-card-icon" />
                <div className="lf-eyebrow lf-eyebrow--onDark">The sailor&apos;s landfall</div>
                <h3 className="lf-card-title">Incident resolved</h3>
                <p className="lf-card-body">
                  Sighting the shore after a long crossing. The fix lands, the sea calms, and
                  Landfall closes the loop with a clear postmortem of what happened and why.
                </p>
              </Card>
            </div>
          </div>
        </section>

        {/* ---- Built for / why now ---- */}
        <section className="lf-section lf-section--sky">
          <div className="lf-container lf-split">
            <div>
              <div className="lf-eyebrow">Built for</div>
              <p className="lf-split-body">
                On-call engineers, NOC and SOC teams, plus the service owners, managers and
                stakeholders who get pulled into the incident. An outage or a breach, the room is
                the same.
              </p>
            </div>
            <div>
              <div className="lf-eyebrow">Why now</div>
              <p className="lf-split-body">
                The incident scatters across a Slack channel, a Teams thread, a Zoom bridge and
                every responder&apos;s favorite harness, and that phase still runs on paste and DM.
                Your AI SRE hands responders the first direction. Landfall is complementary to it:
                the room where the humans resolve what comes next.
              </p>
            </div>
          </div>
        </section>

        {/* ---- Final CTA ---- */}
        <section className="lf-section lf-cta lf-scan" id="cta">
          <div className="lf-container lf-cta-inner">
            <h2 className="lf-h2 lf-h2--onDark">Ready to make landfall?</h2>
            <p className="lf-lead lf-lead--onDark">
              Create your organization and invite your crew: the first war room is minutes away.
            </p>
            <div className="lf-hero-cta" style={{ justifyContent: 'center' }}>
              <LinkButton
                href={ctaHref(CREATE_ORG_URL)}
                variant="primary"
                onDark
                onClick={() => onCtaClick('footer_cta')}
              >
                Create your organization →
              </LinkButton>
              <LinkButton
                href={WALKTHROUGH_MAILTO}
                variant="outline"
                onDark
                onClick={() => onCtaClick('footer_walkthrough')}
              >
                Book a walkthrough
              </LinkButton>
            </div>
          </div>
        </section>
      </main>

      <footer className="lf-footer">
        <div className="lf-container lf-footer-row">
          <Brand surface="deep-sea" size={18} />
          <span className="lf-muted">{ONE_LINER}</span>
          <nav className="lf-footer-links">
            <a href={DOCS_URL}>Docs</a>
            <a href={CLI_REPO_URL}>GitHub</a>
            <a href={X_URL} target="_blank" rel="noreferrer">
              X
            </a>
            <a href={DISCORD_URL} target="_blank" rel="noreferrer">
              Discord
            </a>
            <a href={`mailto:${CONTACT_EMAIL}`}>Contact</a>
            <a href={PRIVACY_URL}>Privacy</a>
          </nav>
        </div>
      </footer>
    </>
  );
}
