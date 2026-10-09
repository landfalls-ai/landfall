// Privacy notice (feature 099, US1 / FR-006..FR-009).
//
// ── THE RULE THIS PAGE IS WRITTEN UNDER ───────────────────────────────────
//
// FR-009: every statement here must describe what the product ACTUALLY does
// today, never what it is intended to do. A privacy notice that overstates
// its own protections is worse than none, because people rely on it.
//
// So each claim below was checked against the code before it was written
// (re-checked 2026-10-06 for the paid-test measurement, M6):
//
//   "nothing on your device" -> persistence: 'memory' (privacyInitOptions in
//                              each client's analytics/posture.ts); campaign
//                              codes and the visit id are held in memory only
//   "no session replay"   -> disable_session_recording: true
//   "our code does not add your IP" -> property_denylist includes $ip;
//                              core-api sends $ip: null with geoip disabled
//                              (apps/core-api/src/analytics/posthog.client.ts).
//                              The browser still posts to PostHog directly
//                              (no proxy), so PostHog sees the request IP:
//                              the page says so. posthog-js's own `ip` option
//                              does nothing; only the project's "Discard client
//                              IP data" setting stops PostHog storing it
//                              (posthog-core.js warns as much). Whether that
//                              setting is on is not checked in code.
//   "no full URLs, no referrer page, no click ids" -> save_campaign_params:
//                              false, save_referrer: false, and the
//                              before_send scrub (SCRUBBED_KEYS, $session_entry_*,
//                              $initial_*) over properties, $set and $set_once
//   "the site you came from, host only" -> referrer_host on landing.viewed,
//                              marketing only; docs.page_viewed carries none
//   "what a browser tells a website" -> the device properties posthog-js
//                              attaches to every event (getEventProperties),
//                              with disableDeviceModel: true so no high-entropy
//                              client hint is requested
//   "a random identifier for that visit" -> marketing mints lfv_; on docs
//                              posthog-js makes its own in-memory id per page
//                              load. Neither is ever on the device, and docs
//                              never identifies, so its id reaches no account
//   "five campaign tags"  -> CAMPAIGN_KEYS, validated by CAMPAIGN_VALUE_PATTERN
//   "stored with the account" -> users.signup_campaign (migration 0073),
//                              stamped on signup.completed and org.created
//   "no address of the page when signed in" -> apps/web drops $current_url
//                              and $pathname (APP_SCRUBBED_KEYS)
//   "no ad platform"      -> no pixel or tag in any index.html, no
//                              Conversions API, no server-side forwarding
//   "Google"              -> apps/marketing/index.html and apps/docs/index.html
//                              load fonts.googleapis.com; apps/web self-hosts.
//                              Remove that row if the fonts become self-hosted.
//   "United States"       -> the deployed PostHog project is US Cloud
//
// The marketing-site claims depend on apps/marketing's own client running the
// same posture (its analytics/client.ts). Publish this page in the same
// release as that change, never before it.
//
// If any of those change, THIS PAGE CHANGES IN THE SAME COMMIT. A drifted
// privacy notice is a false statement, not stale documentation.
//
// ── WHAT THIS PAGE IS NOT ─────────────────────────────────────────────────
//
// It is a truthful description of processing, prepared for counsel to review
// (FR-017/FR-018). It is not itself legal advice, and publishing it does not
// discharge the review.
import React from 'react';
import { OnThisPage } from '../components/OnThisPage';

/** Update whenever a statement below changes; readers rely on it to know
 * whether what they read last time still holds. */
const LAST_UPDATED = '6 October 2026';
const CONTACT = 'jhonny@landfalls.ai';

