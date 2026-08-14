import React, { useEffect, useRef } from 'react';
import { Brand, LinkButton, Card, Badge } from './ds';
import { APP_URL, DOCS_URL, CLI_REPO_URL, DISCORD_URL, X_URL, CONTACT_EMAIL, PRIVACY_URL } from './config';
import { track, decorateCtaHref, parseUtmParams, referrerHost, classifyDevice } from './analytics/client';
import type { CtaId, LandingSection } from './analytics/events';
import beaconMascot from './assets/sprites/beacon-mascot.svg';
import iconStorm from './assets/sprites/icon-storm.svg';
import iconShip from './assets/sprites/icon-ship.svg';
import iconSun from './assets/sprites/icon-sun.svg';
import sceneFragmented from './assets/sprites/scene-fragmented.svg';
import sceneSharedRoom from './assets/sprites/scene-shared-room.svg';
import voyageAnimation from './assets/voyage-storm-to-shore.gif';

/** The four sections the golden-path `landing.section_viewed` funnel step
 * tracks (data-model.md §5) — each must carry a matching `id` in the JSX below. */
const SECTION_IDS: LandingSection[] = ['hero', 'voyage', 'features', 'cta'];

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
    body: 'Alert fires. Severity is set. The beacon lights, and the room assembles with the right people and context in seconds.',
  },
  {
    n: '02',
    icon: iconShip,
    title: 'Converge',
    body: 'Agents and crew meet on one live context. The agent investigates out loud, narrating findings and building the charts and logs that back them up.',
  },
  {
    n: '03',
    icon: beaconMascot,
    title: 'Mitigate',
    body: 'Root cause found. The fix steers to shore, proposed with a dry-run preview, and it only executes once a human approves.',
  },
  {
    n: '04',
    icon: iconSun,
    title: 'Landfall',
    body: 'All-clear. The mission report closes the loop: a timeline that becomes the postmortem and the next runbook.',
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
    body: "Humans and agents vote on it. One agent can't out-vote a human alone, and a human override always wins.",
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
    body: 'When an incident closes, its corroborated facts are extracted automatically: nothing unconfirmed, nothing quarantined.',
  },
  {
    n: '02',
    title: 'Remember',
    body: "The next similar incident's agent checks that history first: a citation to the prior incident, never a guess.",
  },
  {
    n: '03',
    title: 'Correct',
    body: 'If something later turns out to have been wrong, the record is marked corrected, not erased. A wrong turn worth remembering.',
  },
  {
    n: '04',
    title: 'Carry forward',
    body: "Available to your own coding agent, the room's chat, and the manager brief: the same memory, everywhere the crew looks.",
  },
];

const FEATURES = [
  {
    title: 'Live war room',
    body: 'Shared chat and video, with humans and AI agents as first-class crew, narrated in one thread instead of a dozen tabs.',
  },
  {
    title: 'Generative canvas',
    body: 'A live dashboard the agent builds as it investigates. Anyone in the room can reshape it with a prompt.',
  },
  {
    title: 'Multi-agent crew',
    body: 'A diagnosis agent surfaces ranked hypotheses with evidence attached; specialists join for security, comms, and on-call paging.',
  },
  {
    title: 'Approval-gated remediation',
    body: 'Every state-changing action gets a dry-run preview and needs an explicit human approval. Agents propose; they never write unattended.',
  },
  {
    title: 'Bring your own agent',
    body: "The landfall CLI and MCP Edge Bridge give your own coding agent live, incident-scoped context. It's still your agent, just no longer investigating alone.",
  },
  {
    title: 'The brief, from your phone',
    body: "Point Claude or ChatGPT at your organization and ask what a manager actually asks: what's burning, what happened last month, have we seen this before, what's waiting on a decision. It's read-only and org-scoped, so nothing it asks can approve, execute, page, or change anything, and every answer comes with a paragraph safe to forward.",
  },
  {
    title: 'Your telemetry, your accounts',
    body: 'Connect your own AWS accounts (one, many, or a whole organization) through a read-only role your own AWS CLI creates. Zero ARNs to copy, zero keys handed over. Landfall never sees or stores a credential, and deleting the role revokes everything instantly.',
  },
  {
    title: 'Auto postmortem',
    body: 'The full timeline compiles into a draft postmortem and a reusable runbook the moment the incident closes.',
  },
];

