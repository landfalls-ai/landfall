// IntegrationsPanel: the one Integrations catalog (feature 048, task 6; rebuilt
// by specs/20261018-ui-overhaul, T055 to T058, FR-005, FR-019, FR-023).
//
// It used to be three tabs (Integrations, Marketplace, Vendor Status Watch)
// that each listed the same providers, a two-counter header and a setup form
// that was always open. Now: a search box, a Status segment, a Type menu and
// ONE count, over compact cards (logo, name, a status dot). Nothing is selected
// on load; a click opens the provider's detail, docked at 420px when this area
// is at least 1100px wide, a Drawer below that and a full-screen sheet on a
// phone (`ProviderDetailHost`). A marketplace listing id IS the provider id, so
// "Use in investigations" is a switch inside the detail, and Vendor Status Watch
// is that provider's detail with its notification count as a card badge.
// `?section=marketplace` opens the catalog unfiltered; `?section=vendor-status`
// opens it with the Vendor Status Watch provider selected (IntegrationsTabs).
//
// Members see it too (the rail shows Integrations to everyone). The provider
// list is an administrator read, so a member's catalog is built from the
// marketplace listings, read-only, with Vendor Status Watch (inbox and Declare
// incident, both member-level routes) fully usable (`memberProviders`).
//
// The page this replaced lived at `pages/IntegrationsPage.tsx`, which now only
// redirects here, so an old email or in-app link still resolves.
import React, { useRef, useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  InfoTip,
  Menu,
  StatusDot,
  Tabs,
  Tooltip,
  useElementWidth,
  type Tone,
} from '@landfall/warroom-ui';
import type { Provider } from '../../api';
import { useMyRole } from '../../hooks/useMyRole';
import { useMarketplace } from '../marketplace/useMarketplace';
import { useVendorStatusMatches } from '../vendor-status/useVendorStatus';
import { VendorStatusDetail } from '../vendor-status/VendorStatusDetail';
import { useIntegrations } from './useIntegrations';
import { ProviderDetail } from './ProviderDetail';
import { GitHubConnection } from './GitHubConnection';
import { BuzzConnection } from './BuzzConnection';
import { KubernetesConnection } from './KubernetesConnection';
import { AwsProviderDetail } from './AwsProviderDetail';
import { MemberProviderDetail } from './MemberProviderDetail';
import { SetupDocsLink } from './SetupDocsLink';
import { ProviderLogo } from './ProviderLogo';
import { ProviderDetailHost, initialAreaWidth, isDocked } from './ProviderDetailHost';
import { UseInInvestigations } from './UseInInvestigations';
import {
  CARD_STATE_LABEL,
  NO_FILTERS,
  VENDOR_STATUS_ID,
  cardState,
  catalogGroups,
  connectedCount,
  filtersActive,
  hiddenSourceProviders,
  memberProviders,
  typeOptions,
  type CardState,
  type CatalogFilters,
  type StatusFilter,
} from './catalogFilters';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import './integrations.css';

/** Beside the count. The page-level intro paragraph this replaces said the same in 33 words. */
export const CREDENTIAL_WALL_TIP = 'Reads use the credential wall. Landfall never changes your systems.';
/** Beside the Chat heading: the other half of the old intro. */
export const CHAT_TIP = "Nothing is sent without a person's approval.";

const STATUS_ITEMS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'connected', label: 'Connected' },
  { id: 'not-connected', label: 'Not connected' },
];

const STATE_TONE: Record<CardState, Tone> = {
  hidden: 'neutral',
  off: 'neutral',
  connected: 'success',
  failing: 'danger',
};

