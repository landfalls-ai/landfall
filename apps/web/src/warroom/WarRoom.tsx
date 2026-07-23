// WarRoom — the conversation-first incident view (feature 004). Polls the incident
// timeline from core-api and renders the Diagnosis Agent's live investigation:
// agent.* events become chat messages + canvas widgets. "Start investigation"
// calls POST /diagnose, which runs the agent (local Qwen) server-side.
import { useEffect, useRef, useState } from 'react';
import { API_BASE, getAccessToken } from '../api';
import { VoicePanel } from './VoicePanel';

interface Ev { seq?: number; type: string; actorType?: string; payload: Record<string, unknown> }

// A widget projected from the agent.widget.* lifecycle events (feature 005). Its
// data is the REAL executed output of the signed module (resolved through the
// credential wall), carried on the timeline with provenance — never hand-authored.
type WStatus = 'pending' | 'rendered' | 'no-data' | 'failed';
interface ProjWidget {
  widgetId: string;
  type: string;
  title: string;
  resource?: string;
  moduleId?: string;
  status: WStatus;
  data?: Record<string, unknown> | null;
  error?: string;
  provenance?: Record<string, unknown>;
}

/** Fold the ordered agent.widget.* events into the current per-widget state. */
function projectWidgets(events: Ev[]): ProjWidget[] {
  const map = new Map<string, ProjWidget>();
  for (const e of events) {
    if (!e.type.startsWith('agent.widget.')) continue;
    const p = e.payload as Record<string, unknown>;
    const id = String(p.widgetId ?? '');
    if (!id) continue;
    const w: ProjWidget = map.get(id) ?? { widgetId: id, type: 'chart', title: id, status: 'pending' };
    switch (e.type) {
      case 'agent.widget.requested':
        w.title = String(p.title ?? w.title); w.type = String(p.widgetType ?? w.type); w.resource = p.resource as string; break;
      case 'agent.widget.codegen':
        w.type = String(p.type ?? w.type); break;
      case 'agent.widget.validated':
        w.moduleId = String(p.moduleId ?? ''); w.type = String(p.type ?? w.type); break;
      case 'agent.widget.executed':
        w.type = String(p.type ?? w.type);
        w.provenance = p.provenance as Record<string, unknown>;
        w.status = p.status === 'no-data' ? 'no-data' : 'rendered';
        w.data = (p.data as Record<string, unknown> | null) ?? null; break;
      case 'agent.widget.failed':
        w.status = 'failed'; w.error = String(p.error ?? 'widget failed'); break;
      default: break; // validated/signed/rendered/refreshed keep prior state
    }
    map.set(id, w);
  }
  return [...map.values()];
}

function chartValues(data: Record<string, unknown> | null | undefined): number[] {
  const series = (data as { series?: Array<{ points?: Array<{ v?: unknown }> }> } | null | undefined)?.series;
  const pts = series?.[0]?.points;
  return Array.isArray(pts) ? pts.map((pt) => Number(pt.v)) : [];
}

function spark(vals: number[], color: string) {
  if (vals.length < 2) return <div style={{ fontSize: 12, color: '#6A6D82' }}>{vals.length === 1 ? vals[0] : '—'}</div>;
  const w = 420, h = 92, pl = 6, pt = 12, iw = w - 12, ih = h - 18;
  const mn = Math.min(...vals), mx = Math.max(...vals), sp = (mx - mn) || 1;
  const X = (i: number) => pl + (i / (vals.length - 1)) * iw, Y = (v: number) => pt + ih - ((v - mn) / sp) * ih;
  const ln = vals.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display: 'block', width: '100%' }}>
      <path d={`${ln} L${X(vals.length - 1)},${pt + ih} L${X(0)},${pt + ih} Z`} fill={color} opacity={0.14} />
      <path d={ln} fill="none" stroke={color} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function badge(w: ProjWidget) {
  const map: Record<WStatus, { t: string; c: string; bg: string; bd: string }> = {
    pending: { t: 'building…', c: '#6A6D82', bg: 'rgba(0,0,0,.04)', bd: 'rgba(0,0,0,.12)' },
    rendered: { t: 'signed ✓ · live', c: '#2D40CA', bg: 'rgba(45,64,202,.07)', bd: 'rgba(45,64,202,.28)' },
    'no-data': { t: 'no data', c: '#6A6D82', bg: 'rgba(0,0,0,.04)', bd: 'rgba(0,0,0,.12)' },
    failed: { t: 'failed', c: '#DD0C00', bg: 'rgba(221,12,0,.07)', bd: 'rgba(221,12,0,.28)' },
  };
  const s = map[w.status];
  return <span style={{ marginLeft: 'auto', fontFamily: 'ui-monospace,monospace', fontSize: 9.5, padding: '1px 7px', borderRadius: 999, background: s.bg, color: s.c, border: `1px solid ${s.bd}` }}>{s.t}</span>;
}

