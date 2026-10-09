# room_events.py: read a room's timeline through a signed-in browser seat, no CLI token needed.
#
#   python3 room_events.py <incident id> [--since 2026-09-29T09:43:00] [--type 'agent\.|widget'] [--port 7811]
#
# Runs fetch() inside the seat's page with the app's own session (localStorage 'landfall.accessToken'),
# so it keeps working when the landfall CLI token has expired mid-take. Do NOT refresh the CLI token
# during a take instead: the refresh rotates the token the Claude seat's landfall uses, and can sign the
# agent out on camera. Prints one line per event: type, UTC time, and the start of its payload.
import argparse, json, re, urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("incident")
ap.add_argument("--since", default="")
ap.add_argument("--type", default=".")
ap.add_argument("--port", type=int, default=7811)
ap.add_argument("--api", default="https://api-dev.landfalls.ai")  # the host the web app itself calls
ap.add_argument("--slug", default="landfall")
a = ap.parse_args()

fn = ("async (page) => page.evaluate(async ([u]) => { const r = await fetch(u, { headers: { authorization: 'Bearer ' + "
      "localStorage.getItem('landfall.accessToken') } }); return r.ok ? await r.json() : { status: r.status }; }, [%s])"
      % json.dumps(f"{a.api}/o/{a.slug}/incidents/{a.incident}/events?limit=500"))
req = urllib.request.Request(f"http://127.0.0.1:{a.port}/run", json.dumps({"fn": fn, "timeout": 20000}).encode(),
                             {"content-type": "application/json"})
res = json.load(urllib.request.urlopen(req, timeout=30)).get("result")
if not isinstance(res, list):
    raise SystemExit(f"no events: {res} (is the seat signed in and on app.landfalls.ai?)")
for e in res:
    if (e.get("occurredAt") or "") >= a.since and re.search(a.type, e.get("type", "")):
        print(e["type"], e["occurredAt"][11:19], json.dumps(e.get("payload") or {})[:220])
