/**
 * "Landfall lost access to {Provider}" — the only unprompted email in the set.
 *
 * Credentials expire quietly. Without this, the first anyone learns of it is
 * mid-incident, when the agent cannot read the one dashboard that would have
 * explained the outage — which is the worst possible moment to discover a
 * config problem and the least possible time to fix one.
 *
 * So the copy leads with the operational consequence, not the config change:
 * what the agent can no longer see. "Your integration is unhealthy" is a
 * status; "Landfall can no longer read your CloudWatch metrics during an
 * incident" is a reason to act now.
 *
 * It is the storm sprite on the WATCH amber rather than the STORM red on
 * purpose. Nothing is broken and nothing is on fire — a capability has been
 * lost, and the reader should feel prompted rather than alarmed. Reserve red
 * for a live incident, or it stops meaning one.
 */

import {
  button,
  dataLine,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  singleLine,
  spacer,
} from '../components';
import { renderEmail } from '../layout';
import { renderText, type RenderedEmail } from '../rendered-email';
import { ICON_STORM } from '../sprites';
import { INK, INK_MUTED, WATCH } from '../tokens';

export interface IntegrationStaleInput {
  /** Link to this organization's integrations settings. */
  integrationsUrl: string;
  /** Human-readable provider name, e.g. "Datadog". */
  providerName: string;
  /**
   * The named connection, when the tenant has more than one for this provider
   * (feature 046). Omitted for the single-connection case, where naming
   * "default" would be noise.
   */
  connectionName?: string | null;
  /**
   * The provider's own error, when there is one worth repeating. Displayed as
   * a diagnostic, never as the headline — it is written for an operator, not
   * for whoever happens to open this email.
   */
  detail?: string | null;
}

export function integrationStaleEmail(input: IntegrationStaleInput): RenderedEmail {
  const providerName = singleLine(input.providerName, 48) || 'an integration';
  const connectionName = singleLine(input.connectionName ?? '', 48);
  const detail = singleLine(input.detail ?? '', 160);
  const target =
    connectionName.length > 0 ? `${providerName} (${connectionName})` : providerName;

  const body =
    eyebrow('Action needed') +
    heading(`Reconnect ${providerName}`) +
    paragraph(
      `Landfall's last health check against ${target} failed, so it is no longer a source the agents can read. ` +
        'Until it is reconnected, anything that would have come from it is simply missing from an investigation — ' +
        'not flagged, not estimated, just absent.',
    ) +
    (detail.length > 0 ? dataLine(`Provider said: ${detail}`) + spacer(12) : spacer(6)) +
    button(`Reconnect ${providerName}`, input.integrationsUrl, { background: WATCH, color: INK }) +
    linkFallback(input.integrationsUrl) +
    spacer(18) +
    paragraph(
      'Most often this is an expired key or a rotated credential. Nothing else about your organization is affected, ' +
        'and no incident data was lost.',
      { size: 13, color: INK_MUTED, margin: '0' },
    );

  const subject = `Landfall lost access to ${providerName}`;

  return {
    subject,
    html: renderEmail({
      subject,
      preheader: `${target} failed its health check — the agents can no longer read it.`,
      navLabel: 'Integrations',
      hero: {
        eyebrow: 'Weather warning',
        heading: 'A signal has gone dark.',
        lead: `Landfall can no longer reach ${target}. Reconnecting it now costs a minute; discovering it mid-incident costs a great deal more.`,
        sprite: ICON_STORM,
      },
      body,
      footerNote:
        'You received this because you administer this organization on Landfall. It is sent at most once a week per integration.',
    }),
    text: renderText({
      heading: `Reconnect ${providerName}`,
      lines: [
        `Landfall's last health check against ${target} failed, so it is no longer`,
        'a source the agents can read. Until it is reconnected, anything that would',
        'have come from it is simply missing from an investigation — not flagged,',
        'not estimated, just absent.',
        ...(detail.length > 0 ? ['', `Provider said: ${detail}`] : []),
        '',
        'Most often this is an expired key or a rotated credential. Nothing else',
        'about your organization is affected, and no incident data was lost.',
      ],
      url: input.integrationsUrl,
      urlLabel: `Reconnect ${providerName}`,
      footerNote:
        'You received this because you administer this organization on Landfall. It is sent at most once a week per integration.',
    }),
  };
}