export function Privacy(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Legal</div>
        <h1>Privacy notice</h1>
        <p className="lead">
          What Landfall collects, why, who else sees it, and how to make us delete it. Written
          to describe what the product actually does today, not what we intend it to do.
        </p>
        <p>
          <strong>Last updated:</strong> {LAST_UPDATED}
        </p>

        <h2 id="who-we-are">Who we are</h2>
        <p>
          Landfall is an incident-response platform operated by Landfall. For anything in this
          notice, including a request to see or delete your data, write to{' '}
          <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. A person answers; there is no ticket
          system to navigate.
        </p>

        <h2 id="what-we-collect">What we collect</h2>

        <h3>When you use the product</h3>
        <p>To give you an account and a war room, we store:</p>
        <ul>
          <li>
            <strong>Your email address and display name.</strong> Email is how you sign in and
            how we reach you.
          </li>
          <li>
            <strong>Which organizations you belong to,</strong> and your role in each.
          </li>
          <li>
            <strong>What you and your team put into an incident:</strong> messages, findings,
            uploaded files, and the timeline of what happened. This is the product working as
            intended, and it is your content. It can include whatever you choose to paste in,
            so treat it as you would any shared workspace.
          </li>
        </ul>

        <h3>When you visit our public websites</h3>
        <p>
          This covers the marketing site and this documentation site. Deliberately very little,
          and <strong>nothing is written to your device</strong>: no cookies, no local storage, no
          session storage. Specifically:
        </p>
        <ul>
          <li>
            <strong>Our analytics code does not add your IP address to what it sends.</strong>{' '}
            Your browser sends the events to PostHog directly, and like any server your browser
            contacts, PostHog sees your IP address as part of that request. We do not store the
            full address of the page you are on or of the page you came from. We record which page
            you viewed. On the marketing site, if you followed a link from another site, we record
            that site&apos;s name, such as linkedin.com, but never the page.
          </li>
          <li>
            <strong>There is no session recording and no heatmapping.</strong> We do not replay
            your visit.
          </li>
          <li>
            <strong>Nothing is collected automatically.</strong> Only a short, explicit list of
            events (a page view, a section scrolled into view, a button clicked) is sent. Each one
            also carries what any browser tells a website it visits: the browser and operating
            system, the kind of device, the screen and window size, the language and the time
            zone.
          </li>
          <li>
            A <strong>random identifier for that visit only</strong>, held in memory and gone when
            you close the tab. It lets us tell "one person looked at three sections" from "three
            people looked at one each". On the marketing site, if you go on to create an account in
            that same visit, the identifier is linked to your account&apos;s pseudonym (see below),
            so we can count how many visits become accounts.{' '}
            <strong>On this documentation site it is never linked to anything</strong>: not to an
            account, and not to you.
          </li>
          <li>
            If you arrived from a campaign link, we record its campaign tags: source, medium, name,
            content and term. Each is a short code such as <code>reddit</code> or{' '}
            <code>paid_social</code>, and anything else is discarded. We do not keep the rest of
            the address or any ad click ID.
          </li>
          <li>
            <strong>No advertising platform receives anything from these sites.</strong> There is
            no advertising pixel or tag on them, and nothing we record is passed to an advertiser.
          </li>
        </ul>
        <p>
          Because we write nothing to your device, there is no cookie banner to click.
        </p>

        <h3>When you create an account</h3>
        <p>
          If you create your account in the same visit as a campaign link, the campaign tags from
          that link (source, medium, name, content and term) are{' '}
          <strong>stored with your account</strong>. We use them to count which campaigns lead to
          accounts and organizations, and they go with the pseudonymous events for your sign-up and
          for creating your organization. They are never sent to an advertising platform, and
          nothing else from the link is kept. Until you register, the sign-up page holds them in
          memory only, the same as the public websites.
        </p>

        <h3>When you are signed in</h3>
        <p>
          Product analytics identify you by a <strong>one-way pseudonym</strong> derived from
          your account id, not by your email or name. It cannot be reversed to identify you, and
          the analytics provider never receives your email address. These events do not include
          the address of the page you are on.
        </p>

        <h2 id="why">Why we collect it</h2>
        <ul>
          <li>
            <strong>To run the product</strong> you asked for: accounts, organizations,
            incidents.
          </li>
          <li>
            <strong>To see whether it works.</strong> How many people who look at the site go on
            to create an account, which campaigns bring them, and where people get stuck. This is
            counting, not profiling: we do not build a picture of you as an individual, and
            nothing we collect is given to an advertising platform.
          </li>
          <li>
            <strong>To keep it secure and available,</strong> including logs of errors and
            access.
          </li>
        </ul>
        <p>We do not sell your data. We do not share it with advertisers.</p>

        <h2 id="who-else">Who else processes it</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Who</th>
                <th>What for</th>
                <th>Where</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>PostHog</td>
                <td>Product analytics (the counting described above)</td>
                <td>United States</td>
              </tr>
              <tr>
                <td>Amazon Web Services</td>
                <td>Hosting the application, its database and the public websites</td>
                <td>United States</td>
              </tr>
              <tr>
                <td>Google</td>
                <td>
                  Serving the web fonts on the marketing site and this documentation site. Your
                  browser downloads them from Google, which sees your IP address as part of that
                  request.
                </td>
                <td>United States</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <strong>If you are in the UK or EEA, your data is transferred to the United States.</strong>{' '}
          We say so plainly rather than burying it: all three providers above operate in the US,
          so using Landfall means that transfer happens. We rely on the providers&apos; standard
          contractual protections for it.
        </p>

        <h2 id="how-long">How long we keep it</h2>
        <ul>
          <li>
            <strong>Your account and your organization&apos;s incidents:</strong> for as long as
            the account exists. Incident timelines are deliberately append-only, because an
            incident record you can quietly rewrite is not worth having. Deleting your account
            removes your personal details from it.
          </li>
          <li>
            <strong>Analytics events:</strong> retained under the provider&apos;s standard
            retention. They are not tied to your name or email.
          </li>
          <li>
            <strong>Campaign tags stored with an account:</strong> for as long as the account
            exists.
          </li>
          <li>
            <strong>Public-website visit data:</strong> the visit identifier is discarded when
            you close the tab.
          </li>
        </ul>

        <h2 id="your-rights">Your rights</h2>
        <p>
          You can ask us to show you what we hold about you, correct it, delete it, or send you
          a copy. Write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. That includes the campaign
          tags stored with your account: if you object to them being kept, tell us and we remove
          them.
        </p>
        <p>
          <strong>We answer within 5 working days</strong>, and complete the request within 30
          days. If you are in the UK or EEA you also have the right to complain to your data
          protection authority.
        </p>
        <div className="callout tip">
          <span className="callout-label">If your employer gave you the account</span>
          Your organization controls its own war rooms and their contents. We can delete your
          personal details, but the incident record belongs to your organization; ask them
          about content inside it.
        </div>

        <h2 id="changes">Changes</h2>
        <p>
          If we change what we collect, we change this page in the same release, and the date at
          the top moves. We will not quietly widen collection and update the notice later.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
