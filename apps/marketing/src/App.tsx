import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brand, LinkButton, Card } from './ds';
import {
  APP_URL,
  DOCS_URL,
  CLI_REPO_URL,
  CONTACT_EMAIL,
  PRIVACY_URL,
  X_URL,
  ONE_LINER,
  WALKTHROUGH_MAILTO,
  QUICKSTART_URL,
  MANAGER_CONNECTOR_URL,
} from './config';
import { withSearchParam, walkthroughMailto } from './links';
import {
  track,
  decorateCtaHref,
  parseUtmParams,
  referrerHost,
  classifyDevice,
} from './analytics/client';
import type { CampaignProps, CtaId, LandingSection } from './analytics/events';
import {
  PRODUCT_SHOT_URL,
  PRODUCT_SHOT_SIZE,
  PRODUCT_SHOT_ALT,
  PRODUCT_SHOT_CAPTION,
} from './product-shot';
import beaconMascot from './assets/sprites/beacon-mascot.svg';
import iconStorm from './assets/sprites/icon-storm.svg';
import iconShip from './assets/sprites/icon-ship.svg';
import iconSun from './assets/sprites/icon-sun.svg';
import voyageWebm from './assets/voyage-storm-to-shore.webm';
import voyageMp4 from './assets/voyage-storm-to-shore.mp4';
import voyageStill from './assets/voyage-storm-to-shore-still.png';
import mapFragmented from './assets/figures-catalogue/map-fragmented.svg';
import mapTogether from './assets/figures-catalogue/map-together.svg';
import grandbo from './assets/figures-catalogue/grandbo.svg';

/** The sections the `landing.section_viewed` funnel step tracks
 * (data-model.md section 5), in DOM order. Each must carry a matching `id` in
 * the JSX below; scripts/prerender.mjs fails the build if one is missing.
 *
 * The 2026-10-06 rewrite follows the pitch's answer order: the problem, then
 * the harness section (Meet Beacon merged into it), the shared context, how it
 * works, the company second brain, the manager section, the features, the
 * built-for block and the final CTA. "The name" section and the pricing
 * section are gone. */
export const SECTION_IDS: LandingSection[] = [
  'hero',
  'problem',
  'byoa',
  'vetting',
  'voyage',
  'memory',
  'status',
  'features',
  'builtfor',
  'cta',
];

/** A section counts as seen when it crosses a thin band across the middle of
 * the viewport. A fixed share of the section (the old `threshold: 0.5`) can
 * never be visible when the section is taller than the screen, which is every
 * long section on a phone, so those never fired at all. */
export const SECTION_OBSERVER_OPTIONS: IntersectionObserverInit = {
  rootMargin: '-45% 0px -45% 0px',
  threshold: 0,
};

/**
 * `APP_URL?start=create` carries the visitor's intent across the CTA so
 * `OnboardingFlow` can skip straight past the "which organization?" picker
 * into account creation. Every "Create your organization" CTA uses this;
 * "Sign in" keeps linking to bare `APP_URL`. Built with the URL API so it
 * composes with `decorateCtaHref`'s own query parameters in any order.
 */
const CREATE_ORG_URL = withSearchParam(APP_URL, 'start', 'create');

const STAGES = [
  {
    n: '01',
    icon: iconStorm,
    title: 'Triggered',
    body: "An alert opens one room with its context. A person can page on-call with its link, and no update goes to Slack or Teams without a person's approval.",
  },
  {
    n: '02',
    icon: iconShip,
    title: 'Converge',
    body: "Responders open the link, and each one's harness joins. What a harness finds is staged until the room admits it. Beacon narrates what the telemetry shows and charts it.",
  },
  {
    n: '03',
    icon: beaconMascot,
    title: 'Mitigate',
    body: 'The crew fixes it in their own tools. Beacon suggests a fix and what it would touch; Landfall never runs a change. Managers read status from the room.',
  },
  {
    n: '04',
    icon: iconSun,
    title: 'Landfall',
    body: 'All-clear. The postmortem is already drafted, its root cause taken from admitted findings only. Then the second brain learns from them.',
  },
];

