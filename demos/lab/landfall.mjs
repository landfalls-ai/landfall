// The lab's calls to Landfall, as the operator: the Go CLI's own login (~/.config/landfall/credentials.json),
// refreshed when it is about to expire. Never prints a token except `mint`, whose output lab.sh writes
// straight into an SSM SecureString.
//
//   node landfall.mjs connect                  the lab's two connections, if missing
//   node landfall.mjs mint <kubernetes|mysql>  a fresh agent token on stdout
//   node landfall.mjs agents                   both agents' states
//   node landfall.mjs rebind kubernetes        let the cluster agent bind to a rebuilt cluster
//   node landfall.mjs alert <title> [sev]      open a room scoped to the lab, add the cluster and the database, start Beacon
//   node landfall.mjs open-rooms              the organization's open rooms, newest first (a leftover room hides the next alert)
//   node landfall.mjs watch [minutes]         wait for the room the Grafana alert opens, then scope it to the lab and add both agents
//   node landfall.mjs observability <ip>       point the organization's Loki and Prometheus connections at the observability instance
//   node landfall.mjs archive <incident-id>    archive a rehearsal room, so the Company second brain does not learn from it
import fs from 'node:fs';
import os from 'node:os';

const FILE = os.homedir() + '/.config/landfall/credentials.json';
const CONNECTIONS = { kubernetes: { id: 'lab', config: { clusterName: 'lab' } }, mysql: { id: 'shop-db', config: { name: 'shop-db' } } };
const creds = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const API = () => creds().instance?.api ?? 'https://api.landfalls.ai';
const SLUG = process.env.LANDFALL_ORG ?? creds().org_slug;

async function token() {
  const c = creds();
  if (c.expires_at && c.expires_at - Date.now() > 60_000) return c.access_token;
  const r = await fetch(API() + '/auth/cli-refresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: c.refresh_token }),
  });
  if (!r.ok) throw new Error(`Landfall login expired (${r.status}); run: landfall login`);
  const b = await r.json();
  c.access_token = b.accessToken;
  c.refresh_token = b.refreshToken ?? c.refresh_token;
  c.expires_at = typeof b.expiresAt === 'number' ? b.expiresAt : Date.parse(b.expiresAt);
  fs.writeFileSync(FILE, JSON.stringify(c, null, 2), { mode: 0o600 });
  return c.access_token;
}

async function call(method, path, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(API() + path, {
      method,
      headers: { authorization: 'Bearer ' + (await token()), ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.status === 429) { await new Promise((res) => setTimeout(res, 11_000)); continue; }
    const text = await r.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: r.status, json, text };
  }
  throw new Error('rate limited');
}

const die = (msg) => { console.error(msg); process.exit(1); };
const [cmd, ...args] = process.argv.slice(2);

