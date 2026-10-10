"""The two MiniStack hops the OpenTelemetry collector has no upstream component for.

1. CloudTrail -> CloudWatch Logs. MiniStack records API calls (CLOUDTRAIL_RECORDING=1) and serves them
   through LookupEvents, but does not deliver a trail the way a real account does. This does that one
   hop, so everything after it is the path a real account takes: CloudTrail -> Logs -> collector.

2. CloudWatch metrics -> a Prometheus endpoint the collector scrapes. A real account would use the
   Prometheus community's YACE here, and it works there. Against MiniStack it cannot: MiniStack's
   GetMetricData ignores StartTime, EndTime and ScanBy and returns every datapoint since the start,
   oldest first, and YACE reads the first value as the newest, so it exports hours-old numbers
   (found 2026-10-10; cloudwatch_exporter does not take an endpoint override at all). GetMetricStatistics
   does honor its window, so this reads that and exposes the newest datapoint of each metric.
"""
import http.server, json, os, re, threading, time
from datetime import datetime, timezone, timedelta
import boto3

GROUP = os.environ.get("TRAIL_LOG_GROUP", "/lab/cloudtrail")
STREAM = os.environ.get("TRAIL_LOG_STREAM", "lab-trail")
# What the pipeline itself and the shop's steady publishing do would drown the trail. Reads are
# left out for the same reason; a change someone made is what a responder looks for.
SKIP = {"LookupEvents", "PutLogEvents", "CreateLogStream", "CreateLogGroup", "PutMetricData", "GetCallerIdentity"}
READS = ("Describe", "List", "Get", "Lookup", "Filter", "Head")


def name_of(e, ct):
    # MiniStack names query-protocol calls "POST.<service>"; the action is in the request.
    n = e["EventName"]
    if n.startswith("POST."):
        n = (ct.get("requestParameters") or {}).get("Action") or n
    return n

METRIC_NAMESPACES = [n for n in os.environ.get("METRIC_NAMESPACES", "Lab/Shop").split(",") if n]
METRICS_PORT = int(os.environ.get("METRICS_PORT", "5000"))
STATS = ("Sum", "Maximum", "Average")

logs = boto3.client("logs")
trail = boto3.client("cloudtrail")
cloudwatch = boto3.client("cloudwatch")


def ensure():
    for fn, kw in ((logs.create_log_group, {"logGroupName": GROUP}),
                   (logs.create_log_stream, {"logGroupName": GROUP, "logStreamName": STREAM})):
        try:
            fn(**kw)
        except logs.exceptions.ResourceAlreadyExistsException:
            pass


def snake(name):
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def prom_name(namespace, metric, stat):
    ns = re.sub(r"[^a-z0-9]+", "_", namespace.lower()).strip("_")
    return f"aws_{ns}_{snake(metric)}_{stat.lower()}"


def newest_points():
    """(namespace, metric, dimensions, newest datapoint) for every metric in the namespaces."""
    now = datetime.now(timezone.utc)
    for ns in METRIC_NAMESPACES:
        for page in cloudwatch.get_paginator("list_metrics").paginate(Namespace=ns):
            for m in page["Metrics"]:
                points = cloudwatch.get_metric_statistics(
                    Namespace=ns, MetricName=m["MetricName"], Dimensions=m["Dimensions"],
                    StartTime=now - timedelta(minutes=3), EndTime=now, Period=60, Statistics=list(STATS),
                )["Datapoints"]
                if points:
                    yield ns, m["MetricName"], m["Dimensions"], max(points, key=lambda p: p["Timestamp"])


def render_metrics():
    lines = []
    for ns, metric, dims, point in newest_points():
        labels = ",".join(f'dimension_{d["Name"]}="{d["Value"]}"' for d in dims)
        for stat in STATS:
            if stat in point:
                lines.append(f"{prom_name(ns, metric, stat)}{{{labels}}} {point[stat]}")
    return ("\n".join(lines) + "\n").encode()


class Metrics(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            body = render_metrics()
            self.send_response(200)
        except Exception as e:  # MiniStack down: an empty scrape, not a crash
            print("metrics error:", e, flush=True)
            body = b""
            self.send_response(503)
        self.send_header("content-type", "text/plain; version=0.0.4")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def main():
    threading.Thread(target=http.server.ThreadingHTTPServer(("0.0.0.0", METRICS_PORT), Metrics).serve_forever, daemon=True).start()
    while True:
        try:
            ensure()
            break
        except Exception as e:  # MiniStack not up yet
            print("waiting for MiniStack:", e, flush=True)
            time.sleep(3)
    # A short replay at start: events recorded while the bridge was down (or lost to the stamping flaw above)
    # come through; the ones already in Loki appear twice, which a reader tells apart by eventID.
    since = datetime.now(timezone.utc) - timedelta(minutes=int(os.environ.get("BRIDGE_REPLAY_MINUTES", "30")))
    seen = set()
    while True:
        started = datetime.now(timezone.utc)
        out = []
        try:
            for page in trail.get_paginator("lookup_events").paginate(StartTime=since):
                for e in page["Events"]:
                    if e["EventId"] in seen:
                        continue
                    seen.add(e["EventId"])
                    ct = json.loads(e["CloudTrailEvent"])
                    name = name_of(e, ct)
                    if name in SKIP or name.startswith(READS):
                        continue
                    ct["eventName"] = name
                    # Stamped with the time it is bridged, not the event's own: the collector's poll cursor moves
                    # on every 10 s, so an entry stamped a few seconds in the past is skipped for good. The event's
                    # own time stays in the CloudTrail JSON (eventTime).
                    out.append({"timestamp": int(time.time() * 1000) + len(out), "message": json.dumps(ct)})
            if out:
                out.sort(key=lambda x: x["timestamp"])
                logs.put_log_events(logGroupName=GROUP, logStreamName=STREAM, logEvents=out)
                print(f"bridged {len(out)} CloudTrail events", flush=True)
            since = started - timedelta(seconds=5)
        except Exception as e:
            print("bridge error:", e, flush=True)
        time.sleep(10)


main()
