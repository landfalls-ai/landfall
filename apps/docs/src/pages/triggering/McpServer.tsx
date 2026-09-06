import React from 'react';

// pluggable-core US4 (constitution integration DoD item 3, recorded as not applicable with the
// reason, per plan.md's Integration Definition of Done table): the MCP source's own subsection
// of the Triggering integrations area. Short on purpose: there is nothing to set up.
export function McpServerTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Triggering integrations</div>
      <h1>MCP servers: not a trigger source</h1>
      <p className="lead">
        A connected <a href="/integrations/mcp-server">MCP server</a> is a read-only tool source.
        It cannot open a Landfall incident, and this page exists to say so and why, rather than
        leave the question open.
      </p>

      <h2>Why there is nothing to configure</h2>
      <ul>
        <li>
          <strong>The protocol has no outbound signal.</strong> An MCP server answers requests a
          client makes (<span className="mono">tools/list</span>, <span className="mono">tools/call</span>).
          It never delivers anything to a webhook on its own, so there is no delivery Landfall's
          trigger pipeline could verify, normalize and deduplicate.
        </li>
        <li>
          <strong>Landfall only calls read-only tools.</strong> Every operation it offers the
          investigator is one the server annotated <span className="mono">readOnlyHint: true</span>.
          A tool that would subscribe to or emit alerts is not read-only and is never called.
        </li>
        <li>
          <strong>The provider behind the server keeps its own path.</strong> Grafana's alerting,
          Sentry's issue alerts, Datadog's monitors: each opens a war room through that provider's
          own triggering integration, unchanged by whether you also reach it through an MCP server.
          See the other pages in this section.
        </li>
      </ul>

      <h2>What this means for the four-part integration requirement</h2>
      <p>
        Landfall holds every integration to four requirements (setup guide, dynamic agent access,
        incident triggering, and the shared <a href="/architecture/integrations">architecture page</a>).
        For MCP servers the third is met by recording it as not applicable with the reason above,
        not by inventing a trigger a server cannot send. The other three apply in full.
      </p>
    </div>
  );
}
