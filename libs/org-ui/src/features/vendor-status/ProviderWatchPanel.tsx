// ProviderWatchPanel — specs/20260825-vendor-status-watch (epic #2029), T036.
//
// FR-002/FR-010: which providers are watched and at what response level. FR-011: a
// watch is written only once an administrator turns it on, at 'notify', never as a
// silently applied server default. S5/FR-003: a blind watch is shown as blind.
//
// specs/20261018-ui-overhaul (T058, FR-019, FR-023): this is now the body of the
// Vendor Status Watch provider's detail in the Integrations catalog. The "not
// turned on" sentence used to print on every row and named a personal address; it
// is one banner now, with no address. Each vendor is a compact row (name, state,
// Watch switch); the response level is one select shown only while watching, and
// the Update and Stop watching buttons are gone: the switch starts and stops a
// watch and the select saves on change. `ProviderWatchView` is presentational so
// it renders under react-dom/server in the unit tests.
import React, { useState } from 'react';
import { InfoTip, Notice, SectionLabel, StatusDot, Toggle, Tooltip } from '@landfall/warroom-ui';
import { humanizeApiError, ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useMyRole } from '../../hooks/useMyRole';
import { useVendorStatusProviders } from './useVendorStatus';
import type { VendorStatusProvider, VendorStatusProviderView } from '../../api';

/**
 * Shown once when the organization is not entitled to watch vendors. 2026-10-06
 * (operator decision, plan language D4): no paid plan can be bought, so the copy
 * names none. No address either: the page has no request flow to link to yet.
 */
export const VENDOR_STATUS_WATCH_NOT_TURNED_ON = 'Not turned on for your organization.';

export const WATCH_TIP = 'Matches vendor outages to your Architecture Map.';

/**
 * Why the Watch controls are locked, or null when they are not. Who may change the setting comes
 * first: a member cannot turn anything on whatever the organization is entitled to, so telling
 * them "Not turned on" would hint at a switch they could flip.
 */
export function watchLockedReason(entitled: boolean, isAdmin: boolean): 'Admins only' | 'Not turned on' | null {
  if (!isAdmin) return 'Admins only';
  return entitled ? null : 'Not turned on';
}

export type ResponseInput = { responseLevel: 'notify' | 'auto-incident'; severityThreshold?: string; enabled: boolean };

export const RESPONSE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'notify', label: 'Notify only' },
  { id: 'auto:critical', label: 'Open incident: critical' },
  { id: 'auto:major', label: 'Open incident: major and above' },
  { id: 'auto:minor', label: 'Open incident: minor and above' },
];

/** The select's value for a stored subscription. */
export function responseValue(sub: VendorStatusProviderView['subscription']): string {
  if (!sub || sub.responseLevel === 'notify') return 'notify';
  const known = ['critical', 'major', 'minor'];
  return `auto:${known.includes(sub.severityThreshold ?? '') ? sub.severityThreshold : 'major'}`;
}

/** The request body for a select value. */
export function responseInput(value: string): ResponseInput {
  if (value.startsWith('auto:')) {
    return { responseLevel: 'auto-incident', severityThreshold: value.slice('auto:'.length), enabled: true };
  }
  return { responseLevel: 'notify', enabled: true };
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString();
}

function shortDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
}

/** FR-003: a watch that has gone blind MUST NOT appear healthy. It stays visible, in the danger colour. */
export function HealthLine({ health }: { health: VendorStatusProviderView['health'] }): React.ReactElement {
  if (health.blindSince) {
    return (
      <span className="integ-vs-state integ-vs-state--blind">
        <StatusDot tone="danger" /> Blind since {shortDate(health.blindSince)}
      </span>
    );
  }
  if (!health.lastSuccessAt) {
    return (
      <span className="integ-vs-state">
        <StatusDot tone="neutral" /> Not yet polled
      </span>
    );
  }
  return (
    <span className="integ-vs-state">
      <StatusDot tone="success" /> Last read {shortDateTime(health.lastSuccessAt)}
    </span>
  );
}