const VETTING_STEPS = [
  {
    n: '01',
    title: 'Report',
    body: 'A person, or a harness through the landfall CLI, logs a finding. A person can flag one that looks wrong.',
  },
  {
    n: '02',
    title: 'Confirm',
    body: "People vote on the room's Context tab. A plain observation is admitted once Landfall re-checks it against the source; anything more needs a teammate. The author's vote alone never admits it, and a human override always wins.",
  },
  {
    n: '03',
    title: 'Quarantine',
    body: 'Context the room confirms is wrong is hidden, not deleted, and kept out of what agents reason from. The postmortem still shows what got corrected.',
  },
];

// The company second brain (specs/20261002-second-brain-learning-cycle).
const MEMORY_STEPS = [
  {
    n: '01',
    title: 'Explain',
    body: 'Every belief shows the findings it rests on, where each came from, and the reasoning.',
  },
  {
    n: '02',
    title: 'Remember',
    body: 'When something similar breaks, related incidents and beliefs show up as Beacon starts investigating.',
  },
  {
    n: '03',
    title: 'Correct',
    body: 'An admin can correct or retire any belief. A retired belief stays readable, with the reason.',
  },
];

const FEATURES = [
  {
    title: 'Live war room',
    body: 'One thread for people, Beacon and every harness, with mentions, replies, reactions and search.',
  },
  {
    title: 'Generative canvas',
    body: "The room's shared dashboard, built from findings as they land. Ask in the chat to reshape it, and the incident commander can share their layout with everyone.",
  },
  {
    title: 'Suggest only',
    body: 'Landfall never changes your infrastructure or runs a fix: Beacon suggests one, and a person applies it in their own tools. Landfall writes only where you turn writing on: Slack (an incident channel and approved updates), Teams, Telegram, Buzz and email updates, and, if you enable it, acknowledge, resolve and notes in PagerDuty or Opsgenie.',
  },
  {
    title: 'Your telemetry',
    body: 'AWS through a read-only role in your own account, no keys handed over, plus Datadog, Coralogix, Grafana, Prometheus, Loki, Azure, GCP, Sentry and GitHub. Kubernetes and MySQL through a small read-only agent that only connects out. For security: GuardDuty, Security Hub, AWS WAF and Cortex XDR. Keys you add stay in a secrets manager, and agents and widgets read through a proxy that never hands them one.',
  },
];

/** The voyage loop: a WebM with an MP4 fallback and a still poster, replacing
 * a 705 KB GIF that looped forever. It never autoplays: playback starts from
 * an effect, only while it is on screen, never under prefers-reduced-motion,
 * and the button below it pauses and resumes it. Without JavaScript the
 * poster is what shows. */
function VoyageAnimation(): React.ReactElement {
  const videoRef = useRef<HTMLVideoElement>(null);
  const userPaused = useRef(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    // React does not reliably reflect `muted` onto a hydrated element, and a
    // browser only allows script-started playback of a muted video.
    video.muted = true;
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return undefined;
    const play = (): void => {
      if (userPaused.current) return;
      video.play().then(
        () => setPlaying(true),
        () => setPlaying(false),
      );
    };
    if (typeof IntersectionObserver === 'undefined') {
      play();
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            play();
          } else if (!video.paused) {
            video.pause();
            setPlaying(false);
          }
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  const toggle = (): void => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      userPaused.current = false;
      video.muted = true;
      video.play().then(
        () => setPlaying(true),
        () => setPlaying(false),
      );
    } else {
      userPaused.current = true;
      video.pause();
      setPlaying(false);
    }
  };

  return (
    <div className="lf-voyage-anim">
      <video
        ref={videoRef}
        muted
        loop
        playsInline
        preload="none"
        poster={voyageStill}
        width={640}
        height={360}
        aria-label="Pixel-art loop of the four stages: a ship rides out a lightning storm, crosses open water as the sky clears, follows Beacon's lighthouse beam, and arrives at a calm island shore under a smiling sun."
      >
        <source src={voyageWebm} type="video/webm" />
        <source src={voyageMp4} type="video/mp4" />
      </video>
      <button type="button" className="lf-anim-toggle" onClick={toggle}>
        {playing ? 'Pause animation' : 'Play animation'}
      </button>
    </div>
  );
}

