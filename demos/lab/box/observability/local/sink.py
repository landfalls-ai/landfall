import http.server, json, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(s):
        b = s.rfile.read(int(s.headers.get("content-length", 0)))
        print("WEBHOOK", s.path, json.dumps(json.loads(b))[:1500], flush=True)
        s.send_response(200); s.end_headers()
    def log_message(*a): pass
http.server.HTTPServer(("0.0.0.0", 8080), H).serve_forever()
