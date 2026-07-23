// OrgDashboard — the org one-stop-shop home (feature 019a). Lands the user on an
// org overview (not a single incident) with operational metrics up top and tab nav.
// Built to the in-project design palette (via --dash-* tokens) with OS-inherited
// light/dark theming + a toggle. The Overview tab consumes the read-only
// GET /o/:slug/metrics projection (feature 019b). Other tabs link to their surfaces.
import { useEffect, useState } from 'react';
import { API_BASE, getAccessToken } from '../api';
import { effectiveTheme, toggleTheme } from '../theme/theme';

interface OrgMetrics {
  totalIncidents: number;
  openIncidents: number;
  resolvedIncidents: number;
  mttaMs: number | null;
  mttrMs: number | null;
  bySeverity: Record<string, number>;
  byStatus: Record<string, number>;
}

interface ProviderStatus {
  id: string;
  name: string;
  configured?: boolean;
  lastHealthStatus?: 'connected' | 'failed' | null;
  healthFreshness?: 'never' | 'fresh' | 'stale';
}

interface IncidentView {
  id: string;
  createdAt: string;
  title: string | null;
  status: string | null;
  severity: string | null;
}

type Tab = 'overview' | 'incidents' | 'postmortems' | 'integrations' | 'settings';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'incidents', label: 'Incidents & War Rooms' },
  { id: 'postmortems', label: 'Postmortems' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'settings', label: 'Settings' },
];

/** ms → compact human duration ("—" when null). */
function fmtDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return '<1s';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

