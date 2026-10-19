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
import canvasShot from './assets/product/dashboard-canvas.jpg';
import heroShot from './assets/product/dashboard-hero.jpg';
import claudeCodeShot from './assets/product/claude-code-console.webp';
import brainWikiShot from './assets/product/second-brain-wiki.jpg';
import brainGraphShot from './assets/product/second-brain-graph.jpg';
import claudeDesktopShot from './assets/product/claude-desktop-mod.webp';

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
  'surfaces',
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
    title: 'Triggered',
    body: "An alert opens one room with its context. A person can page on-call with its link, and no update goes to Slack or Teams without a person's approval.",
  },
  {
    n: '02',
    title: 'Converge',
    body: "Responders open the link, and each one's coding agent joins. What it finds is staged until the room admits it. Beacon narrates what the telemetry shows and charts it.",
  },
  {
    n: '03',
    title: 'Mitigate',
    body: 'The crew fixes it in their own tools. Beacon suggests a fix and what it would touch; Landfall never runs a change. Managers read status from the room.',
  },
  {
    n: '04',
    title: 'Landfall',
    body: 'All-clear. The postmortem is already drafted, its root cause taken from admitted findings only. Then the second brain learns from them.',
  },
];

const VETTING_STEPS = [
  {
    n: '01',
    title: 'Report',
    body: 'A person, or a coding agent through the landfall CLI, logs a finding. A person can flag one that looks wrong.',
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

const MEMORY_LEARNS = [
  {
    title: 'It suggests what to improve',
    body: 'Each resolved incident ends with recommendations: what to change, how to tell it is done, its priority, and the incident and lesson it came from. They collect in one Improvements list where anyone can assign an owner, link their own tracker, and mark one done or dismissed. Landfall tracks them and never makes the change.',
  },
  {
    title: 'It discovers your architecture',
    body: 'Incidents reveal resources and the dependencies between them. The brain draws what came from your cloud inventory and documents as known, and what it only pieced together from incidents as assumed. Select any resource or link to see the incidents and quoted findings behind it.',
  },
];

const FEATURES = [
  {
    title: 'On-call schedules',
    body: 'Run on-call inside Landfall, no other tool needed. Build schedules with weekly shifts, time zones and weekday-only layers, and escalation policies that say who is paged next. Pages go by Slack DM or email with one-click acknowledge, escalate on silence, and the incoming responder gets a catch-up at handoff. PagerDuty still works if you keep it.',
  },
  {
    title: 'Routing rules and automatic paging',
    body: 'An ordered list of rules picks the escalation policy and urgency for each new alert, optionally only within support hours. When an administrator has turned automatic paging on, a high-urgency alert wakes the first responder without anyone clicking, and the room shows which rule did it.',
  },
  {
    title: 'Live war room',
    body: 'One thread for people, Beacon and every coding agent, with mentions, replies, reactions and search.',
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
            <a href="#byoa">Your agent</a>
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
                Your agent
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
              <div className="lf-eyebrow">For on-call, SRE, NOC and SOC teams</div>
              <h1 className="lf-h1">Five channels. Five coding agents. Zero shared context.</h1>
              <p className="lf-lead">
                The shared context layer for live incidents. Each responder&apos;s own coding agent
                (Claude Code, Codex, Cursor) joins one war room, under their name. A finding it
                shares is staged until the room admits it. Landfall suggests fixes and never runs
                one.
              </p>
              <div className="lf-hero-cta">
                <LinkButton
                  href={appHref(CREATE_ORG_URL)}
                  variant="primary"
                  onClick={() => onCtaClick('hero_primary')}
                >
                  Create your organization
                </LinkButton>
                <LinkButton
                  href={mailtoHref}
                  variant="outline"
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
              <img
                className="lf-shot"
                src={heroShot}
                alt="The Landfall war room canvas during an incident: live stat, chart, region map, table, timeline and log widgets built by the room, with the room's chat beside them."
                width={1400}
                height={1061}
                decoding="async"
              />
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
              <em>their agents</em> too. Each coding agent investigates in its own private context,
              and what it learns reaches the others as a pasted dump, a screenshot or a DM.
            </p>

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
                The open-source <span className="lf-data">landfall</span> CLI wires the coding
                agent you already use (Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop,
                Windsurf) into the war room over MCP, the open protocol these agents use to reach
                tools. Landfall calls it your favorite harness. A finding it shares is staged until
                the room admits it, and it reads the room&apos;s shared context. Source code and
                secrets stay on your machine unless you choose to share them.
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
                <div className="lf-code-bar" aria-hidden="true">
                  <span className="lf-code-dots" />
                  <span className="lf-code-title">Terminal</span>
                </div>
                <div className="lf-code-body">
                  <span className="lf-code-line lf-code-comment"># macOS / Linux</span>
                  <span className="lf-code-line">brew tap landfalls-ai/landfall</span>
                  <span className="lf-code-line">brew install landfall</span>
                  <span className="lf-code-line lf-code-comment">
                    # sign in, then wire up your agents
                  </span>
                  <span className="lf-code-line">landfall login</span>
                  <span className="lf-code-line">landfall install</span>
                </div>
              </div>
              <div
                className="lf-transcript-group"
                role="group"
                aria-label="Example: two coding agents in one room"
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
              One agent&apos;s guess never becomes everyone&apos;s truth.
            </h2>
            <p className="lf-intro">
              Findings from people, Beacon and every coding agent land in one shared context. A
              finding or hypothesis a coding agent shares is staged, and no other agent reasons
              from it until it is admitted. How sure an agent sounds is shown, never counted.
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
            {PRODUCT_SHOT_URL && (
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

        {/* ---- Where it shows up: the canvas, the Claude Code mod, the Claude desktop app ----
            Real captures from the docs site (privacy-cleaned there). */}
        <section className="lf-section lf-section--sky" id="surfaces">
          <div className="lf-container">
            <div className="lf-eyebrow">Where you work</div>
            <h2 className="lf-h2 lf-h2--wide">
              The same room on the canvas, in your terminal and in Claude.
            </h2>
            <p className="lf-intro">
              The canvas builds itself from what the room finds. The Landfall mod puts the same room
              next to your prompt in Claude Code and in the Claude desktop app, so you do not leave
              your terminal to follow it.
            </p>
            <figure className="lf-figure lf-figure--shot lf-figure--wide">
              <img
                src={canvasShot}
                alt="A Landfall war room on its Canvas tab during a checkout 5xx incident: a live 5xx rate stat and chart, a world map of error rate by region, a table of the top error endpoints, a timeline of deploys and config changes, an error log stream and a flagged config line, with the room's chat beside it where two responders and Beacon work through the cause."
                width={1600}
                height={1150}
                loading="lazy"
                decoding="async"
              />
              <figcaption>
                <span className="lf-fig-label">The dynamic canvas</span>A dashboard the room builds
                from findings as they land: a stat, a chart, a map, a table, a timeline, a log
                stream and a flagged line of config. Anyone can reshape it by asking in the chat.
              </figcaption>
            </figure>
            <figure className="lf-figure lf-figure--shot lf-figure--wide">
              <img
                src={claudeCodeShot}
                alt="Claude Code in a terminal with the Landfall mod, running /landfall: the console panel beside the conversation shows the room's status, a vote waiting on you, who is here and what each person's agent is doing, the shared wall of widgets and the latest events. A band above the prompt and a status line below it show the same room."
                width={1408}
                height={979}
                loading="lazy"
                decoding="async"
              />
              <figcaption>
                <span className="lf-fig-label">Claude Code mod</span>
                Run /landfall and the investigation opens beside your conversation: your vote, who
                is here and what their agents are doing, the shared wall and the latest events. The
                band and status line stay under the prompt.
              </figcaption>
            </figure>
            <figure className="lf-figure lf-figure--shot lf-figure--wide lf-figure--desktop">
              <img
                src={claudeDesktopShot}
                alt="The Claude desktop app on its Code tab with the Landfall mod: the room band above the prompt, and the room's shared wall beside the conversation with a 5xx chart, healthy origins, logs and a topology of the services."
                width={1600}
                height={1202}
                loading="lazy"
                decoding="async"
              />
              <figcaption>
                <span className="lf-fig-label">Claude desktop mod</span>
                The room band above the prompt, and the room&apos;s wall of widgets beside the
                conversation.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* ---- How it works: four stages ---- */}
        <section className="lf-section lf-section--sea" id="voyage">
          <div className="lf-container">
            <div className="lf-eyebrow lf-eyebrow--onDark">How it works</div>
            <h2 className="lf-h2 lf-h2--onDark">One room, alert to postmortem.</h2>
            <div className="lf-grid lf-grid-4 lf-stage-grid">
              {STAGES.map((s) => (
                <div className="lf-stage" key={s.n}>
                  <div className="lf-stage-head">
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
            <div className="lf-grid lf-grid-2 lf-memory-learns">
              {MEMORY_LEARNS.map((m) => (
                <Card key={m.title} raised>
                  <h3 className="lf-card-title">{m.title}</h3>
                  <p className="lf-card-body">{m.body}</p>
                </Card>
              ))}
            </div>
            <div className="lf-figure-pair lf-figure-pair--shots lf-figure-pair--brain">
              <figure className="lf-figure">
                <img
                  src={brainWikiShot}
                  alt="The Wiki view of the company second brain: a lesson page about a zero connection pool crash-looping checkout-api, with its properties, maturity, evidence count and the pages that link to it."
                  width={1084}
                  height={885}
                  loading="lazy"
                  decoding="async"
                />
                <figcaption>
                  <span className="lf-fig-label">The wiki</span>A lesson the learning pass wrote
                  after a resolved incident, with its maturity, its evidence and the pages that link
                  to it.
                </figcaption>
              </figure>
              <figure className="lf-figure">
                <img
                  src={brainGraphShot}
                  alt="The company second brain opened as an Obsidian vault: a graph of linked pages for lessons, incidents, resources and improvements around checkout-api and search-cluster."
                  width={1500}
                  height={1000}
                  loading="lazy"
                  decoding="async"
                />
                <figcaption>
                  <span className="lf-fig-label">In Obsidian</span>
                  The same brain downloaded as a vault: lessons, incidents, resources and
                  improvements as a linked graph you can browse and search.
                </figcaption>
              </figure>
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
                  one investigates alone. And 63% rarely or never let an agent run unsupervised
                  (Stack Overflow, April 2026 pulse survey), which is how Landfall is built: it
                  suggests and never runs a change. If you run an AI SRE, Landfall is complementary
                  to it: the room where people resolve what comes next.
                </p>
              </div>
              <div>
                <div className="lf-eyebrow lf-eyebrow--onSky">Next to what you run</div>
                <p className="lf-split-body">
                  Landfall is not an AI SRE and not a phone pager. Keep PagerDuty, incident.io or
                  Opsgenie, and let their alerts open the room, or run on-call inside Landfall, which
                  pages by Slack and email. No Slack or Teams message enters the room, and there is
                  no Zoom or Meet integration: the room sits beside your channels, and approved
                  updates go out to them.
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
