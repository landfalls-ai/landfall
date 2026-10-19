import React from 'react';
import { OnThisPage } from '../components/OnThisPage';

/**
 * What Landfall does and does not do: the limits page.
 *
 * One page that states, plainly, where the product stops, so that someone
 * evaluating it (an SRE lead, a security reviewer, a manager) can decide
 * before connecting anything. Every line describes what ships today, checked
 * against the code on 2026-10-19; when something here changes in the product,
 * change it here in the same pull request. The page exists because a plain
 * limits page is how the developer products this audience trusts (Tailscale's
 * security page is the model) earn that trust: by saying what they cannot do
 * before anyone asks. See specs/20261019-site-alignment/research.md, section 4.
 */
export function LimitsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started</div>
        <h1>What Landfall does and does not do</h1>
        <p className="lead">
          Landfall is the one war room for an incident, beside the channels and tools you keep. This
          page says where it stops, so you can decide before you connect anything. Every line
          describes what ships today, not what is planned.
        </p>

        <h2 id="changes">Changes to your systems</h2>
        <ul>
          <li>
            <strong>Landfall never approves or runs a change.</strong> There is no executor and no
            approve button for one. An agent records a suggestion with what it would touch and how
            to undo it; a person applies it in their own tools and records in the room that they
            did.
          </li>
          <li>
            <strong>The one approval in the product is the comms gate:</strong> a person approves a
            drafted stakeholder update before it is sent.
          </li>
          <li>
            <strong>Writes to other tools happen only where an admin turns them on:</strong>{' '}
            incident updates to Slack, Microsoft Teams, Telegram, Buzz and email, and, if enabled,
            acknowledge, resolve and notes on a linked PagerDuty or Opsgenie alert. Each update is
            approved by a person.
          </li>
        </ul>

        <h2 id="staged">What is staged, and what is not</h2>
        <p>
          With the admission gate on, as it is by default, some of what enters a room waits until the
          room admits it. The scope is narrower than &ldquo;everything&rdquo;, so here it is exactly.
        </p>
        <ul>
          <li>
            <strong>Staged:</strong> a finding or hypothesis a responder&apos;s coding agent shares
            through the <span className="mono">landfall</span> CLI, and a finding a person proposes
            from the Context tab.
          </li>
          <li>
            <strong>Not staged:</strong> what Beacon, the room&apos;s AI agent, posts; a note or a
            widget a coding agent shares; ordinary chat.
          </li>
          <li>
            <strong>How a staged item is admitted:</strong> in an incident room a plain observation
            is admitted automatically once Landfall has re-checked it against the source. A cause,
            a correlation or a directive needs a person. The author&apos;s own vote never admits an
            item alone, a coding agent casts no vote on a default install, and a human override
            always wins.
          </li>
          <li>
            <strong>Context the room finds wrong is hidden, never deleted,</strong> with the reason
            on the record, and kept out of what agents reason from.
          </li>
          <li>
            <strong>An admin can change the gate&apos;s mode</strong> under Settings, Governance:
            Enforcing (the default), Report-only, or Off. Detail:{' '}
            <a href="/architecture/shared-context">Shared context</a>.
          </li>
        </ul>

        <h2 id="channels">Chat, voice and video</h2>
        <ul>
          <li>
            <strong>Slack, Teams, Telegram and Buzz are outbound only.</strong> Landfall posts
            approved updates out to them. No Slack or Teams message enters the room, and Landfall
            never reads your workspace&apos;s message history.
          </li>
          <li>
            <strong>Sending is off for every organization</strong> until an admin turns it on. Until
            then updates are simulated and nothing reaches your workspace.
          </li>
          <li>
            <strong>There is no Zoom or Meet integration.</strong> The room has its own voice room;
            recording and transcription are off by default.
          </li>
        </ul>

        <h2 id="paging">Paging and on-call</h2>
        <ul>
          <li>
            <strong>Landfall is not a phone pager.</strong> Its own on-call schedules and escalation
            policies page by Slack message and email. A phone number can be stored, but Landfall
            does not call it yet, and there is no SMS or push notification.
          </li>
          <li>
            <strong>Keep PagerDuty, incident.io or Opsgenie if you have them.</strong> A PagerDuty or
            Opsgenie alert can open a war room, and Landfall reads who is on call from PagerDuty.
          </li>
        </ul>

        <h2 id="your-agent">Your coding agent</h2>
        <ul>
          <li>
            <strong>The CLI runs on macOS and Linux.</strong> Windows is not supported yet.
          </li>
          <li>
            <strong>It connects six coding agents:</strong> Claude Code, Codex CLI, VS Code, Cursor,
            Claude Desktop and Windsurf. Any other MCP client can be configured by hand.
          </li>
          <li>
            <strong>Your agent joins under your name.</strong> Each person creates their own join
            link; a link you send a teammate would bring their agent in as you.
          </li>
          <li>
            <strong>Source code, command output and secrets stay on your machine</strong> unless you
            choose to share them. Anything that names your working directory is held until you
            release it.
          </li>
        </ul>

        <h2 id="managers">Managers and assistants</h2>
        <ul>
          <li>
            <strong>The manager connector is read only.</strong> Nothing asked through it can
            approve, run or page anything.
          </li>
          <li>
            <strong>Claude is the assistant with a live check on record.</strong> Another assistant
            is named here only once its own check is recorded.
          </li>
        </ul>

        <h2 id="memory">Memory</h2>
        <ul>
          <li>
            <strong>The Company second brain learns by itself</strong> after each resolved incident,
            from the findings the room admitted, and never from a demo room. There is no accept
            step, so nothing it believes was signed off by a person first.
          </li>
          <li>
            <strong>Every belief shows its evidence,</strong> and an admin can correct or retire
            one; a retired belief stays readable with the reason.
          </li>
        </ul>

        <h2 id="telemetry">Your telemetry and keys</h2>
        <ul>
          <li>
            <strong>Reads only.</strong> AWS through a read-only role in your own account; other
            sources through keys you add, which stay in a secrets manager. Agents and widgets read
            through a proxy that never hands them a key.
          </li>
          <li>
            <strong>The Kubernetes and MySQL agents connect out</strong> and never need to be
            reachable. The Kubernetes agent answers read-only questions only for incidents the
            cluster is part of; the MySQL agent never reads a table row.
          </li>
        </ul>

        <h2 id="not-an-ai-sre">Not an AI SRE</h2>
        <p>
          Landfall does not race your AI SRE on detection or on the first finding, and it does not
          remediate. Beacon investigates in the open, names the source behind each finding, and
          suggests. If you run an AI SRE, it hands responders a first lead; Landfall is the room
          where they work it out.
        </p>

        <h2 id="read-more">Read more</h2>
        <ul>
          <li>
            <a href="/privacy">Privacy notice</a>: what Landfall collects, who else sees it, and how
            to have it deleted.
          </li>
          <li>
            <a href="/architecture/shared-context">Shared context</a>: the admission gate in full.
          </li>
          <li>
            <a href="/architecture/stakeholders">Keeping stakeholders current</a>: what managers
            read, and what is not there yet.
          </li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
