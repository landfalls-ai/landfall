import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function NativeOnCallDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · On-call</div>
        <h1>Native on-call</h1>
        <p className="lead">
          Native on-call lets you build your on-call schedules and escalation policies inside
          Landfall, so you do not need a paging tool to say who is on call or who is paged next.
          Landfall answers from your schedules, and an incident that nobody acknowledges moves up
          your policy step by step.
        </p>
        <ul>
          <li>
            <strong>Schedules</strong>: a named rota in one time zone, built from layers. See who is
            on call now, who is next, and a calendar of the week, with any gap shown.
          </li>
          <li>
            <strong>Escalation policies</strong>: ordered steps, each paging schedules and people,
            with a wait between steps and an optional repeat.
          </li>
          <li>
            <strong>A switch, not a migration</strong>: choose per organization whether on-call
            comes from Landfall or from your connected provider. Nothing changes for an
            organization that does not switch.
          </li>
        </ul>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>An admin on your Landfall organization to build schedules and policies.</li>
          <li>
            Your people as members of the organization. A schedule can only hold people who are
            members.
          </li>
          <li>Nothing to open on your network and nothing to connect.</li>
        </ul>

        <h2 id="open-the-tab">Open the On-call tab</h2>
        <p>
          In Landfall, open the organization page and choose the <strong>On-call</strong> tab.
          Everyone in the organization can see the schedules and their calendar, and can cover
          for themselves with an override. Building schedules, policies and the source switch is for
          admins, so members do not see those sections.
        </p>

        <h2 id="schedules">Schedules and time zones</h2>
        <p>
          A schedule has a name and one time zone, for example Europe/London. Every shift boundary,
          handoff time and restriction on the schedule is read in that zone, so a handoff at 09:00
          stays at 09:00 on the days the clocks change. Times are shown in the schedule&apos;s
          zone and, when your own zone is different, yours beside them in the shift details.
        </p>
        <p>
          Below the schedule list is its calendar. One column is one day, and each shift is a bar
          placed by its start and end time, so a 09:00 to 17:00 shift fills a third of a day. The
          top row, <strong>Final schedule</strong>, is who is actually on call, with overrides applied.
          Under it is one row per layer, then a row for overrides. Each person keeps one colour in
          every row, past shifts are faded, and a red line marks now. Use Prev, Today and Next to
          move, and the toggle to show one week or two. Click a shift to see who it is and when it
          starts and ends; the Override button there fills in the override form for that window,
          and you can switch to a plain list view if you prefer text.
        </p>
        <p>
          The schedules list shows, for each one, who is on call now and until when, and who is
          next. When nobody is on call, the list says so, and the calendar marks the gap.
        </p>

        <h2 id="layers">Layers and precedence</h2>
        <p>
          A layer is a rotation of people. For each layer you choose:
        </p>
        <ul>
          <li>
            <strong>Shifts</strong>: daily, weekly, or every N hours. Daily and weekly shifts keep
            their local time across daylight saving changes. Hour-length shifts are exact
            durations.
          </li>
          <li>
            <strong>Handoff time</strong>: when one person hands over to the next, in the
            schedule&apos;s zone.
          </li>
          <li>
            <strong>People, in order</strong>: the rotation runs through them one shift at a time,
            then starts again. Use the Up and Down buttons to change the order.
          </li>
          <li>
            <strong>Starts, and an optional end</strong>: the first shift begins at the start. The
            rotation is worked out from there.
          </li>
        </ul>
        <p>
          Layers stack. The layer at the top has the highest precedence, and you reorder layers with
          the Move up and Move down buttons. Where two layers cover the same time, the higher one
          wins. Where the higher layer covers nobody, for example outside its restriction, the next
          layer down is on call.
        </p>
        <div className="callout warn">
          <span className="callout-label">Saving can change who is on call right now</span>
          <p>
            The rotation is re-worked from the layer&apos;s start. Changing the people, the start
            or the handoff time can put someone else on call straight away. The editor warns you
            before you save.
          </p>
        </div>

        <h2 id="restrictions">Restrictions</h2>
        <p>
          A restriction limits a layer to some days and hours, for example weekdays from 09:00 to
          17:00. Outside those times the layer covers nobody and the layers below it take over. A
          window that runs past midnight belongs to the day it starts on. A layer can hold several
          restrictions.
        </p>

        <h2 id="overrides">Overrides</h2>
        <p>
          An override puts one person on call for a stretch of time, on top of the layers. It is for
          a swap, leave or a one-off cover. Any member can add an override for themselves, and
          admins can add one for anyone. You type the times in the schedule&apos;s zone, and an
          override can be up to 31 days long. If two overrides overlap, the newest wins. Members can
          remove their own overrides, and admins can remove any.
        </p>

        <h2 id="policies">Escalation policies and repeat</h2>
        <p>
          A policy is a list of steps. Each step pages one or more schedules and people, then waits
          between 1 and 60 minutes. If nobody acknowledges, the next step is paged. After the last
          step the whole policy can repeat up to five more times. The page goes to whoever is on
          call on a schedule at that moment.
        </p>
        <p>
          If a step points at a schedule with nobody on call, Landfall does not stall. The room
          shows a line such as <em>Step 2 skipped: nobody on call on Platform secondary</em> and the
          next step is paged straight away.
        </p>
        <p>
          A schedule cannot be archived while a policy uses it, and the default policy cannot be
          archived until you choose another.
        </p>

        <h2 id="contact-details">How people are reached</h2>
        <p>
          Each member gives contact details in <strong>Your settings, Contact</strong>: a mobile
          number, a time zone, an optional second email and the order to try Slack, email and phone.
          A page to someone on a Landfall schedule follows that order among the methods that can be
          delivered today (a Slack message, their account email, their second email). Any
          deliverable method missing from their list is tried after it, so nobody becomes
          unreachable. People who have set nothing are paged exactly as before.
        </p>
        <p>
          Phone is accepted but not sent yet. If it is someone&apos;s first choice, the page goes by
          the next method and the page record says phone is not supported yet and which method was
          used. Their number, time zone and order never appear in the incident, only the kind of
          method used.
        </p>
        <p>
          Admins see a badge next to a name in the layer editor, the policy steps and the schedule
          details: <em>No contact details</em>, or <em>Prefers phone, no number</em>. The badge
          gives a reason only. <strong>Show details</strong> next to a name in the layer editor
          opens one person&apos;s details, and each look is recorded in the audit log.
        </p>

        <h2 id="switching">Switching the source</h2>
        <p>
          The source panel decides where on-call comes from. <strong>Connected provider</strong>
          {' '}keeps using your provider, as before. <strong>Landfall schedules</strong> answers from
          the schedules you built and pages along the <strong>default escalation policy</strong>.
        </p>
        <ul>
          <li>
            Pick the default policy first. If the setup is incomplete, for example no schedule or no
            default policy, the panel warns you before you rely on it.
          </li>
          <li>
            Switching is per organization and can be reversed. An incident that is already open
            keeps its current responders until they are looked up again.
          </li>
        </ul>

        <h2 id="reapproval">Re-approving automatic escalation after edits</h2>
        <p>
          Landfall only escalates automatically while an admin&apos;s standing approval covers the
          current setup. That approval is tied to the setup it was granted for. When you edit the
          default escalation policy, or switch the source, the approval no longer matches and
          automatic escalation pauses. The room records that it was refused because the setup
          changed.
        </p>
        <div className="callout warn">
          <span className="callout-label">Approve again after you edit the default policy</span>
          <p>
            In the source panel, an admin chooses <strong>Approve this setup</strong>. Until then
            nobody is paged automatically, so do this as part of the change. Editing a schedule on
            its own does not change the approval, because the people on call are looked up at the
            time of the page.
          </p>
        </div>
        <p>
          The panel shows whether the approval is valid, who gave it, and lets an admin revoke it at
          any time.
        </p>

        <h2 id="routing">Routing rules and automatic paging</h2>
        <p>
          Routing rules decide which escalation policy an alert pages, so the right team is paged
          the moment the incident opens. Rules live in the On-call tab, in{' '}
          <strong>Routing rules</strong>, between the escalation policies and the source panel.
        </p>
        <h3 id="routing-rules">Rules, order and the catch-all</h3>
        <p>
          A rule matches an alert by source, severity (sev 1 to sev 4), category (security,
          infrastructure or application), resource, alert state and tags. An alert must match every
          condition you set. Rules are tried from the top and the first match wins, so move the
          most specific rules up with the Up and Down buttons. The optional{' '}
          <strong>catch-all</strong> has no conditions and is always last, so nothing falls
          through. A rule can be switched off without deleting it.
        </p>
        <h3 id="routing-urgency">Urgency</h3>
        <p>
          <strong>High</strong> pages the policy now. <strong>Low</strong> records the decision and
          pages no one. <strong>Follow the alert severity</strong> pages when the alert is sev 1 or
          sev 2, or its state is alarm or critical, and stays quiet otherwise.
        </p>
        <h3 id="routing-hours">Support hours</h3>
        <p>
          A rule can have support hours: days and times in a time zone you choose. Outside them you
          pick <strong>hold</strong>, where the page waits until the hours open and goes out then
          if the incident is still open, or <strong>skip</strong>, where the rule is passed over and the next rule is tried. The room
          says which happened and until when.
        </p>
        <h3 id="routing-test">Testing the rules</h3>
        <p>
          <strong>Test rules</strong> takes a sample alert (source, severity, category, resource,
          state and a tag) and tells you in words which rule it reaches, for example{' '}
          &quot;Matches &apos;Checkout critical&apos;: pages Platform now&quot;, or that it would
          be held until Monday 08:00, or that no rule matches. A test pages no one and changes
          nothing.
        </p>
        <h3 id="routing-approval">The approval</h3>
        <p>
          Rules never page anyone until an admin approves them. In the source panel, under{' '}
          <strong>Automatic paging by routing rules</strong>, choose <strong>Approve auto-paging</strong>.
          Approving lets Landfall page the people in the routed policy automatically, step by step,
          without anyone clicking. That one approval also covers the later steps of the routed
          policy, so a page that nobody answers moves on to the next step by itself. Messages go
          out only when real messaging is on for your organization; otherwise the room shows the
          page as simulated.
        </p>
        <div className="callout warn">
          <span className="callout-label">Rules changed, approve again</span>
          <p>
            Editing a rule, its order, its hours, or a policy a rule routes to ends the approval
            until an admin approves the new rules. The room shows &quot;Not paged automatically:
            auto-paging is not approved&quot; in the meantime.
          </p>
        </div>
        <h3 id="routing-off">The off switch</h3>
        <p>
          <strong>Revoke auto-paging</strong> turns it off at once, for every rule, without deleting
          any. Switching a single rule off stops just that rule.
        </p>
        <h3 id="routing-never">What is never paged automatically</h3>
        <ul>
          <li>Practice and demo incidents, and Landfall&apos;s own self-monitoring alerts.</li>
          <li>Incidents someone declares by hand, and incidents opened from an investigation.</li>
          <li>Alerts that came from PagerDuty or Opsgenie, which already page their own people.</li>
        </ul>
        <p>
          If your on-call source is PagerDuty, a rule can name a PagerDuty escalation policy by its
          id. Landfall uses it only to know whose people to page, and pages them by Slack or email.
          It never writes anything to PagerDuty.
        </p>

        <h2 id="agents">What agents can read</h2>
        <p>
          Not through the signal catalog. Native on-call is Landfall&apos;s own data, not an
          external source. Beacon and joined agents see who is on call and who was paged through the
          war room, the same way they do for a connected provider.
        </p>

        <h2 id="trigger">Opening incidents</h2>
        <p>
          Native on-call does not open incidents. It answers who is on call and who is paged next,
          for an incident that was opened another way. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a> for how paging and
          triggering fit together.
        </p>

        <h2 id="not-yet">What is not in this first version</h2>
        <ul>
          <li>Text message, phone call and push notifications. Pages use the channels Landfall already has.</li>
          <li>Teams of schedules, and round-robin or follow-the-sun rotations.</li>
          <li>Exporting a schedule to a calendar.</li>
          <li>Importing schedules from other tools.</li>
        </ul>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">The list says nobody is on call?</span>
          <p>
            Check the layer&apos;s start date has passed, that the layer has people, and that a
            restriction is not hiding the current time. Add a lower layer to fill gaps.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">A layer warns about someone who left?</span>
          <p>
            The person is no longer a member of the organization. Remove them from the layer so
            their shifts go to someone else.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">The room says escalation was refused?</span>
          <p>
            The standing approval does not cover the current setup. An admin approves it again in
            the source panel.
          </p>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