if (cmd === 'connect') {
  for (const [kind, c] of Object.entries(CONNECTIONS)) {
    const r = await call('POST', `/o/${SLUG}/integrations/${kind}/connections`, { connectionId: c.id, label: c.id, config: c.config });
    console.log(`${kind}/${c.id}: ${r.status === 201 ? 'added' : r.status === 409 ? 'already there' : `${r.status} ${r.text.slice(0, 160)}`}`);
  }
} else if (cmd === 'mint') {
  const c = CONNECTIONS[args[0]] ?? die('mint kubernetes|mysql');
  const r = await call('POST', `/o/${SLUG}/integrations/${args[0]}/connections/${c.id}/agent-token`);
  if (!r.json?.token) die(`mint ${args[0]}: ${r.status} ${r.text.slice(0, 160)}`);
  process.stdout.write(r.json.token);
} else if (cmd === 'rebind') {
  const c = CONNECTIONS[args[0]] ?? die('rebind kubernetes|mysql');
  const r = await call('POST', `/o/${SLUG}/integrations/${args[0]}/connections/${c.id}/agent-token/rebind`);
  console.log(`${args[0]}/${c.id}: ${r.status < 300 ? 'binding cleared' : `${r.status} ${r.text.slice(0, 160)}`}`);
} else if (cmd === 'agents') {
  for (const kind of Object.keys(CONNECTIONS)) {
    const r = await call('GET', `/o/${SLUG}/integrations/${kind}/agents`);
    for (const a of r.json?.agents ?? r.json?.clusters ?? []) {
      const targets = (a.targets ?? []).map((t) => `${t.name} ${t.state}`).join(', ');
      console.log(`${kind}/${a.connectionId}: ${a.state}${a.lastSeenAt ? `, last heard ${a.lastSeenAt}` : ''}${targets ? ` (${targets})` : ''}`);
    }
  }
} else if (cmd === 'alert') {
  const [title, severity = 'sev2'] = args;
  if (!title) die('alert <title> [sev1..sev4]');
  const t = await call('POST', `/o/${SLUG}/triggers`, { title, severity, entityHint: 'checkout-api' });
  const id = t.json?.incidentId || die(`trigger: ${t.status} ${t.text.slice(0, 200)}`);
  console.log(`room: ${t.json.outcome} ${t.json.workspaceUrl ?? id}`);
  // Scope the room to the lab's two connections, so Beacon reads the lab and nothing else the organization
  // has connected (in the operator's organization that includes the production AWS account's CloudTrail,
  // which would show the lab's own plumbing), then add both to the investigation.
  for (const [kind, c] of Object.entries(CONNECTIONS)) {
    const a = await call('POST', `/o/${SLUG}/incidents/${id}/context/attachments`, {
      kind: 'source',
      ref: { source: kind, connection: c.id },
      label: `${kind === 'mysql' ? 'MySQL' : 'Cluster'} ${c.id}`,
    });
    const r = await call('POST', `/o/${SLUG}/incidents/${id}/agents/${kind}/${c.id}/involve`);
    console.log(`${kind}/${c.id}: scoped ${a.status}, added ${r.status}`);
  }
  const d = await call('POST', `/o/${SLUG}/incidents/${id}/diagnose`, {});
  console.log(`Beacon: ${d.status < 300 ? 'started' : `${d.status} ${d.text.slice(0, 160)}`}`);
} else if (cmd === 'open-rooms') {
  const r = await call('GET', `/o/${SLUG}/incidents`);
  const open = (r.json?.items ?? []).filter((i) => !['archived', 'resolved', 'closed'].includes(String(i.status).toLowerCase()));
  console.log(open.length ? `${open.length} open room(s):` : 'no open rooms');
  for (const i of open.slice(0, 8)) console.log(`  ${i.displayId} ${i.status} "${i.title}" (${i.alertSource})  id ${i.id}`);
} else if (cmd === 'archive-alert-rooms') {
  // Alertmanager rooms are the lab's alarms, and an open one swallows the next firing of the same alert
  // (it is deduplicated onto the open room instead of opening a new one). Close the stale ones first.
  const r = await call('GET', `/o/${SLUG}/incidents`);
  const stale = (r.json?.items ?? []).filter((i) => i.alertSource === 'alertmanager' && !['archived', 'resolved', 'closed'].includes(String(i.status).toLowerCase()));
  for (const i of stale) {
    const ev = await call('GET', `/o/${SLUG}/incidents/${i.id}/events`);
    const seq = Math.max(...(ev.json ?? []).map((e) => e.seq));
    const a = await call('POST', `/o/${SLUG}/incidents/${i.id}/events`, { type: 'status.changed', expectedSeq: seq + 1, payload: { status: 'archived', reason: 'stale lab alert room' } });
    console.log(`archived ${i.displayId} "${i.title}": ${a.status}`);
  }
  if (!stale.length) console.log('no stale alert rooms');
} else if (cmd === 'watch') {
  // The alert opens the room itself (Grafana -> Alertmanager -> Landfall), unscoped. Scope it the moment it
  // exists: the lab's four sources and nothing else, so Beacon does not read the organization's production
  // CloudTrail (which shows the lab's own plumbing) or search its repository for this very lab.
  const since = Date.now() - 5_000;
  const deadline = Date.now() + (Number(args[0] ?? 15) * 60_000);
  const sources = [['kubernetes', 'lab', 'Cluster lab'], ['mysql', 'shop-db', 'MySQL shop-db'], ['loki', 'default', 'Loki lab logs'], ['prometheus', 'default', 'Prometheus lab metrics']];
  let room;
  while (!room && Date.now() < deadline) {
    // A rate-limited or failed poll is not the end of the watch: try again until the deadline.
    try {
      const r = await call('GET', `/o/${SLUG}/incidents`);
      room = (r.json?.items ?? []).find((i) => Date.parse(i.createdAt) > since && !['archived', 'resolved', 'closed'].includes(String(i.status).toLowerCase()));
    } catch (e) { console.error(`watch: poll failed (${e.message}); retrying`); }
    if (!room) await new Promise((res) => setTimeout(res, 15_000));
  }
  if (!room) die('no room opened in time');
  console.log(`room: ${room.displayId} "${room.title}" (${room.alertSource})`);
  for (const [kind, id, label] of sources) {
    const a = await call('POST', `/o/${SLUG}/incidents/${room.id}/context/attachments`, { kind: 'source', ref: { source: kind, connection: id }, label });
    const inv = kind === 'kubernetes' || kind === 'mysql' ? await call('POST', `/o/${SLUG}/incidents/${room.id}/agents/${kind}/${id}/involve`) : null;
    console.log(`${kind}/${id}: scoped ${a.status}${inv ? `, added ${inv.status}` : ''}`);
  }
  // An alert-opened room does not start Beacon by itself; start it now that the room is scoped.
  const d = await call('POST', `/o/${SLUG}/incidents/${room.id}/diagnose`, {});
  console.log(`Beacon: ${d.status < 300 ? 'started' : `${d.status} ${d.text.slice(0, 160)}`}`);
  console.log(`https://app.landfalls.ai/o/${SLUG}/incidents/${room.id}`);
} else if (cmd === 'observability') {
  // The connections were made when the stack lived on the app instance and still name its compose hosts
  // (http://loki:3100), which do not resolve now that it has its own instance. Plain http to that one private
  // address is allowed by the deployment (INTEGRATIONS_PRIVATE_HTTP_ORG_IDS / _CIDRS) and by each connection.
  const ip = args[0] ?? die('observability <private ip of the observability instance>');
  for (const [kind, port] of [['loki', 3100], ['prometheus', 9090]]) {
    const r = await call('PATCH', `/o/${SLUG}/integrations/${kind}/connections/default/config`, {
      baseUrl: `http://${ip}:${port}`,
      allowPlainHttpPrivate: true,
    });
    console.log(`${kind}/default: ${r.status === 200 ? 'now http://' + ip + ':' + port : `${r.status} ${r.text.slice(0, 200)}`}`);
  }
} else if (cmd === 'health') {
  const kind = args[0] ?? die('health <integration> [connectionId]');
  const r = await call('POST', `/o/${SLUG}/integrations/${kind}/health-check`, { config: {}, connectionId: args[1] ?? 'default' });
  console.log(`${kind}: ${r.status} ${r.text.slice(0, 300)}`);
} else if (cmd === 'archive') {
  const id = args[0] ?? die('archive <incident-id>');
  const ev = await call('GET', `/o/${SLUG}/incidents/${id}/events`);
  const seq = Math.max(...(ev.json ?? []).map((e) => e.seq));
  const r = await call('POST', `/o/${SLUG}/incidents/${id}/events`, {
    type: 'status.changed',
    expectedSeq: seq + 1,
    payload: { status: 'archived', reason: 'lab rehearsal' },
  });
  console.log(r.status === 201 ? 'archived' : `${r.status} ${r.text.slice(0, 160)}`);
} else {
  die('connect | mint <kind> | rebind <kind> | agents | alert <title> [sev] | watch [minutes] | observability <ip> | health <integration> | archive <incident-id>');
}
