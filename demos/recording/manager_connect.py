#!/usr/bin/env python3
"""manager_connect.py: connect a local "manager's AI app" to the Landfall connector, the standard MCP way.

The manager scenes need real answers from the real connector. claude.ai's reconnect opens a popup a
driven browser cannot reach, so this does the connector's own OAuth instead:
dynamic client registration, PKCE, the organization's consent page approved in a recorder browser
seat that is already signed in (no password is ever typed), and the token exchange.

    python3 manager_connect.py start [--resource https://api.landfalls.ai/o/landfall/mcp]  # prints the authorize URL, waits for the code
    python3 manager_connect.py revoke                                                        # revoke the token when the take is done

The token lands in ~/.landfall-demo/manager/token.json (0600) and an MCP config for Claude in
~/.landfall-demo/manager/mcp.json. Revoke it after the recording.
"""
import base64, hashlib, http.server, json, os, secrets, sys, threading, urllib.parse, urllib.request

H = os.path.expanduser(os.environ.get("LANDFALL_DEMO_HOME", "~/.landfall-demo"))
D = f"{H}/manager"
PORT = 8976
REDIRECT = f"http://127.0.0.1:{PORT}/callback"


def http_json(url, data=None, form=False):
    headers = {"accept": "application/json"}
    body = None
    if data is not None:
        if form:
            body = urllib.parse.urlencode(data).encode()
            headers["content-type"] = "application/x-www-form-urlencoded"
        else:
            body = json.dumps(data).encode()
            headers["content-type"] = "application/json"
    req = urllib.request.Request(url, body, headers)
    try:
        return json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{url}: HTTP {e.code} {e.read().decode()[:300]}")


def start(resource):
    os.makedirs(D, mode=0o700, exist_ok=True)
    base = resource.split("/o/")[0]
    meta = http_json(f"{base}/.well-known/oauth-authorization-server")
    client = http_json(meta["registration_endpoint"], {
        "client_name": "Landfall video recorder (manager seat)", "redirect_uris": [REDIRECT],
        "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
        "token_endpoint_auth_method": "none", "scope": "mcp:read"})
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(16)
    url = meta["authorization_endpoint"] + "?" + urllib.parse.urlencode({
        "response_type": "code", "client_id": client["client_id"], "redirect_uri": REDIRECT,
        "code_challenge": challenge, "code_challenge_method": "S256", "scope": "mcp:read",
        "state": state, "resource": resource})
    got = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            got.update({k: v[0] for k, v in q.items()})
            self.send_response(200)
            self.send_header("content-type", "text/plain")
            self.end_headers()
            self.wfile.write(b"Connected. You can close this tab.")

        def log_message(self, *a):
            pass

    srv = http.server.HTTPServer(("127.0.0.1", PORT), Handler)
    t = threading.Thread(target=srv.handle_request, daemon=True)
    t.start()
    open(f"{D}/authorize-url.txt", "w").write(url)
    print("AUTHORIZE_URL_WRITTEN", f"{D}/authorize-url.txt", flush=True)
    t.join(timeout=600)
    srv.server_close()
    if got.get("state") != state or "code" not in got:
        raise SystemExit(f"no code (got {sorted(got)})")
    tok = http_json(meta["token_endpoint"], {"grant_type": "authorization_code", "code": got["code"], "redirect_uri": REDIRECT,
                                             "client_id": client["client_id"], "code_verifier": verifier, "resource": resource}, form=True)
    rec = {"client_id": client["client_id"], "resource": resource, "token_endpoint": meta["token_endpoint"],
           "revocation_endpoint": meta.get("revocation_endpoint"), **tok}
    fd = os.open(f"{D}/token.json", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.write(fd, json.dumps(rec).encode()); os.close(fd)
    cfg = {"mcpServers": {"landfall": {"type": "http", "url": resource, "headers": {"Authorization": f"Bearer {tok['access_token']}"}}}}
    fd = os.open(f"{D}/mcp.json", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.write(fd, json.dumps(cfg).encode()); os.close(fd)
    print("CONNECTED", "scope=" + str(tok.get("scope")), "expires_in=" + str(tok.get("expires_in")))


def revoke():
    rec = json.load(open(f"{D}/token.json"))
    if rec.get("revocation_endpoint"):
        for kind in ("access_token", "refresh_token"):
            if rec.get(kind):
                try:
                    http_json(rec["revocation_endpoint"], {"token": rec[kind], "client_id": rec["client_id"]}, form=True)
                except SystemExit as e:
                    print("revoke", kind, e)
    for f in ("token.json", "mcp.json"):
        try:
            os.remove(f"{D}/{f}")
        except FileNotFoundError:
            pass
    print("REVOKED")


if __name__ == "__main__":
    if sys.argv[1] == "start":
        res = sys.argv[sys.argv.index("--resource") + 1] if "--resource" in sys.argv else "https://api.landfalls.ai/o/landfall/mcp"
        start(res)
    else:
        revoke()