function CatalogCard({
  provider,
  state,
  selected,
  badge,
  onSelect,
  buttonRef,
}: {
  provider: Provider;
  state: CardState;
  selected: boolean;
  /** Unresolved notifications on this provider, shown as a count. */
  badge?: number;
  onSelect: () => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
}): React.ReactElement {
  const label = CARD_STATE_LABEL[state];
  return (
    <button
      type="button"
      ref={buttonRef}
      className={`integ-card${selected ? ' integ-card--selected' : ''}${state === 'hidden' ? ' integ-card--off' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <ProviderLogo id={provider.id} name={provider.name} />
      <span className="integ-name">{provider.name}</span>
      <span className="integ-card-end">
        {badge ? (
          <>
            <span aria-hidden="true">
              <Badge tone="warning" small title={`${badge} need attention`}>
                {badge}
              </Badge>
            </span>
            {/* The number alone says nothing to a screen reader, and a title is not read on a card. */}
            <span className="integ-sr">{`${badge} need attention`}</span>
          </>
        ) : null}
        {state === 'failing' && (
          <span className="integ-failing" aria-hidden="true">
            Failing
          </span>
        )}
        <Tooltip content={label}>
          <span className="integ-dot">
            <StatusDot tone={STATE_TONE[state]} />
          </span>
        </Tooltip>
        <span className="integ-sr">{label}</span>
      </span>
    </button>
  );
}

/** A source an administrator turned off: the card stays so the switch can turn it back on. */
function HiddenSourceDetail({ provider, isAdmin }: { provider: Provider; isAdmin: boolean }): React.ReactElement {
  return (
    <aside className="integ-detail" data-testid="hidden-source-detail">
      <div className="integ-detail-head">
        <ProviderLogo id={provider.id} name={provider.name} large />
        <div className="integ-detail-titles">
          <div className="integ-detail-name">{provider.name}</div>
          <div className="integ-detail-sub">Telemetry</div>
        </div>
      </div>
      <EmptyState
        compact
        title="Hidden from investigations"
        hint={isAdmin ? 'Turn it on above to connect it.' : 'An administrator can turn it on.'}
      />
      <SetupDocsLink docsPath={provider.docsPath} />
    </aside>
  );
}

export interface IntegrationsPanelProps {
  slug: string;
  /** A provider to open on load, for a link such as `?section=vendor-status`. */
  initialSelectedId?: string | null;
  /** Told when the person (not a link) changes which provider is open. */
  onSelectionChange?: (id: string | null) => void;
}

export function IntegrationsPanel({
  slug,
  initialSelectedId = null,
  onSelectionChange,
}: IntegrationsPanelProps): React.ReactElement {
  const market = useMarketplace(slug);
  const role = useMyRole(slug);
  // `GET /o/:slug/integrations` is an administrator route while the marketplace
  // listing and the vendor-status routes are member reads. A person whose role
  // is known to be below admin never asks for the provider list; one whose role
  // could not be read gets the member catalog if that read is refused (403).
  const knownMember = role.ready && role.role !== null && !role.isAdmin;
  const integrations = useIntegrations(slug, { enabled: !knownMember });
  const memberView = knownMember || (Boolean(integrations.error) && role.ready && !role.isAdmin);
  // A failed read waits for the role before it is called an error: it may be
  // the member's expected refusal.
  const awaitingRole = Boolean(integrations.error) && !role.ready;
  const { test, save, saving } = integrations;
  const providers = memberView ? memberProviders(market.listings) : integrations.providers;
  const isLoading = memberView ? market.isLoading : integrations.isLoading || awaitingRole;
  // specs/20261018-ui-overhaul (R6): nothing is selected until a provider is
  // chosen. The old `?? providers[0]` fallback opened a setup form nobody asked
  // for on every visit, and on a phone it covered the catalog.
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const [chosenByPerson, setChosenByPerson] = useState(false);
  const [filters, setFilters] = useState<CatalogFilters>(NO_FILTERS);
  const [rootRef, width] = useElementWidth<HTMLDivElement>(initialAreaWidth());
  const cards = useRef(new Map<string, HTMLButtonElement>());

  const docked = isDocked(width);
  const hasWatchCard = providers.some((p) => p.id === VENDOR_STATUS_ID);
  const attention = useVendorStatusMatches(slug, { enabled: hasWatchCard });
  const unresolved = attention.matches.length;

  if (integrations.error && !memberView && !awaitingRole) {
    return (
      <ApiErrorNotice
        error={integrations.error}
        fallback="Could not load your integrations."
        what="your integrations"
      />
    );
  }

  // A source turned off has no provider row; its card is built from its listing.
  const hidden = hiddenSourceProviders(providers, market.listings);
  const hiddenIds = new Set(hidden.map((p) => p.id));
  const catalog = [...providers, ...hidden];
  const selected = catalog.find((p) => p.id === selectedId) ?? null;
  const listing = selected ? market.listings.find((l) => l.id === selected.id) : undefined;
  const groups = catalogGroups(catalog, filters);
  const options = typeOptions(catalog);
  const typeLabel = options.find((o) => o.id === filters.type)?.label ?? 'All';

  const choose = (id: string | null): void => {
    setSelectedId(id);
    onSelectionChange?.(id);
  };
  const onSelect = (id: string): void => {
    setChosenByPerson(true);
    choose(selectedId === id ? null : id);
  };
  const onClose = (): void => {
    const was = selectedId;
    choose(null);
    // The drawer hands focus back itself; the dock leaves the card to do it.
    if (docked && was) window.setTimeout(() => cards.current.get(was)?.focus(), 0);
  };

  const detail = selected ? renderDetail(selected) : null;

  function renderDetail(p: Provider): React.ReactElement {
    if (hiddenIds.has(p.id)) return <HiddenSourceDetail provider={p} isAdmin={role.isAdmin} />;
    // Vendor Status Watch: public feeds, nothing to type; its own detail
    // (20261018-ui-overhaul, T058). Its inbox is member-level, so it comes
    // before the member check.
    if (p.id === VENDOR_STATUS_ID) return <VendorStatusDetail slug={slug} provider={p} />;
    // A member has no form to fill: the connect, test and save routes are admin-only.
    if (memberView) return <MemberProviderDetail provider={p} />;
    if (p.id === 'github') {
      // GitHub has no key/secret to type into the generic form: it's a real
      // GitHub-hosted install redirect (T013), so it gets its own detail pane
      // rather than the schema-driven ProviderDetail every other provider uses.
      return <GitHubConnection provider={p} slug={slug} />;
    }
    // Buzz: no credential is typed in, the bot identity is generated server-side,
    // so the pane shows the public key, the admission commands and the standing
    // approval (20260905-104436-buzz-acp-integration).
    if (p.id === 'buzz') return <BuzzConnection slug={slug} />;
    // Kubernetes and MySQL (20261003-020000-k8s-cluster-agent, -030000-mysql-signals):
    // no credential typed in; the pane names clusters, mints the agent token and
    // shows the install command once.
    if (p.id === 'kubernetes') return <KubernetesConnection slug={slug} />;
    if (p.id === 'mysql') return <KubernetesConnection slug={slug} kind="mysql" />;
    // AWS (604-aws-iam-onboarding): owns its keys/role picker and the guided
    // IAM-role wizard; ProviderDetail still renders AWS's keys-mode path.
    if (p.id === 'aws') {
      return (
        <AwsProviderDetail
          key={p.id}
          slug={slug}
          provider={p}
          onTest={(config) => test(p.id, config)}
          onSave={(config) => save(p.id, config)}
          saving={saving}
        />
      );
    }
    // Keyed by provider: the form holds typed values in its own state, and without a key React
    // reuses one instance when the person opens another provider, carrying one provider's typed
    // values into the next provider's fields.
    return (
      <ProviderDetail
        key={p.id}
        provider={p}
        onTest={(config) => test(p.id, config)}
        onSave={(config) => save(p.id, config)}
        saving={saving}
      />
    );
  }

  const host =
    selected && detail ? (
      <ProviderDetailHost
        provider={selected}
        docked={docked}
        onClose={onClose}
        focusOnOpen={chosenByPerson}
        use={
          listing ? (
            <UseInInvestigations
              key={listing.id}
              listing={listing}
              isAdmin={role.isAdmin}
              busy={market.busyId === listing.id}
              install={market.install}
              uninstall={market.uninstall}
            />
          ) : undefined
        }
      >
        {detail}
      </ProviderDetailHost>
    ) : null;

  return (
    <div ref={rootRef} className={`integ-root integ-root--embedded${docked ? ' integ-root--docked' : ''}`}>
      <div className="integ-toolbar">
        <input
          type="search"
          className="ds-input integ-search"
          placeholder="Search integrations"
          aria-label="Search integrations"
          value={filters.query}
          onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
        />
        <Tabs
          variant="segmented"
          aria-label="Status"
          items={STATUS_ITEMS}
          value={filters.status}
          onChange={(id) => setFilters((f) => ({ ...f, status: id as StatusFilter }))}
        />
        <Menu
          label="Filter by type"
          triggerLabel={`Type: ${typeLabel}`}
          triggerClassName="ds-btn ds-btn--outline integ-type"
          items={[
            { id: 'all', label: 'All types', onSelect: () => setFilters((f) => ({ ...f, type: 'all' })) },
            ...options.map((o) => ({
              id: o.id,
              label: o.label,
              onSelect: () => setFilters((f) => ({ ...f, type: o.id })),
            })),
          ]}
        >
          <span>Type: {typeLabel}</span>
          <span aria-hidden="true"> ▾</span>
        </Menu>
        {!isLoading && (
          <span className="integ-count">
            <b>{connectedCount(providers)} connected</b>
            <InfoTip label="About integrations" side="bottom">
              {CREDENTIAL_WALL_TIP}
            </InfoTip>
          </span>
        )}
      </div>

      <div className="integ-body">
        <div className="integ-catalog">
          {isLoading ? (
            <SkeletonLines count={4} />
          ) : catalog.length === 0 ? (
            <EmptyState title="No integrations available" />
          ) : groups.length === 0 ? (
            <EmptyState
              title="No integrations match"
              hint="Try a different search, or clear the filters."
              action={
                filtersActive(filters) ? (
                  <Button variant="outline" small onClick={() => setFilters(NO_FILTERS)}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            // Feature 20260818 (US1): grouped by capability shape, not by "data
            // source vs trigger" (no Capability value means "can open an
            // incident"; see integrationGroups.ts), so an admin can tell at a
            // glance what each connected system is for.
            groups.map((group) => (
              <div key={group.key} className="integ-group">
                <div className="integ-label-row">
                  <h2 className="integ-group-label">{group.label}</h2>
                  {group.key === 'chat' && <InfoTip label="About chat integrations">{CHAT_TIP}</InfoTip>}
                </div>
                <div className="integ-grid">
                  {group.providers.map((p) => (
                    <CatalogCard
                      key={p.id}
                      provider={p}
                      state={cardState(p, hiddenIds.has(p.id))}
                      selected={selected?.id === p.id}
                      badge={p.id === VENDOR_STATUS_ID ? unresolved : undefined}
                      onSelect={() => onSelect(p.id)}
                      buttonRef={(el) => {
                        if (el) cards.current.set(p.id, el);
                        else cards.current.delete(p.id);
                      }}
                    />
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
        {docked && host}
      </div>
      {!docked && host}
    </div>
  );
}
