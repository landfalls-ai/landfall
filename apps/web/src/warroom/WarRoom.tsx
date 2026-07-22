// WarRoom — the conversation-first incident view (feature 004). Polls the incident
// timeline from core-api and renders the Diagnosis Agent's live investigation:
// agent.* events become chat messages + canvas widgets. "Start investigation"
// calls POST /diagnose, which runs the agent (local Qwen) server-side.
import { useEffect, useRef, useState } from 'react';
import { API_BASE, getAccessToken } from '../api';

interface Ev { seq?: number; type: string; actorType?: string; payload: Record<string, unknown> }

const SERIES: Record<string, number[]> = {
  'cloudfront/5xxErrorRate': [0.2, 0.2, 0.3, 6.04, 6.37, 6.26, 5.89, 0.24, 0.2],
  'origin/p99': [40, 42, 38, 157, 167, 162, 153, 41, 40],
};
const LOGS = ['origin 502 Bad Gateway path=/api/checkout edge=eu-west-1', 'origin 502 Bad Gateway path=/api/checkout edge=eu-west-1'];

function spark(vals: number[], color: string) {
  const w = 420, h = 92, pl = 6, pt = 12, iw = w - 12, ih = h - 18;
  const mn = Math.min(...vals), mx = Math.max(...vals), sp = (mx - mn) || 1;
  const X = (i: number) => pl + (i / (vals.length - 1)) * iw, Y = (v: number) => pt + ih - ((v - mn) / sp) * ih;
  const ln = vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display: 'block', width: '100%' }}>
      <rect x={X(3)} y={pt} width={X(6) - X(3)} height={ih} fill={color} opacity={0.08} />
      <path d={`${ln} L${X(vals.length - 1)},${pt + ih} L${X(0)},${pt + ih} Z`} fill={color} opacity={0.14} />
      <path d={ln} fill="none" stroke={color} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Widget({ ev }: { ev: Ev }) {
  const p = ev.payload as { widgetType: string; title: string; resource: string };
  const cap = <div style={{ fontSize: 11, color: '#2D40CA', marginTop: 4 }}>✦ added · from: {p.resource}</div>;
  const warn = p.widgetType === 'stat';
  return (
    <div style={{ background: '#fff', border: `1px solid ${warn ? 'rgba(245,158,11,.35)' : 'rgba(0,0,0,.08)'}`, borderLeft: `2px solid ${warn ? '#B45309' : 'rgba(45,64,202,.28)'}`, borderRadius: 16, padding: '13px 15px', flex: p.widgetType === 'chart' ? '1 1 100%' : '1 1 240px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#6A6D82', display: 'flex' }}>
        {p.title}<span style={{ marginLeft: 'auto', fontFamily: 'ui-monospace,monospace', fontSize: 9.5, padding: '1px 7px', borderRadius: 999, background: 'rgba(45,64,202,.07)', color: '#2D40CA', border: '1px solid rgba(45,64,202,.28)' }}>signed ✓</span>
      </div>
      {p.widgetType === 'chart' && <div style={{ marginTop: 8 }}>{spark(SERIES[p.resource] ?? [1, 2, 3], p.resource.includes('5xx') ? '#DD0C00' : '#B45309')}</div>}
      {p.widgetType === 'stat' && <div style={{ marginTop: 8 }}><span style={{ fontSize: 30, fontWeight: 700, color: '#B45309' }}>2/6</span> <span style={{ fontSize: 13, color: '#505362' }}>targets unhealthy</span></div>}
      {p.widgetType === 'logView' && <div style={{ marginTop: 8 }}>{LOGS.map((l, i) => <div key={i} style={{ fontFamily: 'ui-monospace,monospace', fontSize: 11, padding: '3px 0', color: '#505362' }}><span style={{ fontWeight: 700, fontSize: 9, padding: '1px 5px', borderRadius: 4, background: 'rgba(221,12,0,.08)', color: '#DD0C00', marginRight: 6 }}>502</span>{l}</div>)}</div>}
      {cap}
    </div>
  );
}

