// PagingActionsPanel.tsx (195-paging-sync) — Acknowledge/Resolve(PD) and
// Acknowledge/Close(OG) buttons for the room's linked PagerDuty incident / OG
// alert, each drafting through the existing comms gate (a human still approves
// in the Comms panel — this component never approves or sends on its own).
//
// DELIBERATELY ITS OWN COMPONENT (senior design review finding S3), not bolted
// onto `OnCallPanel`/`OnCallPanelBody`: those return `null` whenever there is no
// schedule data or no default escalation policy configured, which is ORTHOGONAL
// to whether paging write-back is available, and they have no access to a
// linked PD/OG id at all. This panel resolves its own link + write-enable
// status and renders independently.
import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { draftPagingAction, getPagingLinks, getPagingWriteStatus, type PagingProvider } from '../api/paging';

export interface PagingActionsPanelProps {
  slug: string;
  incident: string;
  /** A viewer who may not write: drafting a paging action is a write, so the panel does not exist for them. */
  readOnly?: boolean;
}

const linksKey = (slug: string, incident: string) => ['paging-links', slug, incident] as const;
const statusKey = (slug: string) => ['paging-write-status', slug] as const;

export function PagingActionsPanel({ slug, incident, readOnly = false }: PagingActionsPanelProps): React.ReactElement | null {
  const qc = useQueryClient();
  const { data: links } = useQuery({ queryKey: linksKey(slug, incident), queryFn: () => getPagingLinks(slug, incident), enabled: !readOnly });
  const { data: status } = useQuery({ queryKey: statusKey(slug), queryFn: () => getPagingWriteStatus(slug), enabled: !readOnly });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [drafted, setDrafted] = React.useState<string | null>(null);

  const rows: Array<{ provider: PagingProvider; externalId: string; verbs: Array<'acknowledge' | 'resolve' | 'close'> }> = [];
  if (links?.pagerDutyIncidentId && status?.pagerDuty.writeEnabled) {
    rows.push({ provider: 'pagerduty', externalId: links.pagerDutyIncidentId, verbs: ['acknowledge', 'resolve'] });
  }
  if (links?.opsgenieAlertId && status?.opsgenie.writeEnabled) {
    rows.push({ provider: 'opsgenie', externalId: links.opsgenieAlertId, verbs: ['acknowledge', 'close'] });
  }

  // Nothing linked, or writes not enabled for whatever IS linked: no affordance
  // at all — matching the room's look before this feature shipped for that org
  // (SC-004), and never a create-a-new-incident button (out of scope, M2/M3).
  if (readOnly || rows.length === 0) return null;

  async function run(provider: PagingProvider, verb: 'acknowledge' | 'resolve' | 'close', externalId: string) {
    const key = `${provider}:${verb}`;
    setBusy(key);
    setError(null);
    setDrafted(null);
    try {
      // DRAFT ONLY. Approving and sending is a SEPARATE, deliberate human
      // action taken in the Comms panel (FR-002/M4) — this button never
      // approves or sends on its own; there is no auto-approve path available
      // for a paging channel at all, by design, at the CommsService chokepoint.
      await draftPagingAction(slug, incident, provider, verb, externalId);
      await qc.invalidateQueries({ queryKey: ['comms-messages', slug, incident] });
      setDrafted(`${label(provider, verb)} drafted — approve and send it from the Comms panel.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const label = (provider: PagingProvider, verb: string) => `${verb[0].toUpperCase()}${verb.slice(1)} in ${provider === 'pagerduty' ? 'PagerDuty' : 'Opsgenie'}`;

  return (
    <section aria-label="Paging actions" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {rows.map((row) => (
        <div key={row.provider} style={{ display: 'flex', gap: 8 }}>
          {row.verbs.map((verb) => {
            const key = `${row.provider}:${verb}`;
            return (
              <button key={key} type="button" disabled={busy !== null} onClick={() => void run(row.provider, verb, row.externalId)}>
                {busy === key ? 'Drafting…' : label(row.provider, verb)}
              </button>
            );
          })}
        </div>
      ))}
      {drafted ? <p role="status">{drafted}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
