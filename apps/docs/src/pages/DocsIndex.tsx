import React from 'react';

export function DocsIndex(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Landfall Docs</div>
      <h1>Connect your own tools</h1>
      <p className="lead">
        Landfall's agent crew is only as good as what it can see. Each guide here walks through
        wiring one real provider — telemetry, paging, chat, cloud — into your organization, end to
        end: what to configure on the provider's side, what to paste into Landfall's{' '}
        <span className="mono">Settings → Integrations</span> page, and how to tell it's actually
        working before you rely on it during a real incident.
      </p>

      <h2>Guides</h2>
      <div className="card-grid">
        <a className="doc-card" href="/integrations/aws">
          <div className="dc-cap">Telemetry</div>
          <div className="dc-title">AWS</div>
          <div className="dc-desc">Create a read-only role with our module — no keys — and connect one or many AWS accounts.</div>
        </a>
        <a className="doc-card" href="/integrations/coralogix">
          <div className="dc-cap">Telemetry</div>
          <div className="dc-title">Coralogix</div>
          <div className="dc-desc">Create a scoped API key in Coralogix and connect it to your Landfall organization.</div>
        </a>
      </div>
    </div>
  );
}