export function OrgDashboard({ slug }: { slug: string }): React.ReactElement {
  const [tab, setTab] = useState<Tab>('overview');
  const [metrics, setMetrics] = useState<OrgMetrics | null>(null);
  const [incidents, setIncidents] = useState<IncidentView[] | null>(null);
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setThemeState] = useState<'light' | 'dark'>(effectiveTheme());
  const token = getAccessToken();

  useEffect(() => {
    let live = true;
    void (async () => {
      setLoading(true);
      try {
        const r = await fetch(`${API_BASE}/o/${slug}/metrics`, { headers: { authorization: `Bearer ${token ?? ''}` } });
        if (!live) return;
        if (r.ok) { setMetrics((await r.json()) as OrgMetrics); setError(null); }
        else setError(`Failed to load metrics (HTTP ${r.status})`);
      } catch (e) {
        if (live) setError((e as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [slug, token]);

  // Load the incident list lazily the first time the explorer tab is opened.
  useEffect(() => {
    if (tab !== 'incidents' || incidents !== null) return;
    let live = true;
    void (async () => {
      try {
        const r = await fetch(`${API_BASE}/o/${slug}/incidents`, { headers: { authorization: `Bearer ${token ?? ''}` } });
        if (live && r.ok) setIncidents((await r.json()) as IncidentView[]);
        else if (live) setIncidents([]);
      } catch {
        if (live) setIncidents([]);
      }
    })();
    return () => { live = false; };
  }, [tab, incidents, slug, token]);

  // Load the integrations summary lazily when the Integrations tab opens.
  useEffect(() => {
    if (tab !== 'integrations' || providers !== null) return;
    let live = true;
    void (async () => {
      try {
        const r = await fetch(`${API_BASE}/o/${slug}/integrations`, { headers: { authorization: `Bearer ${token ?? ''}` } });
        if (live && r.ok) setProviders(((await r.json()) as { providers: ProviderStatus[] }).providers ?? []);
        else if (live) setProviders([]);
      } catch {
        if (live) setProviders([]);
      }
    })();
    return () => { live = false; };
  }, [tab, providers, slug, token]);

  const card = (label: string, value: string, tone?: 'good' | 'warn' | 'crit') => (
    <div style={{ background: 'var(--dash-surface)', border: '1px solid var(--dash-border)', borderRadius: 14, padding: '16px 18px', minWidth: 150, flex: '1 1 150px' }}>
      <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--dash-muted)' }}>{label}</div>
      <div style={{ fontSize: 30, fontWeight: 800, marginTop: 6, color: tone ? `var(--dash-${tone})` : 'var(--dash-text)', fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    </div>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, overflowY: 'auto', background: 'var(--dash-bg)', color: 'var(--dash-text)', fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 22px', borderBottom: '1px solid var(--dash-border)', background: 'var(--dash-surface)', position: 'sticky', top: 0, zIndex: 2 }}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>Landfall<span style={{ color: 'var(--dash-accent)' }}>.</span></div>
        <div style={{ fontWeight: 600, color: 'var(--dash-muted)' }}>{slug}</div>
        <button
          onClick={() => setThemeState(toggleTheme())}
          aria-label="Toggle light/dark theme"
          style={{ marginLeft: 'auto', font: '600 13px sans-serif', color: 'var(--dash-text)', background: 'transparent', border: '1px solid var(--dash-border)', borderRadius: 999, padding: '6px 14px', cursor: 'pointer' }}
        >
          {theme === 'dark' ? '☀︎ Light' : '☾ Dark'}
        </button>
      </header>

      <nav style={{ display: 'flex', gap: 4, padding: '0 22px', borderBottom: '1px solid var(--dash-border)', background: 'var(--dash-surface)', overflowX: 'auto' }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{ font: '600 13px sans-serif', color: tab === t.id ? 'var(--dash-accent)' : 'var(--dash-muted)', background: 'transparent', border: 'none', borderBottom: `2px solid ${tab === t.id ? 'var(--dash-accent)' : 'transparent'}`, padding: '12px 12px', cursor: 'pointer', whiteSpace: 'nowrap' }}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main style={{ maxWidth: 980, margin: '0 auto', padding: 22 }}>
        {tab === 'overview' && (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 14px' }}>Operational overview</h1>
            {loading && <div style={{ color: 'var(--dash-muted)' }}>Loading metrics…</div>}
            {error && <div style={{ color: 'var(--dash-crit)' }}>{error}</div>}
            {metrics && (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                  {card('MTTR', fmtDuration(metrics.mttrMs))}
                  {card('MTTA', fmtDuration(metrics.mttaMs))}
                  {card('Open', String(metrics.openIncidents), metrics.openIncidents > 0 ? 'warn' : undefined)}
                  {card('Resolved', String(metrics.resolvedIncidents), 'good')}
                  {card('Total', String(metrics.totalIncidents))}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 16 }}>
                  <div style={{ background: 'var(--dash-surface)', border: '1px solid var(--dash-border)', borderRadius: 14, padding: '14px 18px', flex: '1 1 280px' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--dash-muted)', marginBottom: 8 }}>By severity</div>
                    {Object.keys(metrics.bySeverity).length === 0 ? <div style={{ color: 'var(--dash-muted)' }}>—</div> :
                      Object.entries(metrics.bySeverity).map(([k, v]) => (
                        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', fontSize: 14 }}><span>{k}</span><span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{v}</span></div>
                      ))}
                  </div>
                  <div style={{ background: 'var(--dash-surface)', border: '1px solid var(--dash-border)', borderRadius: 14, padding: '14px 18px', flex: '1 1 280px' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--dash-muted)', marginBottom: 8 }}>By status</div>
                    {Object.keys(metrics.byStatus).length === 0 ? <div style={{ color: 'var(--dash-muted)' }}>—</div> :
                      Object.entries(metrics.byStatus).map(([k, v]) => (
                        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', fontSize: 14 }}><span>{k}</span><span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{v}</span></div>
                      ))}
                  </div>
                </div>
              </>
            )}
          </>
        )}
        {tab === 'integrations' && (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 6px' }}>Integrations</h1>
            <p style={{ color: 'var(--dash-muted)', marginTop: 0 }}>Configure and health-check your third-party integrations. Credentials can expire — re-check stale ones.</p>
            <a href={`?integrations=1&slug=${encodeURIComponent(slug)}`} style={{ font: '600 13px sans-serif', color: '#fff', background: 'var(--dash-accent)', border: 'none', borderRadius: 999, padding: '8px 18px', textDecoration: 'none', display: 'inline-block', marginBottom: 16 }}>Open Integrations</a>
            {providers === null && <div style={{ color: 'var(--dash-muted)' }}>Loading…</div>}
            {(() => {
              const configured = (providers ?? []).filter((p) => p.configured);
              if (providers !== null && configured.length === 0) return <div style={{ color: 'var(--dash-muted)' }}>No integrations configured yet.</div>;
              return configured.map((p) => {
                const tone = p.lastHealthStatus === 'connected' ? 'good' : p.lastHealthStatus === 'failed' ? 'crit' : 'muted';
                const label = p.healthFreshness === 'never' ? 'never checked' : p.healthFreshness === 'stale' ? 'stale — re-check' : p.lastHealthStatus === 'connected' ? 'healthy' : 'failed';
                return (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--dash-surface)', border: '1px solid var(--dash-border)', borderRadius: 12, padding: '12px 16px', marginBottom: 8 }}>
                    <span style={{ fontWeight: 700, flex: 1 }}>{p.name}</span>
                    {p.healthFreshness === 'stale' && <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--dash-warn)' }}>⚠ stale</span>}
                    <span style={{ fontSize: 12, fontWeight: 700, color: `var(--dash-${tone})` }}>{label}</span>
                    <a href={`?integrations=1&slug=${encodeURIComponent(slug)}`} style={{ fontSize: 12, fontWeight: 600, color: 'var(--dash-accent)', textDecoration: 'none' }}>Re-check →</a>
                  </div>
                );
              });
            })()}
          </>
        )}
        {tab === 'incidents' && (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 14px' }}>Incidents &amp; war rooms</h1>
            {incidents === null && <div style={{ color: 'var(--dash-muted)' }}>Loading…</div>}
            {incidents !== null && incidents.length === 0 && <div style={{ color: 'var(--dash-muted)' }}>No incidents yet.</div>}
            {incidents !== null && incidents.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {incidents.map((inc) => (
                  <a
                    key={inc.id}
                    href={`?warroom=1&slug=${encodeURIComponent(slug)}&incident=${encodeURIComponent(inc.id)}`}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--dash-surface)', border: '1px solid var(--dash-border)', borderRadius: 12, padding: '12px 16px', textDecoration: 'none', color: 'var(--dash-text)' }}
                  >
                    <span style={{ fontWeight: 700, flex: 1 }}>{inc.title ?? 'Untitled incident'}</span>
                    {inc.severity && <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--dash-accent)', background: 'var(--dash-accent-dim)', borderRadius: 999, padding: '2px 9px' }}>{inc.severity}</span>}
                    <span style={{ fontSize: 12, fontWeight: 600, color: inc.status && /resolv|closed|mitigat|recover/i.test(inc.status) ? 'var(--dash-good)' : 'var(--dash-warn)' }}>{inc.status ?? 'open'}</span>
                    <span style={{ fontSize: 12, color: 'var(--dash-muted)', fontVariantNumeric: 'tabular-nums' }}>{new Date(inc.createdAt).toLocaleDateString()}</span>
                  </a>
                ))}
              </div>
            )}
          </>
        )}
        {tab === 'postmortems' && <p style={{ color: 'var(--dash-muted)' }}>Postmortems — coming soon.</p>}
        {tab === 'settings' && <p style={{ color: 'var(--dash-muted)' }}>Organization settings.</p>}
      </main>
    </div>
  );
}
