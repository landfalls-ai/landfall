// Daily/twice-daily AWS cost report (feature 039). Queries Cost Explorer for
// month-to-date spend (total + by service) and emails a plain-text summary
// via SES. Triggered on a schedule by EventBridge Scheduler — see main.tf.
'use strict';

const { CostExplorerClient, GetCostAndUsageCommand } = require('@aws-sdk/client-cost-explorer');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');

// Cost Explorer's API only exists in us-east-1, regardless of where the
// Lambda itself runs.
const ce = new CostExplorerClient({ region: 'us-east-1' });
const ses = new SESv2Client({ region: process.env.AWS_REGION });

function fmtDate(d) {
  return d.toISOString().slice(0, 10);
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

  const bodyText = [
    `Landfall AWS cost report — ${fmtDate(now)} ${now.toISOString().slice(11, 16)} UTC`,
    '',
    `Month-to-date total: $${total.toFixed(4)} (${pct}% of $${budgetLimit} budget)`,
    '',
    'By service:',
    serviceLines,
    errorNote ? `\nNote: ${errorNote}` : '',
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
