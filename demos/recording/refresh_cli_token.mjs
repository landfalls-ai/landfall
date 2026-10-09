// refresh_cli_token.mjs: refresh one identity's landfall CLI access token, printing only the new expiry.
//
//   node refresh_cli_token.mjs                                           Jhonny (~/.config/landfall)
//   XDG_CONFIG_HOME=~/.landfall-demo/home2/.config node refresh_cli_token.mjs   pickjonathan
//
// Run it BEFORE a take (seats.sh creds shows each expiry), never during one: the refresh rotates the
// refresh token that the running seat's landfall also holds. If the first try returns an empty body,
// the edge rate-limited it; wait about 12 s and run it again.
import fs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const f = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'landfall', 'credentials.json');
const c = JSON.parse(fs.readFileSync(f, 'utf8'));
const r = await fetch(c.instance.api + '/auth/cli-refresh', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ refreshToken: c.refresh_token }),
});
const j = await r.json().catch(() => ({}));
if (!r.ok || !j.accessToken) {
  console.log('refresh failed', r.status, '(empty body: rate limited, retry in about 12 s; 401: run landfall login)');
  process.exit(1);
}
c.access_token = j.accessToken;
if (j.refreshToken) c.refresh_token = j.refreshToken;
if (j.expiresAt) c.expires_at = typeof j.expiresAt === 'number' ? j.expiresAt : Date.parse(j.expiresAt);
fs.writeFileSync(f, JSON.stringify(c, null, 2), { mode: 0o600 });
console.log('refreshed; expires', new Date(c.expires_at).toISOString());
