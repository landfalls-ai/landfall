// live-traffic.ts — a continuous LIVE telemetry feed for the CTF demo (feature 022).
//
// The one-shot `simulation:ctf` runner writes a fixed baseline→fault window. This
// keeps the incident ALIVE: on every tick it publishes fresh CloudWatch datapoints
// AT THE CURRENT TIME into LocalStack, so any widget or agent query over a trailing
// window sees data that actually moves. The incident "breathes" — a slow wave of
// severity with seeded jitter — so charts wobble like real traffic instead of
// sitting flat. Writes the exact metrics/dimensions the cloudfront-5xx scenario
// (and the diagnosis agent's live-data port) read back.
//
// Dev/CI only; LocalStack dummy creds; never a product path.
//
// Env: AWS_ENDPOINT_URL (default http://localhost:4566), AWS_REGION, AWS_ACCESS_KEY_ID,
//      AWS_SECRET_ACCESS_KEY, TRAFFIC_INTERVAL_MS (default 10000), TRAFFIC_SEED (default 7).
import {
  CloudWatchClient,
  PutMetricDataCommand,
} from '@aws-sdk/client-cloudwatch';
import { cloudfront5xxRefs, paymentsRefs } from '../scenarios';
import { createRng, type Rng } from '../rng';

const cf = cloudfront5xxRefs();
const pay = paymentsRefs();
const REQUEST_COUNT_METRIC = 'RequestCount';

/** Bounded value on the severity wave with seeded ± jitter. */
function wave(sev: number, lo: number, hi: number, jitter: number, rng: Rng): number {
  const base = lo + (hi - lo) * sev;
  const noise = (rng.next() * 2 - 1) * jitter;
  return Math.round((base + noise) * 100) / 100;
}

/** Publish one tick of "current" cloudfront telemetry. */
async function publishCloudfront(cw: CloudWatchClient, at: Date, sev: number, rng: Rng): Promise<void> {
  const healthy = Math.max(1, Math.round(6 - 4 * sev));
  await cw.send(new PutMetricDataCommand({
    Namespace: cf.cloudfrontNamespace,
    MetricData: [
      { MetricName: cf.fivexxMetric, Unit: 'Percent', Dimensions: cf.cloudfrontDimensions, Value: wave(sev, 1.5, 8.5, 0.5, rng), Timestamp: at },
      { MetricName: cf.cacheHitMetric, Unit: 'Percent', Dimensions: cf.cloudfrontDimensions, Value: wave(sev, 90, 74, 1.5, rng), Timestamp: at },
      { MetricName: cf.originP99Metric, Unit: 'Milliseconds', Dimensions: cf.cloudfrontDimensions, Value: wave(sev, 55, 190, 8, rng), Timestamp: at },
      { MetricName: REQUEST_COUNT_METRIC, Unit: 'Count', Dimensions: cf.cloudfrontDimensions, Value: wave(sev, 700, 1300, 60, rng), Timestamp: at },
    ],
  }));
  await cw.send(new PutMetricDataCommand({
    Namespace: cf.albNamespace,
    MetricData: [
      { MetricName: cf.healthyHostMetric, Unit: 'Count', Dimensions: cf.albDimensions, Value: healthy, Timestamp: at },
      { MetricName: 'UnHealthyHostCount', Unit: 'Count', Dimensions: cf.albDimensions, Value: 6 - healthy, Timestamp: at },
    ],
  }));
}

/** Publish one tick of "current" payments telemetry. */
async function publishPayments(cw: CloudWatchClient, at: Date, sev: number, rng: Rng): Promise<void> {
  await cw.send(new PutMetricDataCommand({
    Namespace: pay.paymentsNamespace,
    MetricData: [
      { MetricName: pay.errorRateMetric, Unit: 'Percent', Dimensions: pay.paymentsDimensions, Value: wave(sev, 1, 14, 1, rng), Timestamp: at },
      { MetricName: pay.latencyP99Metric, Unit: 'Milliseconds', Dimensions: pay.paymentsDimensions, Value: wave(sev, 240, 2300, 120, rng), Timestamp: at },
      { MetricName: pay.timeoutMetric, Unit: 'Count', Dimensions: pay.paymentsDimensions, Value: wave(sev, 0, 40, 3, rng), Timestamp: at },
    ],
  }));
  await cw.send(new PutMetricDataCommand({
    Namespace: pay.ddbNamespace,
    MetricData: [
      { MetricName: pay.throttledReadsMetric, Unit: 'Count', Dimensions: pay.ddbDimensions, Value: wave(sev, 0, 200, 15, rng), Timestamp: at },
    ],
  }));
}

/** Publish one tick for the selected profile. `phase` drives the severity wave. */
async function publishTick(cw: CloudWatchClient, at: Date, phase: number, rng: Rng, profile: string): Promise<void> {
  const sev = 0.5 + 0.5 * Math.sin(phase); // breathes 0..1
  if (profile === 'payments') await publishPayments(cw, at, sev, rng);
  else await publishCloudfront(cw, at, sev, rng);
}

async function main(): Promise<void> {
  const cw = new CloudWatchClient({
    endpoint: process.env.AWS_ENDPOINT_URL ?? 'http://localhost:4566',
    region: process.env.AWS_REGION ?? 'us-east-1',
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
    },
  });
  const intervalMs = Number(process.env.TRAFFIC_INTERVAL_MS ?? 10_000);
  const rng = createRng(Number(process.env.TRAFFIC_SEED ?? 7));
  const profile = process.env.TRAFFIC_PROFILE ?? 'cloudfront';

  // Backfill the last ~15 min (1 pt/min) so a freshly-built widget has a series
  // immediately, then continue live.
  const now = Date.now();
  const step = 60_000;
  for (let i = 15; i >= 1; i -= 1) {
    await publishTick(cw, new Date(now - i * step), (now - i * step) / 90_000, rng, profile);
  }
  process.stdout.write(`[traffic:${profile}] backfilled 15m of history; now feeding live every ${intervalMs}ms (Ctrl-C to stop)\n`);

  let ticks = 0;
  const tick = async (): Promise<void> => {
    const at = new Date();
    await publishTick(cw, at, at.getTime() / 90_000, rng, profile).catch((e) => {
      process.stderr.write(`[traffic] tick failed: ${String(e)}\n`);
    });
    ticks += 1;
    if (ticks % 6 === 0) process.stdout.write(`[traffic:${profile}] ${ticks} live ticks published (${at.toISOString()})\n`);
  };
  await tick();
  setInterval(() => void tick(), intervalMs);
}

main().catch((error: unknown) => {
  process.stderr.write(`simulation:traffic failed: ${String(error)}\n`);
  process.exit(1);
});