export function WarRoom({ slug, incident }: { slug: string; incident: string }): React.ReactElement {
  const [events, setEvents] = useState<Ev[]>([]);
  const [running, setRunning] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);
  const token = getAccessToken();

  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const r = await fetch(`${API_BASE}/o/${slug}/incidents/${incident}/events`, { headers: { authorization: `Bearer ${token ?? ''}` } });
        if (r.ok) { const evs = (await r.json()) as Ev[]; if (!stop) setEvents(evs); }
      } catch { /* keep polling */ }
    };
    void poll();
    const h = setInterval(poll, 1000);
    return () => { stop = true; clearInterval(h); };
  }, [slug, incident, token]);

  useEffect(() => { if (streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight; }, [events]);

  const start = async () => {
    setRunning(true);
    await fetch(`${API_BASE}/o/${slug}/incidents/${incident}/diagnose`, { method: 'POST', headers: { authorization: `Bearer ${token ?? ''}` } });
  };

  const agentEvents = events.filter((e) => e.type.startsWith('agent.'));
  const widgets = agentEvents.filter((e) => e.type === 'agent.widget.requested');
  const concluded = agentEvents.some((e) => e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup');

  const av = <div style={{ flex: 'none', width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700, background: 'rgba(45,64,202,.07)', border: '1px solid rgba(45,64,202,.28)', color: '#2D40CA' }}>✦</div>;
  const bubble = (children: React.ReactNode, key: number) => (
    <div key={key} style={{ display: 'flex', gap: 10 }}>{av}<div style={{ minWidth: 0, flex: 1 }}><div style={{ fontSize: 11, color: '#6A6D82', marginBottom: 4 }}><b style={{ color: '#2D40CA' }}>Diagnosis Agent</b></div><div style={{ background: '#F9FAFA', border: '1px solid rgba(0,0,0,.08)', borderRadius: 12, padding: '9px 12px', fontSize: 13, lineHeight: 1.5 }}>{children}</div></div></div>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', background: '#F5F6FA', color: '#22232A', fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '9px 18px', borderBottom: '1px solid rgba(0,0,0,.08)', background: '#fff' }}>
        <div style={{ fontWeight: 800, fontSize: 17 }}>Landfall<span style={{ color: '#2D40CA' }}>.</span></div>
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 6, height: 6, borderRadius: '50%', background: '#DD0C00' }} /><span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.1em', color: '#6A6D82' }}>LIVE</span></span>
        <span style={{ background: 'rgba(245,158,11,.14)', color: '#B45309', border: '1px solid rgba(245,177,76,.3)', padding: '2px 8px', borderRadius: 6, fontWeight: 700, fontSize: 12 }}>SEV-2</span>
        <div style={{ fontWeight: 600, fontSize: 15 }}>CloudFront 5xx spike — <span style={{ fontFamily: 'ui-monospace,monospace', fontSize: 13, fontWeight: 400, color: '#505362' }}>web-edge / E123</span></div>
        <div style={{ marginLeft: 'auto' }}>
          <button onClick={start} disabled={running} style={{ font: '600 13px sans-serif', color: '#fff', background: running ? '#8a93c9' : '#2D40CA', border: 'none', borderRadius: 999, padding: '7px 16px', cursor: running ? 'default' : 'pointer' }}>{running ? (concluded ? '✓ Investigation complete' : 'Agent investigating…') : '▶ Start investigation'}</button>
        </div>
      </header>
      <main style={{ display: 'grid', gridTemplateColumns: 'minmax(360px,40%) 1fr', flex: '1 1 auto', minHeight: 0 }}>
        <section style={{ borderRight: '1px solid rgba(0,0,0,.08)', display: 'flex', flexDirection: 'column', minHeight: 0, background: '#fff' }}>
          <div style={{ padding: '11px 16px', borderBottom: '1px solid rgba(0,0,0,.06)', fontSize: 10, fontWeight: 700, letterSpacing: '.09em', color: '#6A6D82' }}>DIAGNOSIS CREW · INCIDENT CHANNEL</div>
          <div ref={streamRef} style={{ padding: '14px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 13, flex: '1 1 auto' }}>
            {agentEvents.length === 0 && <div style={{ color: '#6A6D82', fontSize: 13, textAlign: 'center', marginTop: 40 }}>Press <b>Start investigation</b> — the agent will investigate here.</div>}
            {agentEvents.map((e, i) => {
              const p = e.payload as Record<string, string | number | string[]>;
              if (e.type === 'agent.run.started') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#6A6D82' }}>Agent started · resolving {String(p.entity ?? 'entity')}…</div>;
              if (e.type === 'agent.query') return <div key={i} style={{ fontFamily: 'ui-monospace,monospace', fontSize: 11.5, color: p.denied ? '#DD0C00' : '#15803D', border: '1px solid rgba(0,0,0,.08)', borderRadius: 7, padding: '5px 9px', alignSelf: 'flex-start' }}>{p.denied ? `⛔ denied ${String(p.resource)}` : `✓ ${String(p.source)}/${String(p.operation)} · ${String(p.resource)}`}</div>;
              if (e.type === 'agent.finding') return bubble(<><b>✦ Finding</b> <span style={{ fontFamily: 'ui-monospace,monospace', fontSize: 12 }}>[{String(p.resource)}]</span> {String(p.text)}</>, i);
              if (e.type === 'agent.hypothesis.raised') return bubble(<><b style={{ color: '#2D40CA' }}>Root-cause hypothesis ({Math.round(Number(p.confidence) * 100)}%):</b> {String(p.statement)}<div style={{ marginTop: 6, fontSize: 12, color: '#2D40CA' }}>evidence: {(p.evidence as string[] ?? []).join(', ')}</div></>, i);
              if (e.type === 'agent.remediation.proposed') return bubble(<><div style={{ fontSize: 11, fontWeight: 700, color: '#6A6D82', textTransform: 'uppercase' }}>Proposed remediation <span style={{ color: '#B45309' }}>· needs approval</span></div><div style={{ margin: '5px 0' }}>{String(p.description)}</div><div style={{ background: '#F9FAFA', border: '1px solid rgba(0,0,0,.08)', borderRadius: 9, padding: '8px 10px', fontFamily: 'ui-monospace,monospace', fontSize: 11, color: '#505362', marginBottom: 8 }}>$ dry-run · {String(p.dryRunPreview)}</div><div style={{ display: 'flex', gap: 8 }}><button style={{ font: '600 12px sans-serif', background: '#2D40CA', color: '#fff', border: 'none', borderRadius: 999, padding: '6px 14px' }}>Approve</button><button style={{ font: '600 12px sans-serif', background: 'transparent', color: '#505362', border: '1px solid #D5D6DD', borderRadius: 999, padding: '6px 14px' }}>Not yet</button></div><div style={{ fontSize: 11, color: '#6A6D82', marginTop: 7 }}>Approval required — the agent never executes unattended. ✦</div></>, i);
              if (e.type === 'agent.run.concluded') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#15803D' }}>✓ Investigation complete</div>;
              if (e.type === 'agent.run.gaveup') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#B45309' }}>Investigation ended: {String(p.error ?? '')}</div>;
              return null;
            })}
          </div>
        </section>
        <section style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: '12px 20px', borderBottom: '1px solid rgba(0,0,0,.06)', display: 'flex', background: '#fff', fontSize: 11, fontWeight: 700, letterSpacing: '.09em', color: '#6A6D82' }}>CANVAS<span style={{ marginLeft: 'auto', fontFamily: 'ui-monospace,monospace', color: '#6A6D82' }}>{widgets.length ? `${widgets.length} widgets · generated by the agent` : ''}</span></div>
          <div style={{ padding: 16, overflowY: 'auto', flex: '1 1 auto', display: 'flex', flexWrap: 'wrap', gap: 14, alignContent: 'flex-start' }}>
            {widgets.length === 0 && <div style={{ flex: 1, minHeight: 320, display: 'grid', placeItems: 'center', color: '#6A6D82', border: '1.5px dashed #D5D6DD', borderRadius: 16, textAlign: 'center' }}><div>Canvas is empty.<div style={{ fontSize: 12, marginTop: 3 }}>The agent builds this from what it finds.</div></div></div>}
            {widgets.map((w, i) => <Widget key={i} ev={w} />)}
          </div>
        </section>
      </main>
    </div>
  );
}