export function App(): React.ReactElement {
  const viewedSections = useRef<Set<string>>(new Set());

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
            <a href={DOCS_URL}>Docs</a>
            <a href={DISCORD_URL} target="_blank" rel="noreferrer">
              Discord
            </a>
            <LinkButton
              href={decorateCtaHref(APP_URL)}
              variant="outline"
              small
              onClick={() => onCtaClick('nav_signin')}
            >
              Sign in
            </LinkButton>
            <LinkButton
              href={decorateCtaHref(CREATE_ORG_URL)}
              variant="primary"
              small
              onClick={() => onCtaClick('nav_signup')}
            >
              Create your organization
            </LinkButton>
          </nav>
        </div>
      </header>

      <main>
        {/* ---- Hero ---- */}
        <section className="lf-hero lf-scan" id="hero">
          <div className="lf-container lf-hero-grid">
            <div>
              <div className="lf-badge-row">
                <Badge>Storm → Shore</Badge>
                <Badge>One crew</Badge>
                <Badge>Low MTTR</Badge>
              </div>
              <h1 className="lf-h1">Every incident is a voyage.</h1>
              <p className="lf-lead lf-lead--onDark">
                Real-time incident management as a co-op voyage. Agents and humans crew the same
                ship, from the first alert to the all-clear.
              </p>
              <div className="lf-hero-cta">
                <LinkButton
                  href={decorateCtaHref(CREATE_ORG_URL)}
                  variant="primary"
                  onDark
                  onClick={() => onCtaClick('hero_primary')}
                >
                  Create your organization →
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
        <section className="lf-section lf-section--storm" id="problem">
          <div className="lf-container">
            <div className="lf-eyebrow lf-eyebrow--onDark">The problem</div>
            <h2 className="lf-h2 lf-h2--onDark">AI didn&apos;t fix fragmentation. It multiplied it.</h2>
            <p className="lf-intro lf-intro--onDark">
              An incident fires, and within minutes there&apos;s a Slack channel, a Teams thread, a
              Zoom bridge. Now every responder brings their own AI agent, too. Five responders means
              five investigations, five sets of findings, and zero shared context. Each person, and
              each person&apos;s agent, shares what they find the only way they can: pasted into
              whichever tool they&apos;re already in, already stale by the time the next person reads
              it.
            </p>

            <div
              className="lf-fragment-diagram"
              role="img"
              aria-label="Today: five crew members, each alone on their own raft, facing their own disconnected chat, email, or video call, one throwing a bottled message to another across the gap, storm overhead, zero shared context. With Landfall: the same five crew together on one ship, Beacon lit at the mast, gathered around one shared live chart, same storm overhead, crewed together instead of alone."
            >
              <div className="lf-fragment-side">
                <img src={sceneFragmented} alt="" className="lf-fragment-scene" />
                <span className="lf-fragment-label">Today</span>
                <p className="lf-fragment-caption">
                  5 responders. 5 investigations. Zero shared context.
                </p>
              </div>

              <div className="lf-fragment-arrow" aria-hidden="true">
                →
              </div>

              <div className="lf-fragment-side">
                <img src={sceneSharedRoom} alt="" className="lf-fragment-scene" />
                <span className="lf-fragment-label lf-fragment-label--good">With Landfall</span>
                <p className="lf-fragment-caption lf-fragment-caption--good">
                  One war room. One shared context.
                </p>
              </div>
            </div>

            <div className="lf-grid lf-grid-3">
              <Card raised>
                <h3 className="lf-card-title">A crew of silos</h3>
                <p className="lf-card-body">
                  Two engineers chase the same hypothesis without knowing it. An agent reasons from
                  a graph someone pasted minutes ago.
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
                <h3 className="lf-card-title">The postmortem is archaeology</h3>
                <p className="lf-card-body">
                  What happened gets reconstructed afterward from scraps spread across four
                  different chat platforms.
                </p>
              </Card>
            </div>
            <p className="lf-intro lf-intro--onDark lf-vet-note lf-vet-note--onDark">
              The answer isn&apos;t more agents. It&apos;s one room they share: the live war room
              every human and agent works from.
            </p>
          </div>
        </section>

        {/* ---- The name ---- */}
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
                  Landfall meets the operator here: steady, already mobilising the crew.
                </p>
              </Card>
              <Card className="lf-card--shore" raised>
                <img src={iconSun} alt="" className="lf-card-icon" />
                <div className="lf-eyebrow lf-eyebrow--onDark">The sailor&apos;s landfall</div>
                <h3 className="lf-card-title">Incident resolved</h3>
                <p className="lf-card-body">
                  Sighting the shore after a long crossing. The fix lands, the sea calms, and
                  Landfall closes the loop with a clear mission report of what happened and why.
                </p>
              </Card>
            </div>
          </div>
        </section>

        {/* ---- One chart, verified by the crew ---- */}
        <section className="lf-section">
          <div className="lf-container">
            <div className="lf-eyebrow">Shared context</div>
            <h2 className="lf-h2">One chart for the whole crew.</h2>
            <p className="lf-intro">
              Every finding lands on the same shared chart, from a human or an agent. But nothing
              reaches the rest of the crew until the crew trusts it.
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
            <div className="lf-eyebrow">Institutional memory</div>
            <h2 className="lf-h2">The chart remembers every reef.</h2>
            <p className="lf-intro">
              A ship&apos;s chart marks the reefs it has already struck, so the next crew through
              those waters doesn&apos;t hit them blind. Landfall keeps the same kind of chart for
              your organization: what broke before, what actually fixed it, and what turned out to
              be a wrong guess. Corroborated, never raw chatter, and on hand for every incident
              after it.
            </p>
            <div className="lf-grid lf-grid-4">
              {MEMORY_STEPS.map((m) => (
                <Card key={m.n} raised>
                  <span className="lf-step-n">Step {m.n}</span>
                  <h3 className="lf-card-title">{m.title}</h3>
                  <p className="lf-card-body">{m.body}</p>
                </Card>
              ))}
            </div>
            <p className="lf-intro lf-vet-note">
              So the tenth time a service flakes under load, the crew isn&apos;t starting from a
              blank chart.
            </p>
          </div>
        </section>

        {/* ---- Meet Beacon ---- */}
        <section className="lf-section lf-section--sea">
          <div className="lf-container lf-beacon-grid">
            <div>
              <div className="lf-eyebrow lf-eyebrow--onDark">Your crew</div>
              <h2 className="lf-h2 lf-h2--onDark">Meet Beacon.</h2>
              <p className="lf-lead lf-lead--onDark">
                Every incident needs a guide. In Landfall, that&apos;s the diagnosis agent, the
                crew member that investigates out loud, narrates what it finds, and lights the way
                to a fix. Beacon carries that idea into the brand: the friendly signal that keeps
                everyone oriented through the storm.
              </p>
              <div className="lf-transcript">
                <span className="lf-data lf-muted">Diagnosis Agent · 14:34</span>
                <p className="lf-data">
                  CloudFront E123, 5xx at 6.2%. Origin ALB has 2/6 unhealthy targets since the
                  14:32 deploy.
                </p>
              </div>
            </div>
            <div className="lf-beacon-portrait">
              <img src={beaconMascot} alt="Beacon" className="lf-bob" />
            </div>
          </div>
        </section>

        {/* ---- Four stages ---- */}
        <section className="lf-section lf-section--voyage" id="voyage">
          <div className="lf-container">
            <div className="lf-eyebrow lf-eyebrow--onDark">The voyage</div>
            <h2 className="lf-h2 lf-h2--onDark">Four stages, storm to shore.</h2>
            <p className="lf-intro lf-intro--onDark">
              The incident lifecycle is the game. Every stage moves from dark, choppy water toward
              calm shore, on Landfall, in the room, and in the report.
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

        {/* ---- Features ---- */}
        <section className="lf-section" id="features">
          <div className="lf-container">
            <div className="lf-eyebrow">What&apos;s in the hold</div>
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

        {/* ---- Built for / why now ---- */}
        <section className="lf-section lf-section--sky">
          <div className="lf-container lf-split">
            <div>
              <div className="lf-eyebrow">Built for</div>
              <p className="lf-split-body">
                SREs, on-call engineers, and incident responders, plus the service owners,
                stakeholders, and security teams who get pulled into the incident.
              </p>
            </div>
            <div>
              <div className="lf-eyebrow">Why now</div>
              <p className="lf-split-body">
                AI agents are finally good enough to investigate inside the conversation itself,
                and to generate an incident-specific dashboard on the fly, instead of a canned
                template.
              </p>
            </div>
          </div>
        </section>

        {/* ---- Bring your own agent (open-source CLI) ---- */}
        <section className="lf-section lf-section--sea" id="byoa">
          <div className="lf-container lf-byoa-grid">
            <div>
              <div className="lf-eyebrow lf-eyebrow--onDark">Bring your own agent</div>
              <h2 className="lf-h2 lf-h2--onDark">Your agent joins the crew.</h2>
              <p className="lf-lead lf-lead--onDark">
                The open-source <span className="lf-data">landfall</span> CLI wires the coding
                agent you already use into the war room over MCP. Its findings land on the shared
                timeline in realtime (no more pasting its output into chat) and it pulls what
                everyone else discovered between tasks. Source code and secrets stay on your
                machine; only what your agent deliberately posts reaches the room.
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

        {/* ---- Final CTA ---- */}
        <section className="lf-section lf-cta lf-scan" id="cta">
          <div className="lf-container lf-cta-inner">
            <h2 className="lf-h2 lf-h2--onDark">Ready to make landfall?</h2>
            <p className="lf-lead lf-lead--onDark">
              Create your organization and invite your crew: the first war room is minutes away.
            </p>
            <LinkButton
              href={decorateCtaHref(CREATE_ORG_URL)}
              variant="primary"
              onDark
              onClick={() => onCtaClick('footer_cta')}
            >
              Create your organization →
            </LinkButton>
          </div>
        </section>
      </main>

      <footer className="lf-footer">
        <div className="lf-container lf-footer-row">
          <Brand surface="deep-sea" size={18} />
          <span className="lf-muted">Real-time incident management as a co-op voyage.</span>
          <nav className="lf-footer-links">
            <a href={DOCS_URL}>Docs</a>
            <a href={CLI_REPO_URL}>GitHub</a>
            <a href={DISCORD_URL} target="_blank" rel="noreferrer">
              Discord
            </a>
            <a href={X_URL} target="_blank" rel="noreferrer">
              X
            </a>
            <a href={`mailto:${CONTACT_EMAIL}`}>Contact</a>
            <a href={PRIVACY_URL}>Privacy</a>
          </nav>
        </div>
      </footer>
    </>
  );
}