export interface ProviderWatchViewProps {
  views: VendorStatusProviderView[];
  isLoading: boolean;
  isAdmin: boolean;
  saving: boolean;
  /** A failed write, already worded. */
  error: string | null;
  onWatch: (view: VendorStatusProviderView, on: boolean) => void;
  onResponse: (view: VendorStatusProviderView, value: string) => void;
}

export function ProviderWatchView({
  views,
  isLoading,
  isAdmin,
  saving,
  error,
  onWatch,
  onResponse,
}: ProviderWatchViewProps): React.ReactElement {
  // Entitlement is the organization's, so one banner covers every vendor.
  const entitled = views.some((v) => v.entitled);
  const lockedReason = watchLockedReason(entitled, isAdmin);

  return (
    <section className="integ-section" data-testid="vendor-watch">
      <div className="integ-label-row">
        <SectionLabel>Watched vendors</SectionLabel>
        <InfoTip label="About Vendor Status Watch">{WATCH_TIP}</InfoTip>
      </div>
      {!isLoading && views.length > 0 && !entitled && (
        <Notice tone="info">{VENDOR_STATUS_WATCH_NOT_TURNED_ON}</Notice>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
      {isLoading ? (
        <SkeletonLines count={4} />
      ) : (
        <ul className="integ-vs-list">
          {views.map((view) => {
            const watching = view.subscription?.enabled === true;
            const toggle = (
              <Toggle
                checked={watching}
                disabled={lockedReason !== null || saving}
                label={`Watch ${view.displayName}`}
                onChange={(on) => onWatch(view, on)}
              />
            );
            return (
              <li key={view.provider} className="integ-vs-row" data-provider={view.provider}>
                <div className="integ-vs-main">
                  <span className="integ-vs-name">{view.displayName}</span>
                  <HealthLine health={view.health} />
                </div>
                {watching && (
                  <select
                    className="ds-select integ-vs-response"
                    aria-label={`Response for ${view.displayName}`}
                    value={responseValue(view.subscription)}
                    disabled={lockedReason !== null || saving}
                    onChange={(e) => onResponse(view, e.target.value)}
                  >
                    {RESPONSE_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                )}
                {lockedReason ? (
                  // A disabled button takes no pointer events, so the tooltip hangs off a wrapper.
                  <Tooltip content={lockedReason}>
                    <span className="integ-use-locked" tabIndex={0}>
                      {toggle}
                    </span>
                  </Tooltip>
                ) : (
                  toggle
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function ProviderWatchPanel({ slug }: { slug: string }): React.ReactElement {
  const { providers, isLoading, error, save, saving, unsubscribe } = useVendorStatusProviders(slug);
  const role = useMyRole(slug);
  const [writeError, setWriteError] = useState<string | null>(null);

  if (error) {
    return <ApiErrorNotice error={error} fallback="Could not load the vendor status watch." what="the vendor status watch" />;
  }

  const run = async (action: () => Promise<void>): Promise<void> => {
    setWriteError(null);
    try {
      await action();
    } catch (e) {
      setWriteError(humanizeApiError(e, 'Could not update this watch.'));
    }
  };

  return (
    <ProviderWatchView
      views={providers}
      isLoading={isLoading}
      isAdmin={role.isAdmin}
      saving={saving}
      error={writeError}
      // FR-011: turning a watch on writes 'notify'; a stronger response is a later, explicit choice.
      onWatch={(view, on) =>
        void run(() =>
          on
            ? save(view.provider as VendorStatusProvider, { responseLevel: 'notify', enabled: true })
            : unsubscribe(view.provider as VendorStatusProvider),
        )
      }
      onResponse={(view, value) => void run(() => save(view.provider as VendorStatusProvider, responseInput(value)))}
    />
  );
}
