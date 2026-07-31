// Daily/twice-daily AWS cost report (PR #138). Queries Cost Explorer for
// month-to-date spend (total + by service) and emails a plain-text summary
// via SES. Triggered on a schedule by EventBridge Scheduler — see main.tf.
// Feature 039 added the "Log volume (month-to-date)" section below (Cost
// Explorer -> CloudWatch GetMetricData -> the same SES email).
'use strict';

const { CostExplorerClient, GetCostAndUsageCommand } = require('@aws-sdk/client-cost-explorer');
const { CloudWatchClient, ListMetricsCommand, GetMetricDataCommand } = require('@aws-sdk/client-cloudwatch');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');

// Cost Explorer's API only exists in us-east-1, regardless of where the
// Lambda itself runs.
const ce = new CostExplorerClient({ region: 'us-east-1' });
const cw = new CloudWatchClient({ region: process.env.AWS_REGION });
const ses = new SESv2Client({ region: process.env.AWS_REGION });

// CloudWatch's always-free ingest allowance (research.md Decision 6/8) — binary GB (2^30 bytes),
// matching the byte math already used for the daily alarm thresholds in modules/logging.
const FREE_TIER_INGEST_BYTES = 5 * 1024 ** 3;

function fmtDate(d) {
  return d.toISOString().slice(0, 10);
}

function fmtGB(bytes) {
  return (bytes / 1024 ** 3).toFixed(2);
}

// Feature 039 — month-to-date AWS/Logs IncomingBytes, summed per environment prefix (e.g.
// "/landfall/dev", "/landfall/prod"). CloudWatch metrics have no server-side prefix filter, so
// this discovers the actual log-group dimension values via ListMetrics (free, eventually
// consistent) and filters client-side, then sums each group's daily Sum via GetMetricData —
// mirroring the same per-group-then-SUM shape modules/logging's own alarm uses.
async function getLogVolumeByPrefix(prefixes, startTime, endTime) {
  if (prefixes.length === 0) {
    return { lines: [], totalBytes: 0 };
  }

  const allGroupNames = [];
  let nextToken;
  do {
    const resp = await cw.send(
      new ListMetricsCommand({
        Namespace: 'AWS/Logs',
        MetricName: 'IncomingBytes',
        NextToken: nextToken,
      }),
    );
    for (const m of resp.Metrics ?? []) {
      const dim = (m.Dimensions ?? []).find((d) => d.Name === 'LogGroupName');
      if (dim?.Value) allGroupNames.push(dim.Value);
    }
    nextToken = resp.NextToken;
  } while (nextToken);

  const groupsByPrefix = {};
  for (const prefix of prefixes) {
    groupsByPrefix[prefix] = allGroupNames.filter((name) => name.startsWith(`${prefix}/`));
  }
  const allGroups = Object.values(groupsByPrefix).flat();

  if (allGroups.length === 0) {
    // Normal on a brand-new environment before its first log line ever ships.
    return { lines: prefixes.map((p) => `  ${p}: 0.00 GB (no log groups reporting data yet)`), totalBytes: 0 };
  }

  const queries = allGroups.map((name, i) => ({
    Id: `g${i}`,
    MetricStat: {
      Metric: {
        Namespace: 'AWS/Logs',
        MetricName: 'IncomingBytes',
        Dimensions: [{ Name: 'LogGroupName', Value: name }],
      },
      Period: 86400, // daily buckets, summed below — mirrors the alarm's own period
      Stat: 'Sum',
    },
    ReturnData: true,
  }));

  const bytesByGroup = {};
  const result = await cw.send(
    new GetMetricDataCommand({
      MetricDataQueries: queries,
      StartTime: startTime,
      EndTime: endTime,
      ScanBy: 'TimestampAscending',
    }),
  );
  for (const r of result.MetricDataResults ?? []) {
    const idx = Number(r.Id.slice(1));
    bytesByGroup[allGroups[idx]] = (r.Values ?? []).reduce((sum, v) => sum + v, 0);
  }

  let totalBytes = 0;
  const lines = prefixes.map((prefix) => {
    const bytes = groupsByPrefix[prefix].reduce((sum, name) => sum + (bytesByGroup[name] ?? 0), 0);
    totalBytes += bytes;
    return `  ${prefix}: ${fmtGB(bytes)} GB`;
  });

  return { lines, totalBytes };
}

