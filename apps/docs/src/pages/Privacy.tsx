// Privacy notice (feature 099, US1 / FR-006..FR-009).
//
// ── THE RULE THIS PAGE IS WRITTEN UNDER ───────────────────────────────────
//
// FR-009: every statement here must describe what the product ACTUALLY does
// today, never what it is intended to do. A privacy notice that overstates
// its own protections is worse than none, because people rely on it.
//
// So each claim below was checked against the code before it was written:
//
//   "no cookies"          -> persistence: 'memory' in both analytics clients
//   "no session replay"   -> disable_session_recording: true
//   "we don't record IP"  -> property_denylist includes $ip
//   "no full URLs"        -> property_denylist includes $current_url/$referrer
//   "nothing auto-collected" -> autocapture: false, capture_pageview: false
//   "only three UTM keys" -> ALLOWED_UTM_KEYS in marketing/analytics/client.ts
//   "United States"       -> the deployed PostHog project is US Cloud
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
const LAST_UPDATED = '11 August 2026';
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
          and <strong>nothing is written to your device</strong>: no cookies, no local storage.
          Specifically:
        </p>
        <ul>
          <li>
            <strong>We do not record your IP address</strong> and we do not store the full page
            address or where you came from. We record only which page pattern you viewed.
          </li>
          <li>
            <strong>There is no session recording and no heatmapping.</strong> We do not replay
            your visit.
          </li>
          <li>
            <strong>Nothing is collected automatically.</strong> Only a short, explicit list of
            events (a page view, a section scrolled into view, a button clicked) is sent.
          </li>
          <li>
            On the marketing site only, a <strong>random identifier for that visit only</strong>,
            held in memory and gone when you close the tab. It lets us tell "one person looked at
            three sections" from "three people looked at one each".{' '}
            <strong>This documentation site issues no identifier at all</strong> — page views here
            are counted and never linked to each other or to you.
          </li>
          <li>
            If you arrived from a campaign link, the campaign source, medium and name. Nothing
            else from the address is read.
          </li>
        </ul>
        <p>
          Because we write nothing to your device and cannot identify you from this, there is no
          cookie banner to click.
        </p>

        <h3>When you are signed in</h3>
        <p>
          Product analytics identify you by a <strong>one-way pseudonym</strong> derived from
          your account id, not by your email or name. It cannot be reversed to identify you, and
          the analytics provider never receives your email address.
        </p>

        <h2 id="why">Why we collect it</h2>
        <ul>
          <li>
            <strong>To run the product</strong> you asked for: accounts, organizations,
            incidents.
          </li>
          <li>
            <strong>To see whether it works.</strong> How many people who look at the site go on
            to create an account, and where people get stuck. This is counting, not profiling:
            we do not build a picture of you as an individual, and we do not use any of it for
            advertising.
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
                <td>Hosting the application and its database</td>
                <td>United States</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <strong>If you are in the UK or EEA, your data is transferred to the United States.</strong>{' '}
          We say so plainly rather than burying it: both providers above operate in the US, so
          using Landfall means that transfer happens. We rely on the providers&apos; standard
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
            <strong>Marketing-site visit data:</strong> the visit identifier is discarded when
            you close the tab.
          </li>
        </ul>

        <h2 id="your-rights">Your rights</h2>
        <p>
          You can ask us to show you what we hold about you, correct it, delete it, or send you
          a copy. Write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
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
