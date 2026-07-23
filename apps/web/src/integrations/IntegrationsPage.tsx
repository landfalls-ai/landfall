// IntegrationsPage — the Integrations settings surface (feature 018b/UI). Lists
// providers from the framework (GET /o/:slug/integrations), renders a config wizard
// from each provider's declared configSchema, and runs the health check
// (POST .../:id/health-check) showing connected ✓ (approve) / failed ✗ (deny). The
// user enters real credentials here; secrets are password inputs. Config
// persistence (secrets→vault) is a later increment — this validates before saving.
import { useEffect, useState } from 'react';
import { API_BASE, getAccessToken } from '../api';

interface ConfigField { key: string; label: string; type: 'text' | 'secret' | 'url' | 'select'; required?: boolean; help?: string; options?: string[] }
interface Provider { id: string; name: string; capabilities: string[]; configSchema: { fields: ConfigField[] }; configured?: boolean; secretKeys?: string[]; nonSecrets?: Record<string, string> }
interface Health { ok: boolean; status: 'connected' | 'failed'; detail?: string }

const CAP_LABEL: Record<string, string> = { paging: 'Paging', chat: 'Chat', telemetry: 'Telemetry', cloud: 'Cloud' };

export function IntegrationsPage({ slug }: { slug: string }): React.ReactElement {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [values, setValues] = useState<Record<string, Record<string, string>>>({});
  const [health, setHealth] = useState<Record<string, Health & { testing?: boolean }>>({});
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const token = getAccessToken();

  const load = async () => {
    try {
      const r = await fetch(`${API_BASE}/o/${slug}/integrations`, { headers: { authorization: `Bearer ${token ?? ''}` } });
      if (r.ok) setProviders(((await r.json()) as { providers: Provider[] }).providers ?? []);
    } catch { /* ignore */ }
  };

  useEffect(() => { void load(); }, [slug, token]);

  const setField = (id: string, key: string, v: string) => setValues((s) => ({ ...s, [id]: { ...(s[id] ?? {}), [key]: v } }));

  const test = async (p: Provider) => {
    setHealth((s) => ({ ...s, [p.id]: { ok: false, status: 'failed', testing: true } }));
    try {
      const r = await fetch(`${API_BASE}/o/${slug}/integrations/${p.id}/health-check`, {
        method: 'POST', headers: { authorization: `Bearer ${token ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify({ config: values[p.id] ?? {} }),
      });
      const h = (await r.json()) as Health;
      setHealth((s) => ({ ...s, [p.id]: { ...h, testing: false } }));
    } catch (e) {
      setHealth((s) => ({ ...s, [p.id]: { ok: false, status: 'failed', detail: (e as Error).message, testing: false } }));
    }
  };

  const save = async (p: Provider) => {
    setSaved((s) => ({ ...s, [p.id]: false }));
    try {
      const r = await fetch(`${API_BASE}/o/${slug}/integrations/${p.id}/configure`, {
        method: 'POST', headers: { authorization: `Bearer ${token ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify({ config: values[p.id] ?? {} }),
      });
      if (r.ok) { setSaved((s) => ({ ...s, [p.id]: true })); await load(); }
      else { const e = (await r.json().catch(() => ({}))) as { message?: string }; setHealth((s) => ({ ...s, [p.id]: { ok: false, status: 'failed', detail: e.message ?? 'save failed' } })); }
    } catch (e) {
      setHealth((s) => ({ ...s, [p.id]: { ok: false, status: 'failed', detail: (e as Error).message } }));
    }
  };

  const input = (p: Provider, f: ConfigField) => {
    const val = values[p.id]?.[f.key] ?? '';
    const common = { value: val, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setField(p.id, f.key, e.target.value), style: { width: '100%', padding: '6px 9px', borderRadius: 8, border: '1px solid #D5D6DD', fontSize: 13 } };
    if (f.type === 'select') return <select {...common}><option value="">—</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>;
    return <input type={f.type === 'secret' ? 'password' : 'text'} placeholder={f.help} {...common} />;
  };

  return (
    <div style={{ position: 'fixed', inset: 0, overflowY: 'auto', background: '#F5F6FA', color: '#22232A', fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderBottom: '1px solid rgba(0,0,0,.08)', background: '#fff' }}>
        <div style={{ fontWeight: 800, fontSize: 17 }}>Landfall<span style={{ color: '#2D40CA' }}>.</span></div>
        <div style={{ fontWeight: 600 }}>Integrations</div>
        <div style={{ marginLeft: 'auto', fontSize: 12, color: '#6A6D82' }}>{slug}</div>
      </header>
      <div style={{ maxWidth: 820, margin: '0 auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {providers.length === 0 && <div style={{ color: '#6A6D82', textAlign: 'center', marginTop: 40 }}>No integrations available.</div>}
        {providers.map((p) => {
          const h = health[p.id];
          return (
            <div key={p.id} style={{ background: '#fff', border: '1px solid rgba(0,0,0,.08)', borderRadius: 14, padding: '15px 18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{p.name}</div>
                {p.capabilities.map((c) => <span key={c} style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#2D40CA', background: 'rgba(45,64,202,.07)', border: '1px solid rgba(45,64,202,.28)', borderRadius: 999, padding: '1px 8px' }}>{CAP_LABEL[c] ?? c}</span>)}
                <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
                  {(p.configured || saved[p.id]) && <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: '#15803D', background: 'rgba(21,128,61,.09)', border: '1px solid rgba(21,128,61,.3)', borderRadius: 999, padding: '1px 8px' }}>Configured</span>}
                  {h && !h.testing && <span style={{ fontSize: 12, fontWeight: 700, color: h.status === 'connected' ? '#15803D' : '#DD0C00' }}>{h.status === 'connected' ? '✓ connected' : '✗ failed'}</span>}
                  {h?.testing && <span style={{ fontSize: 12, color: '#6A6D82' }}>testing…</span>}
                </div>
              </div>
              <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
                {p.configSchema.fields.map((f) => (
                  <label key={f.key} style={{ display: 'grid', gap: 4 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: '#505362' }}>{f.label}{f.required ? ' *' : ''}</span>
                    {input(p, f)}
                  </label>
                ))}
              </div>
              {h && !h.testing && h.detail && <div style={{ marginTop: 8, fontSize: 12, color: h.status === 'connected' ? '#15803D' : '#DD0C00' }}>{h.detail}</div>}
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button onClick={() => void test(p)} style={{ font: '600 13px sans-serif', color: '#2D40CA', background: 'transparent', border: '1px solid rgba(45,64,202,.4)', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>Test connection</button>
                <button onClick={() => void save(p)} style={{ font: '600 13px sans-serif', color: '#fff', background: '#2D40CA', border: 'none', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>Save integration</button>
              </div>
              <div style={{ fontSize: 11, color: '#6A6D82', marginTop: 8 }}>Test validates live against the provider (approve on ✓); Save persists the config (secrets to the vault). Secret values are never displayed back.</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