exports.handler = async () => {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  // Cost Explorer's End is exclusive — use tomorrow so today's (partial) usage is included.
  const rangeEnd = new Date(now);
  rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 1);

  const timePeriod = { Start: fmtDate(monthStart), End: fmtDate(rangeEnd) };

  let mtdTotal = '0';
  let byService = [];
  let errorNote = null;

  try {
    const [totalResult, byServiceResult] = await Promise.all([
      ce.send(
        new GetCostAndUsageCommand({
          TimePeriod: timePeriod,
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
        }),
      ),
      ce.send(
        new GetCostAndUsageCommand({
          TimePeriod: timePeriod,
          Granularity: 'MONTHLY',
          Metrics: ['UnblendedCost'],
          GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
        }),
      ),
    ]);

    mtdTotal = totalResult.ResultsByTime?.[0]?.Total?.UnblendedCost?.Amount ?? '0';
    const groups = byServiceResult.ResultsByTime?.[0]?.Groups ?? [];
    byService = groups
      .map((g) => ({ name: g.Keys[0], amount: parseFloat(g.Metrics.UnblendedCost.Amount) }))
      .filter((s) => s.amount > 0.0001)
      .sort((a, b) => b.amount - a.amount);
  } catch (err) {
    // Cost Explorer can genuinely have no data yet for a very new account/day
    // (DataUnavailableException) — report that plainly instead of failing
    // the whole run (and therefore never emailing at all).
    errorNote = `Cost Explorer returned an error: ${err.name || 'Error'} — ${err.message || err}`;
  }

  const budgetLimit = parseFloat(process.env.BUDGET_LIMIT_USD || '200');
  const total = parseFloat(mtdTotal) || 0;
  const pct = budgetLimit > 0 ? ((total / budgetLimit) * 100).toFixed(2) : 'n/a';

  const serviceLines = byService.length
    ? byService.map((s) => `  ${s.name}: $${s.amount.toFixed(4)}`).join('\n')
    : '  (no non-zero cost line items yet — normal in the first ~24h of a new account)';

  // Feature 039 — "Log volume (month-to-date)" section. Wrapped in its OWN try/catch, exactly
  // like the Cost Explorer block above: a CloudWatch failure must never prevent the cost email
  // from sending at all.
  let logVolumeLines = [];
  let logVolumeErrorNote = null;
  const logGroupPrefixes = (process.env.LOG_GROUP_PREFIXES || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  try {
    const { lines, totalBytes } = await getLogVolumeByPrefix(logGroupPrefixes, monthStart, now);
    logVolumeLines = lines;
    if (lines.length > 0) {
      const pctOfFreeTier = ((totalBytes / FREE_TIER_INGEST_BYTES) * 100).toFixed(1);
      logVolumeLines = [
        ...lines,
        `  total: ${fmtGB(totalBytes)} GB of 5 GB free-tier ingest (${pctOfFreeTier}%)`,
      ];
    }
  } catch (err) {
    logVolumeErrorNote = `Log volume lookup returned an error: ${err.name || 'Error'} — ${err.message || err}`;
  }

  const logVolumeSection = logVolumeLines.length
    ? logVolumeLines.join('\n')
    : '  (no LOG_GROUP_PREFIXES configured)';

  const bodyText = [
    `Landfall AWS cost report — ${fmtDate(now)} ${now.toISOString().slice(11, 16)} UTC`,
    '',
    `Month-to-date total: $${total.toFixed(4)} (${pct}% of $${budgetLimit} budget)`,
    '',
    'By service:',
    serviceLines,
    '',
    'Log volume (month-to-date):',
    logVolumeSection,
    errorNote ? `\nNote: ${errorNote}` : '',
    logVolumeErrorNote ? `\nNote: ${logVolumeErrorNote}` : '',
  ].join('\n');

  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: process.env.FROM_EMAIL,
      Destination: { ToAddresses: [process.env.TO_EMAIL] },
      Content: {
        Simple: {
          Subject: { Data: `Landfall AWS cost report — $${total.toFixed(2)} MTD (${pct}%)` },
          Body: { Text: { Data: bodyText } },
        },
      },
    }),
  );

  return { statusCode: 200, body: 'sent' };
};
