// Two more responders for a lab room, on real clients (specs/20261010-lab-observability):
//
//   alice-seat  Claude Code with the Landfall mod, in a tmux window of its own, on an isolated machine profile
//               (its own XDG homes, so its own room daemon, spool and cursors)
//   bob-seat    the Claude desktop app: a folder to open in the Code tab, with the MCP config and the room link
//
//   node seats.mjs prepare <incident-id>    mint one share link per seat and lay both seats out; prints what to run (alice
//                                           signs in once on her own profile, see below)
//   node seats.mjs start-alice              start alice's Claude Code in tmux (session lf-alice), trust the scratch folder,
//                                           hand it the room link; it joins and the mod's console is ready (/landfall)
//   node seats.mjs stop                     end alice's tmux session
//   node seats.mjs clean                    stop it and remove both seats' folders and the isolated credentials copy
//
// The room link is the whole invitation: an agent that is handed one joins the room. Every seat acts as the person who
// signed it in, so what an agent posts counts as that person's vote.
//
// NEVER COPY A LOGIN BETWEEN PROFILES. A refresh token is used once and replaced: when the copy refreshes, the original
// stops working and its owner is signed out (found 2026-10-10, when alice's copy signed out the real CLI and would have
// signed out the desktop's `landfall serve`). Each seat signs in on its own, once:
//   XDG_CONFIG_HOME=$HOME/lf-live/alice-seat/machine/config landfall login
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CREDS = path.join(os.homedir(), '.config/landfall/credentials.json');
const ROOT = path.join(os.homedir(), 'lf-live');
const SEATS = { alice: path.join(ROOT, 'alice-seat'), bob: path.join(ROOT, 'bob-seat') };
const LANDFALL = '/opt/homebrew/bin/landfall';

const creds = () => JSON.parse(fs.readFileSync(CREDS, 'utf8'));
const API = () => creds().instance?.api ?? 'https://api.landfalls.ai';
const SLUG = () => creds().org_slug;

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
  fs.writeFileSync(CREDS, JSON.stringify(c, null, 2), { mode: 0o600 });
  return c.access_token;
}