function Widget({ w }: { w: ProjWidget }) {
  const isChart = w.type === 'chart';
  const failed = w.status === 'failed';
  const color = (w.resource ?? '').includes('5xx') ? '#DD0C00' : '#B45309';
  const lines = ((w.data as { lines?: Array<{ message?: unknown }> } | null | undefined)?.lines ?? []).map((l) => String(l.message));
  const statValue = (w.data as { value?: unknown } | null | undefined)?.value;
  return (
    <div style={{ background: '#fff', border: `1px solid ${failed ? 'rgba(221,12,0,.35)' : 'rgba(0,0,0,.08)'}`, borderLeft: `2px solid ${failed ? '#DD0C00' : 'rgba(45,64,202,.28)'}`, borderRadius: 16, padding: '13px 15px', flex: isChart ? '1 1 100%' : '1 1 240px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: '#6A6D82', display: 'flex' }}>
        {w.title}{badge(w)}
      </div>
      {w.status === 'pending' && <div style={{ marginTop: 10, fontSize: 12, color: '#6A6D82' }}>Generating &amp; validating widget code…</div>}
      {w.status === 'failed' && <div style={{ marginTop: 10, fontSize: 12, color: '#DD0C00' }}>⚠ {w.error}</div>}
      {w.status === 'no-data' && <div style={{ marginTop: 10, fontSize: 12, color: '#6A6D82' }}>No data for the incident window.</div>}
      {w.status === 'rendered' && isChart && <div style={{ marginTop: 8 }}>{spark(chartValues(w.data), color)}</div>}
      {w.status === 'rendered' && w.type === 'stat' && <div style={{ marginTop: 8 }}><span style={{ fontSize: 30, fontWeight: 700, color }}>{typeof statValue === 'number' ? statValue.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'}</span></div>}
      {w.status === 'rendered' && (w.type === 'logView' || w.type === 'timeline') && <div style={{ marginTop: 8 }}>{lines.length ? lines.map((l, i) => <div key={i} style={{ fontFamily: 'ui-monospace,monospace', fontSize: 11, padding: '3px 0', color: '#505362' }}>{l}</div>) : <span style={{ fontSize: 12, color: '#6A6D82' }}>—</span>}</div>}
      {w.status === 'rendered' && w.type === 'table' && <div style={{ marginTop: 8, fontSize: 12, color: '#505362' }}>{((w.data as { rows?: unknown[] } | null)?.rows ?? []).length} rows</div>}
      {w.resource && <div style={{ fontSize: 11, color: '#2D40CA', marginTop: 6 }}>✦ executed · from: {w.resource}</div>}
    </div>
  );
}

interface LiveData { status: WStatus; data: Record<string, unknown> | null; error?: string }
interface Presence { humanActorId: string; agentInstanceId: string; edgeAgentLabel?: string; status: 'present' | 'away' | 'left' }
interface Activity { humanActorId: string; edgeAgentLabel?: string; doing: string }
interface Postmortem {
  summary: string;
  rootCause?: { statement: string; confidence?: number };
  participants: Array<{ humanActorId: string; edgeAgentLabel?: string; contributions: number; items: string[] }>;
  remediations: Array<{ remediationId: string; description?: string; status: string; approvedBy?: string; executor?: string; simulated?: boolean }>;
  widgets: Array<{ widgetId: string; title: string; status: string }>;
  voice?: { segmentCount: number; totalTalkMs: number; languages: string[]; speakers: Array<{ speaker: string; utterances: number; talkMs: number }>; digest: string[] };
}

export function WarRoom({ slug, incident }: { slug: string; incident: string }): React.ReactElement {
  const [events, setEvents] = useState<Ev[]>([]);
  const [live, setLive] = useState<Record<string, LiveData>>({});
  const [presence, setPresence] = useState<Presence[]>([]);
  const [summary, setSummary] = useState<Activity[]>([]);
  const [subTab, setSubTab] = useState<string>('all'); // 'all' or a humanActorId
  const [post, setPost] = useState<Postmortem | null>(null); // feature 008 draft (null = panel closed)
  const [voiceOpen, setVoiceOpen] = useState(false); // feature 020 voice panel
  const [comms, setComms] = useState<{ text: string; severity: string; status: string } | null>(null); // feature 009 draft
  const [commsResult, setCommsResult] = useState<string>('');
  const [running, setRunning] = useState(false);
  const streamRef = useRef<HTMLDivElement>(null);
  const token = getAccessToken();

  // feature 006 — poll presence + the "who's doing what" activity summary
  useEffect(() => {
    let stop = false;
    const auth = { authorization: `Bearer ${token ?? ''}` };
    const poll = async () => {
      try {
        const [pr, sr] = await Promise.all([
          fetch(`${API_BASE}/o/${slug}/incidents/${incident}/edge/presence`, { headers: auth }),
          fetch(`${API_BASE}/o/${slug}/incidents/${incident}/edge/summary`, { headers: auth }),
        ]);
        if (stop) return;
        if (pr.ok) setPresence(((await pr.json()) as { participants?: Presence[] }).participants ?? []);
        if (sr.ok) setSummary(((await sr.json()) as { items?: Activity[] }).items ?? []);
      } catch { /* keep polling */ }
    };
    void poll();
    const h = setInterval(poll, 5000);
    return () => { stop = true; clearInterval(h); };
  }, [slug, incident, token]);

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
  const EDGE_STREAM = ['edge.finding', 'edge.query', 'edge.hypothesis', 'edge.action.proposed'];
  // shared stream = central agent chat + every member's edge contributions +
  // remediation lifecycle; the sub-tab narrows it to one member's own trail (US3).
  const chatEvents = events.filter((e) => {
    const isAgentChat = e.type.startsWith('agent.') && !e.type.startsWith('agent.widget.');
    const isEdge = EDGE_STREAM.includes(e.type);
    const isRemediation = e.type.startsWith('remediation.');
    if (!isAgentChat && !isEdge && !isRemediation) return false;
    if (subTab !== 'all') return (isEdge || isRemediation) && String((e.payload as { humanActorId?: string }).humanActorId ?? '') === subTab;
    return true;
  });
  const projected = projectWidgets(agentEvents);

  // feature 007 — approve then execute a remediation proposal through the gated
  // executor (propose-only until a human approves; execution is dry-run/simulated).
  const approveAndExecute = async (remediationId: string, version: string) => {
    const auth = { authorization: `Bearer ${token ?? ''}`, 'content-type': 'application/json' };
    const base = `${API_BASE}/o/${slug}/incidents/${incident}/remediation/proposals/${remediationId}`;
    await fetch(`${base}/approve`, { method: 'POST', headers: auth, body: JSON.stringify({ version }) });
    await fetch(`${base}/execute`, { method: 'POST', headers: auth });
  };

  // feature 008 — fetch / save the postmortem draft (read-only projection; save = snapshot event)
  const loadPostmortem = async () => {
    try {
      const r = await fetch(`${API_BASE}/o/${slug}/incidents/${incident}/postmortem`, { headers: { authorization: `Bearer ${token ?? ''}` } });
      if (r.ok) setPost((await r.json()) as Postmortem);
    } catch { /* ignore */ }
  };
  const savePostmortem = async () => {
    try {
      await fetch(`${API_BASE}/o/${slug}/incidents/${incident}/postmortem`, { method: 'POST', headers: { authorization: `Bearer ${token ?? ''}` } });
    } catch { /* ignore */ }
  };

  // feature 009 — load the stakeholder status-update draft; draft→approve→send is
  // approval-gated and simulated (nothing really leaves the system).
  const loadComms = async () => {
    setCommsResult('');
    try {
      const r = await fetch(`${API_BASE}/o/${slug}/incidents/${incident}/comms/status-update`, { headers: { authorization: `Bearer ${token ?? ''}` } });
      if (r.ok) setComms((await r.json()) as { text: string; severity: string; status: string });
    } catch { /* ignore */ }
  };
  const draftApproveSend = async () => {
    const auth = { authorization: `Bearer ${token ?? ''}`, 'content-type': 'application/json' };
    const base = `${API_BASE}/o/${slug}/incidents/${incident}/comms`;
    try {
      const dr = await fetch(`${base}/messages`, { method: 'POST', headers: auth, body: JSON.stringify({ channel: '#incidents' }) });
      const d = (await dr.json()) as { messageId: string; version: string };
      await fetch(`${base}/messages/${d.messageId}/approve`, { method: 'POST', headers: auth, body: JSON.stringify({ version: d.version }) });
      const sr = await fetch(`${base}/messages/${d.messageId}/send`, { method: 'POST', headers: auth });
      const s = (await sr.json()) as { status: string; simulated?: boolean; output?: string; reason?: string };
      setCommsResult(s.status === 'sent' ? `✓ sent${s.simulated ? ' (simulated)' : ''}: ${s.output ?? ''}` : `${s.status}: ${s.reason ?? ''}`);
    } catch { setCommsResult('send failed'); }
  };
  const concluded = agentEvents.some((e) => e.type === 'agent.run.concluded' || e.type === 'agent.run.gaveup');

  // US3 — live per-viewer refresh: for every validated widget, re-resolve its data
  // from GET widgets/:id/data on a 15s interval (the credential wall re-runs per
  // viewer each call). Latest-wins guard drops stale overlapping responses.
  const validatedIds = projected.filter((w) => w.moduleId).map((w) => w.widgetId);
  const idsKey = validatedIds.join(',');
  useEffect(() => {
    const ids = idsKey ? idsKey.split(',') : [];
    if (!ids.length) return;
    let stop = false;
    const tokens: Record<string, number> = {};
    const fetchOne = async (id: string) => {
      const tok = (tokens[id] = (tokens[id] ?? 0) + 1);
      try {
        const r = await fetch(`${API_BASE}/o/${slug}/incidents/${incident}/widgets/${id}/data`, { headers: { authorization: `Bearer ${token ?? ''}` } });
        if (!r.ok || stop) return;
        const d = (await r.json()) as { status?: string; data?: Record<string, unknown> | null; error?: { message?: string } };
        if (stop || tok !== tokens[id]) return; // a newer request already returned — drop this
        const status = (d.status as WStatus) ?? (d.error ? 'failed' : 'rendered');
        setLive((prev) => ({ ...prev, [id]: { status, data: d.data ?? null, error: d.error?.message } }));
      } catch { /* keep polling */ }
    };
    const tick = () => ids.forEach((id) => void fetchOne(id));
    tick();
    const h = setInterval(tick, 15000);
    return () => { stop = true; clearInterval(h); };
  }, [idsKey, slug, incident, token]);

  // merge live endpoint data over the timeline projection (live wins once present)
  const widgets = projected.map((w) => {
    const l = live[w.widgetId];
    return l ? { ...w, status: l.status, data: l.data, error: l.error ?? w.error } : w;
  });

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
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button onClick={() => setVoiceOpen(true)} style={{ font: '600 13px sans-serif', color: '#2D40CA', background: 'transparent', border: '1px solid rgba(45,64,202,.4)', borderRadius: 999, padding: '7px 14px', cursor: 'pointer' }}>🎙 Voice</button>
          <button onClick={() => void loadComms()} style={{ font: '600 13px sans-serif', color: '#2D40CA', background: 'transparent', border: '1px solid rgba(45,64,202,.4)', borderRadius: 999, padding: '7px 14px', cursor: 'pointer' }}>Comms</button>
          <button onClick={() => void loadPostmortem()} style={{ font: '600 13px sans-serif', color: '#2D40CA', background: 'transparent', border: '1px solid rgba(45,64,202,.4)', borderRadius: 999, padding: '7px 14px', cursor: 'pointer' }}>Postmortem</button>
          <button onClick={start} disabled={running} style={{ font: '600 13px sans-serif', color: '#fff', background: running ? '#8a93c9' : '#2D40CA', border: 'none', borderRadius: 999, padding: '7px 16px', cursor: running ? 'default' : 'pointer' }}>{running ? (concluded ? '✓ Investigation complete' : 'Agent investigating…') : '▶ Start investigation'}</button>
        </div>
      </header>
      <main style={{ display: 'grid', gridTemplateColumns: 'minmax(360px,40%) 1fr', flex: '1 1 auto', minHeight: 0 }}>
        <section style={{ borderRight: '1px solid rgba(0,0,0,.08)', display: 'flex', flexDirection: 'column', minHeight: 0, background: '#fff' }}>
          <div style={{ padding: '11px 16px', borderBottom: '1px solid rgba(0,0,0,.06)', fontSize: 10, fontWeight: 700, letterSpacing: '.09em', color: '#6A6D82' }}>DIAGNOSIS CREW · INCIDENT CHANNEL</div>
          {(presence.length > 0 || summary.length > 0) && (
            <div style={{ padding: '8px 16px', borderBottom: '1px solid rgba(0,0,0,.06)', background: '#fff' }}>
              <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '.09em', color: '#6A6D82', marginBottom: 6 }}>IN THE ROOM · {presence.filter((p) => p.status === 'present').length} active</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(() => {
                  const chip = (id: string, label: React.ReactNode, active: boolean) => (
                    <button key={id} onClick={() => setSubTab(id)} style={{ font: '600 11px sans-serif', display: 'flex', alignItems: 'center', gap: 5, padding: '3px 9px', borderRadius: 999, cursor: 'pointer', background: active ? '#2D40CA' : 'rgba(45,64,202,.06)', color: active ? '#fff' : '#2D40CA', border: `1px solid ${active ? '#2D40CA' : 'rgba(45,64,202,.28)'}` }}>{label}</button>
                  );
                  const dot = (s: string) => <span style={{ width: 6, height: 6, borderRadius: '50%', background: s === 'present' ? '#15803D' : s === 'away' ? '#B45309' : '#B0B3C0' }} />;
                  return [
                    chip('all', 'All', subTab === 'all'),
                    ...presence.map((pr) => chip(pr.humanActorId, <>{dot(pr.status)}{pr.humanActorId}{pr.edgeAgentLabel ? ` · ${pr.edgeAgentLabel}` : ''}</>, subTab === pr.humanActorId)),
                  ];
                })()}
              </div>
              {summary.length > 0 && (
                <div style={{ marginTop: 7, fontSize: 11, color: '#505362', lineHeight: 1.5 }}>
                  <b style={{ color: '#6A6D82' }}>Who's doing what:</b> {summary.map((s) => `${s.humanActorId} ${s.doing}`).join(' · ')}
                </div>
              )}
              {subTab !== 'all' && <div style={{ marginTop: 6, fontSize: 11, color: '#2D40CA' }}>Showing <b>{subTab}</b>'s sub-tab (their edge-agent trail). <button onClick={() => setSubTab('all')} style={{ font: '600 11px sans-serif', background: 'none', border: 'none', color: '#2D40CA', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>show all</button></div>}
            </div>
          )}
          <div ref={streamRef} style={{ padding: '14px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 13, flex: '1 1 auto' }}>
            {chatEvents.length === 0 && <div style={{ color: '#6A6D82', fontSize: 13, textAlign: 'center', marginTop: 40 }}>Press <b>Start investigation</b> — the agent will investigate here.</div>}
            {chatEvents.map((e, i) => {
              const p = e.payload as Record<string, string | number | string[]>;
              if (e.type === 'agent.run.started') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#6A6D82' }}>Agent started · resolving {String(p.entity ?? 'entity')}…</div>;
              if (e.type === 'agent.query') return <div key={i} style={{ fontFamily: 'ui-monospace,monospace', fontSize: 11.5, color: p.denied ? '#DD0C00' : '#15803D', border: '1px solid rgba(0,0,0,.08)', borderRadius: 7, padding: '5px 9px', alignSelf: 'flex-start' }}>{p.denied ? `⛔ denied ${String(p.resource)}` : `✓ ${String(p.source)}/${String(p.operation)} · ${String(p.resource)}`}</div>;
              if (e.type === 'agent.finding') return bubble(<><b>✦ Finding</b> <span style={{ fontFamily: 'ui-monospace,monospace', fontSize: 12 }}>[{String(p.resource)}]</span> {String(p.text)}</>, i);
              if (e.type === 'agent.hypothesis.raised') return bubble(<><b style={{ color: '#2D40CA' }}>Root-cause hypothesis ({Math.round(Number(p.confidence) * 100)}%):</b> {String(p.statement)}<div style={{ marginTop: 6, fontSize: 12, color: '#2D40CA' }}>evidence: {(p.evidence as string[] ?? []).join(', ')}</div></>, i);
              if (e.type === 'agent.remediation.proposed') return bubble(<><div style={{ fontSize: 11, fontWeight: 700, color: '#6A6D82', textTransform: 'uppercase' }}>Proposed remediation <span style={{ color: '#B45309' }}>· needs approval</span></div><div style={{ margin: '5px 0' }}>{String(p.description)}</div><div style={{ background: '#F9FAFA', border: '1px solid rgba(0,0,0,.08)', borderRadius: 9, padding: '8px 10px', fontFamily: 'ui-monospace,monospace', fontSize: 11, color: '#505362', marginBottom: 8 }}>$ dry-run · {String(p.dryRunPreview)}</div><div style={{ display: 'flex', gap: 8 }}><button style={{ font: '600 12px sans-serif', background: '#2D40CA', color: '#fff', border: 'none', borderRadius: 999, padding: '6px 14px' }}>Approve</button><button style={{ font: '600 12px sans-serif', background: 'transparent', color: '#505362', border: '1px solid #D5D6DD', borderRadius: 999, padding: '6px 14px' }}>Not yet</button></div><div style={{ fontSize: 11, color: '#6A6D82', marginTop: 7 }}>Approval required — the agent never executes unattended. ✦</div></>, i);
              if (e.type === 'agent.run.concluded') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#15803D' }}>✓ Investigation complete</div>;
              if (e.type === 'agent.run.gaveup') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#B45309' }}>Investigation ended: {String(p.error ?? '')}</div>;
              // feature 006 — edge-agent contributions, attributed to the member + their agent
              if (e.type.startsWith('edge.')) {
                const who = `${String(p.humanActorId ?? 'member')}${p.edgeAgentLabel ? ` · ${String(p.edgeAgentLabel)}` : ''}`;
                const tag = (label: string, body: React.ReactNode) => (
                  <div key={i} style={{ display: 'flex', gap: 10 }}>
                    <div style={{ flex: 'none', width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, background: 'rgba(21,128,61,.08)', border: '1px solid rgba(21,128,61,.28)', color: '#15803D' }}>◆</div>
                    <div style={{ minWidth: 0, flex: 1 }}><div style={{ fontSize: 11, color: '#6A6D82', marginBottom: 4 }}><b style={{ color: '#15803D' }}>{who}</b> · {label}</div><div style={{ background: '#F9FAFA', border: '1px solid rgba(0,0,0,.08)', borderRadius: 12, padding: '9px 12px', fontSize: 13, lineHeight: 1.5 }}>{body}</div></div>
                  </div>
                );
                if (e.type === 'edge.query') return tag('query', <span style={{ fontFamily: 'ui-monospace,monospace', fontSize: 12 }}>✓ {String(p.source)}/{String(p.operation)} · {String(p.resource)}</span>);
                if (e.type === 'edge.finding') return tag('finding', <>{String(p.text)}</>);
                if (e.type === 'edge.hypothesis') return tag('hypothesis', <>{String(p.statement)}</>);
                if (e.type === 'edge.action.proposed') return tag('proposed remediation · needs approval', <><div style={{ marginBottom: 6 }}>{String(p.description)}</div><div style={{ fontSize: 11, color: '#6A6D82' }}>Propose-only — promote to a remediation proposal to approve + execute (feature 007). ◆</div></>);
              }
              // feature 007 — remediation lifecycle (approval-gated, dry-run executor)
              if (e.type === 'remediation.proposed') {
                const rid = String(p.remediationId ?? ''); const ver = String(p.version ?? '');
                return bubble(<><div style={{ fontSize: 11, fontWeight: 700, color: '#6A6D82', textTransform: 'uppercase' }}>Remediation proposed <span style={{ color: '#B45309' }}>· needs human approval</span></div><div style={{ margin: '5px 0' }}>{String(p.description)}</div><div style={{ background: '#F9FAFA', border: '1px solid rgba(0,0,0,.08)', borderRadius: 9, padding: '8px 10px', fontFamily: 'ui-monospace,monospace', fontSize: 11, color: '#505362', marginBottom: 8 }}>$ dry-run · {String(p.dryRunPreview ?? '')}</div><div style={{ display: 'flex', gap: 8 }}><button onClick={() => void approveAndExecute(rid, ver)} style={{ font: '600 12px sans-serif', background: '#2D40CA', color: '#fff', border: 'none', borderRadius: 999, padding: '6px 14px', cursor: 'pointer' }}>Approve &amp; run (dry-run)</button><button style={{ font: '600 12px sans-serif', background: 'transparent', color: '#505362', border: '1px solid #D5D6DD', borderRadius: 999, padding: '6px 14px' }}>Not yet</button></div><div style={{ fontSize: 11, color: '#6A6D82', marginTop: 7 }}>Nothing runs until a human approves — execution is dry-run/simulated. ✦</div></>, i);
              }
              if (e.type === 'remediation.approved') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#2D40CA' }}>✓ Remediation approved by {String(p.approvedBy ?? 'a human')}</div>;
              if (e.type === 'remediation.executed') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#15803D' }}>✓ Remediation executed {p.simulated ? '(simulated)' : ''} — {String(p.output ?? '')}</div>;
              if (e.type === 'remediation.failed') return <div key={i} style={{ textAlign: 'center', fontSize: 11, color: '#DD0C00' }}>Remediation failed: {String(p.reason ?? '')}</div>;
              return null;
            })}
          </div>
        </section>
        <section style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: '12px 20px', borderBottom: '1px solid rgba(0,0,0,.06)', display: 'flex', background: '#fff', fontSize: 11, fontWeight: 700, letterSpacing: '.09em', color: '#6A6D82' }}>CANVAS<span style={{ marginLeft: 'auto', fontFamily: 'ui-monospace,monospace', color: '#6A6D82' }}>{widgets.length ? `${widgets.length} widgets · generated by the agent` : ''}</span></div>
          <div style={{ padding: 16, overflowY: 'auto', flex: '1 1 auto', display: 'flex', flexWrap: 'wrap', gap: 14, alignContent: 'flex-start' }}>
            {widgets.length === 0 && <div style={{ flex: 1, minHeight: 320, display: 'grid', placeItems: 'center', color: '#6A6D82', border: '1.5px dashed #D5D6DD', borderRadius: 16, textAlign: 'center' }}><div>Canvas is empty.<div style={{ fontSize: 12, marginTop: 3 }}>The agent builds this from what it finds.</div></div></div>}
            {widgets.map((w) => <Widget key={w.widgetId} w={w} />)}
          </div>
        </section>
      </main>
      {voiceOpen && <VoicePanel slug={slug} incident={incident} onClose={() => setVoiceOpen(false)} />}
      {post && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.28)', display: 'grid', placeItems: 'center', zIndex: 50 }} onClick={() => setPost(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(720px,92vw)', maxHeight: '86vh', overflowY: 'auto', background: '#fff', borderRadius: 16, padding: '20px 24px', boxShadow: '0 24px 64px rgba(0,0,0,.24)' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ fontSize: 16, fontWeight: 800 }}>Postmortem <span style={{ fontSize: 11, fontWeight: 600, color: '#6A6D82' }}>· draft · human-finalized</span></div>
              <button onClick={() => setPost(null)} style={{ marginLeft: 'auto', font: '600 13px sans-serif', background: 'transparent', border: 'none', color: '#6A6D82', cursor: 'pointer' }}>✕</button>
            </div>
            <p style={{ fontSize: 13, lineHeight: 1.6, color: '#22232A' }}>{post.summary}</p>
            {post.rootCause && <div style={{ margin: '10px 0', fontSize: 13 }}><b style={{ color: '#2D40CA' }}>Root cause:</b> {post.rootCause.statement}{post.rootCause.confidence != null ? ` (${Math.round(post.rootCause.confidence * 100)}%)` : ''}</div>}
            {post.participants.length > 0 && <><div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', color: '#6A6D82', marginTop: 12 }}>PARTICIPANTS</div>{post.participants.map((pt) => <div key={pt.humanActorId} style={{ fontSize: 12.5, margin: '5px 0' }}><b>{pt.humanActorId}</b>{pt.edgeAgentLabel ? ` · ${pt.edgeAgentLabel}` : ''} — {pt.contributions} contribution(s): {pt.items.join('; ')}</div>)}</>}
            {post.remediations.length > 0 && <><div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', color: '#6A6D82', marginTop: 12 }}>REMEDIATIONS</div>{post.remediations.map((r) => <div key={r.remediationId} style={{ fontSize: 12.5, margin: '5px 0', color: r.status === 'failed' ? '#DD0C00' : r.status === 'executed' ? '#15803D' : '#505362' }}>• {r.description ?? r.remediationId} — <b>{r.status}</b>{r.simulated ? ' (simulated)' : ''}{r.approvedBy ? ` · approved by ${r.approvedBy}` : ''}{r.executor ? ` · by ${r.executor}` : ''}</div>)}</>}
            {post.widgets.length > 0 && <div style={{ fontSize: 12, color: '#6A6D82', marginTop: 12 }}>{post.widgets.length} widget(s) built: {post.widgets.map((w) => w.title).join(', ')}</div>}
            {post.voice && post.voice.segmentCount > 0 && (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', color: '#6A6D82', marginTop: 12 }}>VOICE SUMMARY <span style={{ fontWeight: 600 }}>· {post.voice.segmentCount} segments · {Math.round(post.voice.totalTalkMs / 1000)}s · {post.voice.languages.join('/')}</span></div>
                {post.voice.speakers.map((sp) => <div key={sp.speaker} style={{ fontSize: 12.5, margin: '4px 0' }}><b>{sp.speaker}</b> — {sp.utterances} utterance(s), {Math.round(sp.talkMs / 1000)}s</div>)}
                <div style={{ marginTop: 6, maxHeight: 160, overflowY: 'auto', background: '#F9FAFA', border: '1px solid rgba(0,0,0,.08)', borderRadius: 9, padding: '8px 10px' }}>
                  {post.voice.digest.map((d, i) => <div key={i} style={{ fontFamily: 'ui-monospace,monospace', fontSize: 11, padding: '2px 0', color: '#505362' }}>{d}</div>)}
                </div>
              </>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button onClick={() => void savePostmortem()} style={{ font: '600 13px sans-serif', color: '#fff', background: '#2D40CA', border: 'none', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>Save draft</button>
              <button onClick={() => setPost(null)} style={{ font: '600 13px sans-serif', color: '#505362', background: 'transparent', border: '1px solid #D5D6DD', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>Close</button>
            </div>
            <div style={{ fontSize: 11, color: '#6A6D82', marginTop: 8 }}>Read-only draft — export/publish is a later feature. ✎</div>
          </div>
        </div>
      )}
      {comms && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.28)', display: 'grid', placeItems: 'center', zIndex: 50 }} onClick={() => setComms(null)}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px,92vw)', background: '#fff', borderRadius: 16, padding: '20px 24px', boxShadow: '0 24px 64px rgba(0,0,0,.24)' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ fontSize: 16, fontWeight: 800 }}>Stakeholder comms <span style={{ fontSize: 11, fontWeight: 600, color: '#6A6D82' }}>· draft · approval-gated</span></div>
              <button onClick={() => setComms(null)} style={{ marginLeft: 'auto', font: '600 13px sans-serif', background: 'transparent', border: 'none', color: '#6A6D82', cursor: 'pointer' }}>✕</button>
            </div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', color: '#6A6D82' }}>STATUS UPDATE DRAFT</div>
            <p style={{ fontSize: 13.5, lineHeight: 1.6, color: '#22232A', background: '#F9FAFA', border: '1px solid rgba(0,0,0,.08)', borderRadius: 10, padding: '10px 12px', margin: '8px 0' }}>{comms.text}</p>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button onClick={() => void draftApproveSend()} style={{ font: '600 13px sans-serif', color: '#fff', background: '#2D40CA', border: 'none', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>Approve &amp; send (simulated)</button>
              <button onClick={() => setComms(null)} style={{ font: '600 13px sans-serif', color: '#505362', background: 'transparent', border: '1px solid #D5D6DD', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>Close</button>
              {commsResult && <span style={{ fontSize: 12, color: commsResult.startsWith('✓') ? '#15803D' : '#B45309' }}>{commsResult}</span>}
            </div>
            <div style={{ fontSize: 11, color: '#6A6D82', marginTop: 8 }}>Nothing leaves the system without approval; sending is simulated (no real Slack/Teams). ✉</div>
          </div>
        </div>
      )}
    </div>
  );
}
