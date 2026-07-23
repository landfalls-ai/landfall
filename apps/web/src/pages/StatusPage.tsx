// StatusPage — the exec/status view (per the design's Status Page mockup),
// driven entirely by real data: the incident state projection + approved &
// sent comms status updates. Tiles the data can't back are omitted.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getIncidentEvents, listCommsMessages } from '../api';
import { AgentMark, Badge, SectionLabel, StatusDot, severityTone, statusTone } from '../ds';
import { DocShell } from '../features/shared/DocShell';
import { useIncidentMeta } from '../features/warroom/hooks/useIncidentMeta';
import { useElapsed } from '../lib/useElapsed';
import { fmtDuration, fmtTime } from '../lib/format';

export function StatusPage({
  slug,
  incident,
}: {
  slug: string;
  incident: string;
}): React.ReactElement {
  const meta = useIncidentMeta(slug, incident);
  const { data: events } = useQuery({
    queryKey: ['incident-events', slug, incident],
    queryFn: () => getIncidentEvents(slug, incident),
    refetchInterval: 5000,
  });
  const { data: messages } = useQuery({
    queryKey: ['comms-messages', slug, incident],
    queryFn: () => listCommsMessages(slug, incident),
    refetchInterval: 5000,
  });

  const detectedAt = events?.[0]?.occurredAt ?? null;
  const elapsed = useElapsed(detectedAt);
  const status = (meta.status ?? '').toLowerCase();
  const resolved = status.includes('resolv') || status.includes('closed');
  const sent = (messages ?? []).filter((m) => m.sent);

  return (
    <DocShell
      slug={slug}
      incident={incident}
      width={820}
      note={
        <>
          <AgentMark /> Auto-created & maintained by the Comms Agent
        </>
      }
    >
      <div className={`sp-banner${resolved ? ' sp-banner--resolved' : ''}`}>
        <div className="sp-banner-head">
          <StatusDot tone={resolved ? 'success' : 'warning'} pulse={!resolved} />
          <span className="sp-banner-title">
            {meta.title ?? `Incident ${incident.slice(0, 8)}`}
          </span>
          {meta.severity && (
            <Badge tone={severityTone(meta.severity)}>{meta.severity.toUpperCase()}</Badge>
          )}
          <span className="sp-banner-meta">
            {detectedAt ? `Detected ${fmtTime(detectedAt)}` : ''}
            {elapsed !== null ? ` · ${fmtDuration(elapsed * 1000)} ago` : ''}
          </span>
        </div>
        {meta.status && (
          <p className="doc-prose" style={{ margin: '10px 0 0' }}>
            Current status:{' '}
            <b style={{ color: 'var(--t1)' }}>
              <StatusDot tone={statusTone(meta.status)} /> {meta.status}
            </b>
            {sent.length > 0 && <> · {sent.length} update(s) published</>}
          </p>
        )}
      </div>

      <div className="sp-tiles">
        {meta.severity && (
          <div className="sp-tile">
            <SectionLabel>Severity</SectionLabel>
            <div className="sp-tile-value" style={{ color: 'var(--am)' }}>
              {meta.severity.toUpperCase()}
            </div>
          </div>
        )}
        {meta.status && (
          <div className="sp-tile">
            <SectionLabel>Status</SectionLabel>
            <div className="sp-tile-value">{meta.status}</div>
          </div>
        )}
        {elapsed !== null && (
          <div className="sp-tile">
            <SectionLabel>{resolved ? 'Duration' : 'Open for'}</SectionLabel>
            <div className="sp-tile-value">{fmtDuration(elapsed * 1000)}</div>
            <div className="sp-tile-sub">since first timeline event</div>
          </div>
        )}
        <div className="sp-tile">
          <SectionLabel>Updates</SectionLabel>
          <div className="sp-tile-value">{sent.length}</div>
          <div className="sp-tile-sub">approved &amp; published</div>
        </div>
      </div>

      <div>
        <div className="doc-section-title">Updates</div>
        {sent.length > 0 ? (
          <div className="doc-rows">
            {[...sent].reverse().map((m) => (
              <div key={m.messageId} className="doc-row">
                <span className="doc-row-time">{m.kind}</span>
                <span style={{ flex: 1, minWidth: 220 }}>
                  <span className="doc-prose">{m.body}</span>
                  <span className="sp-update-attr" style={{ display: 'block' }}>
                    ✦ Drafted by Comms Agent
                    {m.approvedBy ? ` · approved by ${m.approvedBy}` : ''}
                    {m.simulated ? ' · simulated' : ''}
                  </span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="doc-prose">
            No published updates yet — updates appear here once a human approves &amp; sends them
            from the Comms page.
          </p>
        )}
      </div>

      <div className="doc-footer-note">
        This view renders only approved, published information from the incident timeline.
      </div>
    </DocShell>
  );
}