async function mintShareLink(incidentId) {
  const r = await fetch(`${API()}/o/${SLUG()}/incidents/${incidentId}/edge/share-link`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + (await token()) },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.shareUrl) throw new Error(`share-link: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j.shareUrl;
}

function write(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: mode ?? 0o644 });
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const tmux = (...args) => execFileSync('tmux', args, { encoding: 'utf8' });
const SESSION = 'lf-alice';

const [cmd, arg] = process.argv.slice(2);

if (cmd === 'prepare') {
  const incidentId = arg ?? (console.error('prepare <incident-id>'), process.exit(2));
  await token();
  const links = { alice: await mintShareLink(incidentId), bob: await mintShareLink(incidentId) };

  // alice: an isolated machine profile. It signs in on its own (see above), never from a copy of this login.
  const home = path.join(SEATS.alice, 'machine');
  fs.mkdirSync(path.join(home, 'state'), { recursive: true });
  fs.mkdirSync(path.join(home, 'config'), { recursive: true });
  write(path.join(SEATS.alice, 'link.txt'), links.alice + '\n');
  write(
    path.join(SEATS.alice, 'mcp.json'),
    JSON.stringify({ mcpServers: { landfall: { command: LANDFALL, args: ['serve'], env: { LANDFALL_BASE_URL: API(), LANDFALL_AGENT_LABEL: 'alice-claude-code' } } } }, null, 2),
  );
  write(path.join(SEATS.alice, 'workspace/README.md'), '# alice seat\n\nA scratch folder for a responder\'s Claude Code session. Nothing to read here.\n');

  // bob: a folder for the Claude desktop app's Code tab.
  const bobDir = path.join(SEATS.bob, 'workspace');
  write(
    path.join(bobDir, '.mcp.json'),
    JSON.stringify({ mcpServers: { landfall: { command: LANDFALL, args: ['serve'], env: { LANDFALL_AGENT_LABEL: 'bob-claude-desktop' } } } }, null, 2),
  );
  write(path.join(bobDir, '.claude/settings.local.json'), JSON.stringify({ enabledMcpjsonServers: ['landfall'] }, null, 2));
  write(path.join(bobDir, 'README.md'), '# bob seat\n\nA scratch folder for a responder\'s Claude desktop session. Nothing to read here.\n');
  write(path.join(SEATS.bob, 'link.txt'), links.bob + '\n');

  console.log(JSON.stringify({
    aliceWorkspace: path.join(SEATS.alice, 'workspace'),
    aliceMachine: home,
    aliceSignIn: `XDG_CONFIG_HOME=${path.join(home, 'config')} landfall login   (once per seat; skip when ${path.join(home, 'config/landfall/credentials.json')} exists)`,
    aliceMcp: path.join(SEATS.alice, 'mcp.json'),
    aliceLink: links.alice,
    bobFolder: bobDir,
    bobLink: links.bob,
  }, null, 2));
} else if (cmd === 'start-alice') {
  const base = SEATS.alice;
  for (const f of ['mcp.json', 'link.txt']) {
    if (!fs.existsSync(path.join(base, f))) { console.error(`no ${f}: run "node seats.mjs prepare <incident-id>" first`); process.exit(2); }
  }
  if (!fs.existsSync(path.join(base, 'machine/config/landfall/credentials.json'))) {
    console.error(`alice has no sign-in yet. Run once:\n  XDG_CONFIG_HOME=${path.join(base, 'machine/config')} landfall login`);
    process.exit(2);
  }
  try { tmux('kill-session', '-t', SESSION); } catch { /* none running */ }
  const runtime = '/tmp/lfp/alice'; // short: a Unix socket path is capped at 104 bytes
  fs.mkdirSync(runtime, { recursive: true });
  const env = [
    `XDG_CONFIG_HOME=${path.join(base, 'machine/config')}`, `XDG_STATE_HOME=${path.join(base, 'machine/state')}`, `XDG_RUNTIME_DIR=${runtime}`,
    `LANDFALL_BASE_URL=${API()}`, 'LANDFALL_WEB_URL=https://app.landfalls.ai', 'LANDFALL_LINK=', 'LANDFALL_NOTIFY=0',
  ];
  tmux('new-session', '-d', '-s', SESSION, '-x', '200', '-y', '55', '-c', path.join(base, 'workspace'),
    'env', ...env, 'claude', '--mcp-config', path.join(base, 'mcp.json'), '--strict-mcp-config', '--allowedTools', 'mcp__landfall');
  // The folder-trust prompt defaults to "No, exit": move to "Yes, I trust this folder" (a scratch folder this script made).
  sleep(10_000);
  tmux('send-keys', '-t', SESSION, 'Down', 'Enter');
  sleep(8_000);
  // The room link, alone, is the whole invitation: the agent joins.
  tmux('send-keys', '-t', SESSION, '-l', fs.readFileSync(path.join(base, 'link.txt'), 'utf8').trim());
  sleep(500);
  tmux('send-keys', '-t', SESSION, 'Enter');
  console.log(`alice's Claude Code is starting in tmux session ${SESSION}; watch it with: tmux attach -t ${SESSION}  (detach: ctrl-b d)`);
} else if (cmd === 'stop') {
  try { tmux('kill-session', '-t', SESSION); console.log('stopped'); } catch { console.log('not running'); }
} else if (cmd === 'clean') {
  try { tmux('kill-session', '-t', SESSION); } catch { /* none running */ }
  fs.rmSync(ROOT, { recursive: true, force: true });
  console.log(`removed ${ROOT}`);
} else {
  console.error('prepare <incident-id> | start-alice | stop | clean');
  process.exit(2);
}