interface VisitState {
  /** False on the prerender and the first client render, so hydration stays
   * exact; true once the effect below has run. */
  ready: boolean;
  /** The validated campaign tags this visit arrived with. */
  campaign: CampaignProps;
}

export function App(): React.ReactElement {
  const viewedSections = useRef<Set<string>>(new Set());

  // Mobile slide-down menu, same pattern as the docs site's Layout. Closed on
  // both the prerender and the first client render, so hydration stays exact.
  // Same-page anchor links don't reload, so those close the menu explicitly.
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback((returnFocus: boolean) => {
    setMenuOpen(false);
    if (returnFocus) toggleRef.current?.focus();
  }, []);

  // The menu closes on Escape and on a tap outside the header, and focus moves
  // into it when it opens, the way a disclosure menu is expected to behave.
  useEffect(() => {
    if (!menuOpen) return undefined;
    menuRef.current?.querySelector<HTMLElement>('a')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeMenu(true);
    };
    const onPointer = (e: PointerEvent): void => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) closeMenu(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [menuOpen, closeMenu]);

  // CTA hrefs start undecorated and gain `?lf_v=` and this visit's campaign
  // tags only after mount. This page is prerendered (scripts/prerender.mjs)
  // and hydrated, and hydration requires the first client render to match the
  // server markup byte for byte; the ephemeral visitor id is minted
  // client-side in initAnalytics() (deliberately never persisted or
  // server-known, feature 038), and the campaign tags exist only in this
  // visit's URL, so a render-time decoration would put values in every CTA
  // href that the build-time render could not have had: a guaranteed
  // attribute mismatch on every CTA, which React does not repair. Deferring
  // decoration to an effect keeps both renders identical. Cost: a click in
  // the milliseconds before the effect runs loses only the attribution
  // breadcrumbs, never the navigation.
  const [visit, setVisit] = useState<VisitState>({ ready: false, campaign: {} });
  useEffect(() => {
    setVisit({ ready: true, campaign: parseUtmParams(window.location.search) });
  }, []);
  /** A link into the app: the visit id and the campaign tags. */
  const appHref = (href: string): string =>
    visit.ready ? decorateCtaHref(href, { campaign: visit.campaign }) : href;
  /** A link to the docs: the campaign tags only (the docs never adopt `lf_v`). */
  const docsHref = (href: string): string =>
    visit.ready ? decorateCtaHref(href, { campaign: visit.campaign, visitId: false }) : href;
  const mailtoHref = visit.ready
    ? walkthroughMailto(CONTACT_EMAIL, visit.campaign)
    : WALKTHROUGH_MAILTO;

  // Once per page load: a route pattern, host-only referrer, coarse device
  // bucket, and only the validated campaign tags. Never a full URL, never the
  // raw referrer, never anything else in the query string (FR-013). Sent at
  // once rather than after the SDK's batch delay, so a visitor who leaves
  // quickly is still counted.
  useEffect(() => {
    track(
      'landing.viewed',
      {
        route: window.location.pathname,
        referrer_host: referrerHost(document.referrer),
        device: classifyDevice(window.innerWidth),
        ...parseUtmParams(window.location.search),
      },
      { sendInstantly: true },
    );
  }, []);

  // Once per section per visit, via IntersectionObserver: no scroll-position
  // math, no library.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const id = entry.target.id;
        if (!id || viewedSections.current.has(id)) continue;
        viewedSections.current.add(id);
        track('landing.section_viewed', { section: id as LandingSection });
      }
    }, SECTION_OBSERVER_OPTIONS);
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
      <a className="lf-skip" href="#main">
        Skip to content
      </a>
      <header className="lf-nav" ref={headerRef}>
        <div className="lf-container lf-nav-row">
          <Brand surface="light" size={20} />
          <nav className="lf-nav-links" aria-label="Main">
            <a href="#byoa">Your harness</a>
            <a href="#vetting">Shared context</a>
            <a href="#voyage">How it works</a>
            <a href={docsHref(DOCS_URL)} onClick={() => onCtaClick('nav_docs')}>
              Docs
            </a>
            <LinkButton
              href={appHref(APP_URL)}
              variant="outline"
              small
              onClick={() => onCtaClick('nav_signin')}
            >
              Sign in
            </LinkButton>
            <LinkButton
              href={appHref(CREATE_ORG_URL)}
              variant="primary"
              small
              onClick={() => onCtaClick('nav_signup')}
            >
              <span className="lf-label-long">Create your organization</span>
              <span className="lf-label-short">Sign up</span>
            </LinkButton>
            <button
              ref={toggleRef}
              type="button"
              className="lf-nav-toggle"
              aria-expanded={menuOpen}
              aria-controls="lf-mobile-nav"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <span aria-hidden="true">{menuOpen ? '✕' : '☰'}</span>
            </button>
          </nav>
        </div>
        {menuOpen && (
          <div className="lf-mobile-nav" id="lf-mobile-nav" ref={menuRef}>
            <h4>On this page</h4>
            <nav aria-label="On this page">
              <a href="#byoa" onClick={() => setMenuOpen(false)}>
                Your harness
              </a>
              <a href="#vetting" onClick={() => setMenuOpen(false)}>
                Shared context
              </a>
              <a href="#voyage" onClick={() => setMenuOpen(false)}>
                How it works
              </a>
              <a href="#memory" onClick={() => setMenuOpen(false)}>
                Company second brain
              </a>
              <a href="#status" onClick={() => setMenuOpen(false)}>
                For managers
              </a>
            </nav>
            <h4>The app</h4>
            <nav aria-label="The app">
              <a href={appHref(CREATE_ORG_URL)} onClick={() => onCtaClick('menu_signup')}>
                Create your organization
              </a>
              <a href={appHref(APP_URL)} onClick={() => onCtaClick('menu_signin')}>
                Sign in
              </a>
            </nav>
            <h4>Elsewhere</h4>
            <nav aria-label="Elsewhere">
              <a href={docsHref(DOCS_URL)} onClick={() => onCtaClick('nav_docs')}>
                Docs
              </a>
              <a
                href={CLI_REPO_URL}
                target="_blank"
                rel="noreferrer"
                onClick={() => onCtaClick('cli_repo')}
              >
                GitHub ↗
              </a>
              <a href={X_URL} target="_blank" rel="noreferrer">
                X ↗
              </a>
              <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
              <a href={PRIVACY_URL}>Privacy</a>
            </nav>
          </div>
        )}
      </header>

      <main id="main" tabIndex={-1}>
        {/* ---- Hero ----
            Leads with the problem, then says what Landfall is in one category
            line, then where the gate applies. The gate sentence names the
            findings a harness shares and nothing more: Beacon's own findings
            are not staged, and neither is a harness's note or widget
            (edge.service.ts gates only `finding` and `hypothesis`), so the
            page never says every finding, or everything shared, is (review
            D1). */}
        <section className="lf-hero lf-scan" id="hero">
          <div className="lf-container lf-hero-grid">
            <div>
              <div className="lf-eyebrow lf-eyebrow--onDark">
                For on-call, SRE, NOC and SOC teams
              </div>
              <h1 className="lf-h1">Five channels. Five harnesses. Zero shared context.</h1>
              <p className="lf-lead lf-lead--onDark">
                The shared context layer for live incidents. Each responder&apos;s favorite harness,
                the coding agent they already use, joins one war room. The findings it shares are
                staged until the room admits them.
              </p>
              <div className="lf-hero-cta">
                <LinkButton
                  href={appHref(CREATE_ORG_URL)}
                  variant="primary"
                  onDark
                  onClick={() => onCtaClick('hero_primary')}
                >
                  Create your organization
                </LinkButton>
                <LinkButton
                  href={mailtoHref}
                  variant="outline"
                  onDark
                  onClick={() => onCtaClick('hero_walkthrough')}
                >
                  Book a walkthrough
                </LinkButton>
              </div>
              <p className="lf-hero-note">Or write to {CONTACT_EMAIL}</p>
              <p className="lf-hero-note">
                No credit card. Your first war room opens with a guided demo. Connecting your coding
                agent takes a laptop.
              </p>
            </div>
            <div className="lf-hero-visual">
              {PRODUCT_SHOT_URL ? (
                <img
                  className="lf-shot"
                  src={PRODUCT_SHOT_URL}
                  alt=""
                  width={PRODUCT_SHOT_SIZE.width}
                  height={PRODUCT_SHOT_SIZE.height}
                  decoding="async"
                />
              ) : (
                <img
                  src={beaconMascot}
                  alt="Beacon, Landfall's pixel lighthouse mascot"
                  className="lf-bob lf-hero-mascot"
                />
              )}
            </div>
          </div>
        </section>

        {/* ---- The problem: incident context fragmentation ---- */}
        <section className="lf-section" id="problem">
          <div className="lf-container">
            <div className="lf-eyebrow">The problem</div>
            <h2 className="lf-h2">AI didn&apos;t fix fragmentation. It multiplied it.</h2>
            <p className="lf-intro">
              Incident response used to fragment across people. Now it fragments across{' '}
              <em>their agents</em> too. Each harness investigates in its own private context, and
              what it learns reaches the others as a pasted dump, a screenshot or a DM.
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
                  Five responders, five private harness sessions. Nobody sees the other four.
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
                  One war room. Every person and every agent on the same live context.
                </figcaption>
              </figure>
            </div>

            <div className="lf-grid lf-grid-4">
              <Card raised>
                <h3 className="lf-card-title">The state lives nowhere</h3>
                <p className="lf-card-body">
                  Two engineers chase the same hypothesis. An agent reasons from a stale paste.
                </p>
              </Card>
              <Card raised>
                <h3 className="lf-card-title">Context pasted, not shared</h3>
                <p className="lf-card-body">A handoff loses whatever wasn&apos;t written down.</p>
              </Card>
              <Card raised>
                <h3 className="lf-card-title">Status is an interrupt</h3>
                <p className="lf-card-body">
                  A manager breaks someone&apos;s focus to ask, then relays a snapshot already
                  stale.
                </p>
              </Card>
              <Card raised>
                <h3 className="lf-card-title">The postmortem is archaeology</h3>
                <p className="lf-card-body">
                  Someone rebuilds it afterward from every channel the incident touched.
                </p>
              </Card>
            </div>
            <p className="lf-intro lf-vet-note">
              The answer isn&apos;t more agents. It&apos;s one room they share.
            </p>
          </div>
        </section>

        {/* ---- Your agent joins the crew (open-source CLI), with Beacon ----
            Moved up to answer the problem first, and merged with the old Meet
            Beacon section: the responder's own harness and the room's agent
            are one answer, not two sections with two mascots. */}
        <section className="lf-section lf-section--voyage" id="byoa">
          <div className="lf-container lf-byoa-grid">
            <div>
              <div className="lf-eyebrow lf-eyebrow--onDark">Bring your own agent</div>
              <h2 className="lf-h2 lf-h2--onDark">Your agent joins the crew.</h2>
              <p className="lf-lead lf-lead--onDark">
                The open-source <span className="lf-data">landfall</span> CLI wires your favorite
                harness (Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop, Windsurf) into the
                war room over MCP, the open protocol coding agents use to connect to tools. The
                findings it shares are staged until the room admits them, and it reads the
                room&apos;s shared context. Source code and secrets stay on your machine unless you
                choose to share them.
              </p>
              <p className="lf-lead lf-lead--onDark">
                Beacon is the AI agent in every war room. It reads the telemetry you connected and
                names the source behind each finding it posts. It suggests a fix and never runs one.
              </p>
              <div className="lf-byoa-links">
                <LinkButton
                  href={docsHref(QUICKSTART_URL)}
                  variant="primary"
                  onDark
                  onClick={() => onCtaClick('byoa_quickstart')}
                >
                  Read the quickstart
                </LinkButton>
                <LinkButton
                  href={CLI_REPO_URL}
                  variant="outline"
                  onDark
                  onClick={() => onCtaClick('byoa_github')}
                >
                  Read the source (MIT)
                </LinkButton>
              </div>
              <p className="lf-byoa-docs">
                New here?{' '}
                <a
                  href={docsHref(DOCS_URL)}
                  className="lf-text-link"
                  onClick={() => onCtaClick('byoa_docs')}
                >
                  Read what Landfall is
                </a>
              </p>
            </div>
            <div className="lf-byoa-side">
              <div className="lf-code" role="group" aria-label="Install the landfall CLI">
                <span className="lf-code-line lf-code-comment"># macOS / Linux</span>
                <span className="lf-code-line">brew tap landfalls-ai/landfall</span>
                <span className="lf-code-line">brew install landfall</span>
                <span className="lf-code-line lf-code-comment">
                  # sign in, then wire up your agents
                </span>
                <span className="lf-code-line">landfall login</span>
                <span className="lf-code-line">landfall install</span>
              </div>
              <div
                className="lf-transcript-group"
                role="group"
                aria-label="Example: two harnesses in one room"
              >
                <span className="lf-transcript-label">Example</span>
                <div className="lf-transcript">
                  <span className="lf-data lf-transcript-who">Maya · Claude Code · 14:34</span>
                  <p className="lf-data">
                    ALB has 2/6 unhealthy targets since the 14:32 deploy. Staged.
                  </p>
                </div>
                <div className="lf-transcript">
                  <span className="lf-data lf-transcript-who">Dan · 14:35</span>
                  <p className="lf-data">Confirmed on the console. Admitted.</p>
                </div>
                <div className="lf-transcript">
                  <span className="lf-data lf-transcript-who">Omer · Codex · 14:36</span>
                  <p className="lf-data">Got it in my brief. Diffing that deploy.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---- Shared context (the admission gate) ----
            Scoped to what is gated: a harness's findings and hypotheses are
            staged; Beacon's are not (review D1), so the heading talks about a
            harness, not every finding. */}
        <section className="lf-section" id="vetting">
          <div className="lf-container">
            <div className="lf-eyebrow">Shared context</div>
            <h2 className="lf-h2 lf-h2--wide">
              One harness&apos;s guess never becomes everyone&apos;s truth.
            </h2>
            <p className="lf-intro">
              Findings from people, Beacon and every harness land in one shared context. A finding
              or hypothesis a harness shares is staged, and no other agent reasons from it until it
              is admitted. How sure an agent sounds is shown, never counted.
            </p>
            <div className="lf-grid lf-grid-3">
              {VETTING_STEPS.map((v) => (
                <Card key={v.n} raised>
                  <div className="lf-step-head">
                    <span className="lf-step-n">Step {v.n}</span>
                    <h3 className="lf-card-title">{v.title}</h3>
                  </div>
                  <p className="lf-card-body">{v.body}</p>
                </Card>
              ))}
            </div>
            {PRODUCT_SHOT_URL ? (
              <figure className="lf-figure lf-figure--shot">
                <img
                  src={PRODUCT_SHOT_URL}
                  alt={PRODUCT_SHOT_ALT}
                  width={PRODUCT_SHOT_SIZE.width}
                  height={PRODUCT_SHOT_SIZE.height}
                  loading="lazy"
                  decoding="async"
                />
                <figcaption>{PRODUCT_SHOT_CAPTION}</figcaption>
              </figure>
            ) : (
              // Until the screenshot is committed (product-shot.ts), the slot
              // shows the shared chart, with a caption that claims nothing
              // about the product's screens.
              <figure className="lf-figure lf-figure--shot lf-figure--placeholder">
                <img
                  src={mapTogether}
                  alt="A pixel-art sea chart: five colors as crew aboard a single ship, on one route to the marked island."
                  width={168}
                  height={120}
                  loading="lazy"
                  decoding="async"
                />
                <figcaption>
                  One room, one route: the whole crew works from the same live context.
                </figcaption>
              </figure>
            )}
            <div className="lf-mid-cta">
              <LinkButton
                href={appHref(CREATE_ORG_URL)}
                variant="primary"
                onClick={() => onCtaClick('mid_cta')}
              >
                Create your organization
              </LinkButton>
            </div>
          </div>
        </section>

        {/* ---- How it works: four stages ---- */}
        <section className="lf-section lf-section--sea" id="voyage">
          <div className="lf-container">
            <div className="lf-eyebrow lf-eyebrow--onDark">How it works</div>
            <h2 className="lf-h2 lf-h2--onDark">One room, alert to postmortem.</h2>
            <VoyageAnimation />
            <div className="lf-grid lf-grid-4 lf-stage-grid">
              {STAGES.map((s) => (
                <div className="lf-stage" key={s.n}>
                  <div className="lf-stage-head">
                    <img src={s.icon} alt="" className="lf-stage-icon" />
                    <div>
                      <span className="lf-stage-n">Stage {s.n}</span>
                      <h3 className="lf-card-title lf-card-title--onDark">{s.title}</h3>
                    </div>
                  </div>
                  <p className="lf-card-body lf-card-body--onDark">{s.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---- Company second brain (the shipped learning cycle, #2314) ----
            The feature's name in the product. It learns on its own after a
            resolved incident, so there is no accept step to describe. */}
        <section className="lf-section" id="memory">
          <div className="lf-container">
            <div className="lf-memory-grid">
              <div>
                <div className="lf-eyebrow">Company second brain</div>
                <h2 className="lf-h2">Every incident teaches the next one.</h2>
                <p className="lf-intro">
                  After each resolved incident, the company second brain learns from what the room
                  admitted, on its own, and never from a demo room. The room&apos;s chat, the
                  manager brief and any assistant you connect read the same brain.
                </p>
              </div>
              <div className="lf-memory-portrait">
                <img
                  src={grandbo}
                  alt="Pixel-art illustration of a grandmother in a tactical vest, arms folded."
                  width={44}
                  height={78}
                  loading="lazy"
                  decoding="async"
                />
              </div>
            </div>
            <div className="lf-grid lf-grid-3">
              {MEMORY_STEPS.map((m) => (
                <Card key={m.n} raised>
                  <div className="lf-step-head">
                    <span className="lf-step-n">Step {m.n}</span>
                    <h3 className="lf-card-title">{m.title}</h3>
                  </div>
                  <p className="lf-card-body">{m.body}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* ---- For managers: the hosted connector ----
            Names Claude only: no live check of another assistant is on record
            (review D12). The transcript is labeled an example and the speaker
            is the reader's own assistant. */}
        <section className="lf-section lf-section--sea" id="status">
          <div className="lf-container">
            <div className="lf-eyebrow lf-eyebrow--onDark">For managers</div>
            <h2 className="lf-h2 lf-h2--onDark">Status without the interrupt.</h2>
            <p className="lf-lead lf-lead--onDark lf-lead--wide">
              Managers and stakeholders point Claude at your organization and ask what&apos;s
              burning or waiting on a decision. Answers come from the room&apos;s record, and it
              cannot approve, execute or page anyone. Each incident brief carries a paragraph safe
              to forward.
            </p>
            <div
              className="lf-transcript-group"
              role="group"
              aria-label="Example: a manager asks Claude"
            >
              <span className="lf-transcript-label">Example</span>
              <div className="lf-transcript">
                <span className="lf-data lf-transcript-who">You, in Claude</span>
                <p className="lf-data">What happened last month?</p>
              </div>
              <div className="lf-transcript">
                <span className="lf-data lf-transcript-who">Claude, reading Landfall</span>
                <p className="lf-data">
                  9 incidents, average recovery 47 min. Causes: 4 bad deploys, 2 database
                  saturation, 2 upstream provider, 1 config drift.
                </p>
              </div>
            </div>
            <div className="lf-byoa-links">
              <LinkButton
                href={docsHref(MANAGER_CONNECTOR_URL)}
                variant="outline"
                onDark
                onClick={() => onCtaClick('status_connector')}
              >
                Connect your assistant
              </LinkButton>
            </div>
          </div>
        </section>

        {/* ---- Features: what the other sections do not already say ---- */}
        <section className="lf-section" id="features">
          <div className="lf-container">
            <div className="lf-eyebrow">Features</div>
            <h2 className="lf-h2">What else is in the room.</h2>
            <div className="lf-grid lf-grid-2">
              {FEATURES.map((f) => (
                <Card key={f.title} raised>
                  <h3 className="lf-card-title">{f.title}</h3>
                  <p className="lf-card-body">{f.body}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>

        {/* ---- Built for / why now / next to what you run ---- */}
        <section className="lf-section lf-section--sky" id="builtfor">
          <div className="lf-container">
            <h2 className="lf-h2">Built for whoever is on call.</h2>
            <div className="lf-split lf-split--3">
              <div>
                <div className="lf-eyebrow lf-eyebrow--onSky">Built for</div>
                <p className="lf-split-body">
                  On-call, SRE, NOC and SOC teams, plus the owners, managers and stakeholders pulled
                  in. An outage or a breach, the room is the same.
                </p>
              </div>
              <div>
                <div className="lf-eyebrow lf-eyebrow--onSky">Why now</div>
                <p className="lf-split-body">
                  39% of professional developers use Claude Code at work, up from 18% in January
                  (JetBrains, August 2026). More responders arrive with their own agent, and each
                  one investigates alone. If you run an AI SRE, Landfall is complementary to it: the
                  room where people resolve what comes next.
                </p>
              </div>
              <div>
                <div className="lf-eyebrow lf-eyebrow--onSky">Next to what you run</div>
                <p className="lf-split-body">
                  Landfall is not a pager. It runs alongside PagerDuty, incident.io or Opsgenie, so
                  keep yours. A PagerDuty or Opsgenie alert can open the room.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ---- Final CTA ---- */}
        <section className="lf-section lf-cta lf-scan" id="cta">
          <div className="lf-container lf-cta-inner">
            <h2 className="lf-h2 lf-h2--onDark">Open your first war room.</h2>
            <p className="lf-lead lf-lead--onDark">
              Create your organization and invite the people you are on call with. The landfall CLI
              is open source, and an organization needs no credit card.
            </p>
            <div className="lf-hero-cta lf-hero-cta--center">
              <LinkButton
                href={appHref(CREATE_ORG_URL)}
                variant="primary"
                onDark
                onClick={() => onCtaClick('footer_cta')}
              >
                Create your organization
              </LinkButton>
              <LinkButton
                href={mailtoHref}
                variant="outline"
                onDark
                onClick={() => onCtaClick('footer_walkthrough')}
              >
                Book a walkthrough
              </LinkButton>
            </div>
            <p className="lf-cta-note">Or write to {CONTACT_EMAIL}</p>
          </div>
        </section>
      </main>

      <footer className="lf-footer">
        <div className="lf-container lf-footer-row">
          <Brand surface="deep-sea" size={18} />
          <span className="lf-footer-line">{ONE_LINER}</span>
          <nav className="lf-footer-links" aria-label="Footer">
            <a href={docsHref(DOCS_URL)}>Docs</a>
            <a href={CLI_REPO_URL} onClick={() => onCtaClick('footer_github')}>
              GitHub
            </a>
            <a href={X_URL} target="_blank" rel="noreferrer">
              X
            </a>
            <a href={PRIVACY_URL}>Privacy</a>
          </nav>
          <p className="lf-footer-contact">
            Or write to{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} onClick={() => onCtaClick('footer_contact')}>
              {CONTACT_EMAIL}
            </a>
          </p>
        </div>
      </footer>
    </>
  );
}
