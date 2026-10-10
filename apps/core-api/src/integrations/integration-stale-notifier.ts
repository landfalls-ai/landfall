// integration-stale-notifier.ts: "an integration went quiet" mail to an organization's
// owners and admins (feature 048 follow-up), shared since specs/20261003-020000-k8s-cluster-agent
// (task S5, senior design review S4). It used to be `IntegrationsService`'s private
// `notifyStaleIntegration`; the cluster agent liveness sweep needs the same mail when a
// connected agent goes Unreachable, so the sending half lives here and each caller keeps
// its own rule for WHEN to send (the health check: a transition or a 24 h cooldown; the
// sweep: once per transition to Unreachable).
//
// Best-effort twice over: lookups are caught here, and MailerService swallows delivery
// failures. A caller never fails on mail.
import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { integrationStaleEmail } from '@landfall/email-templates';
import { MailerService } from '../onboarding/mailer.service';
import { errorMessage } from '../common/error-message';

export interface StaleIntegrationNotice {
  slug: string;
  tenantId: string;
  /** The provider's display name ("Kubernetes cluster"). */
  providerName: string;
  /** The connection's name, when it is a named one ("default" is noise and is left out). */
  connectionName: string | null;
  detail: string | null;
  /** For the log line only. */
  integrationId: string;
  connectionId: string;
}

@Injectable()
export class IntegrationStaleNotifier {
  private readonly logger = new Logger(IntegrationStaleNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
    private readonly config: AppConfigService,
  ) {}

  async notify(notice: StaleIntegrationNotice): Promise<void> {
    try {
      const admins = await withTenant(this.prisma, notice.tenantId, (tx) =>
        tx.membership.findMany({
          where: {
            tenantId: notice.tenantId,
            status: 'active',
            role: { key: { in: ['owner', 'admin'] } },
          },
          select: { user: { select: { email: true } } },
        }),
      );
      const emails = [...new Set(admins.map((m) => m.user.email).filter(Boolean))];
      if (emails.length === 0) return;

      // A link into the web app, so the web address, never the API's host.
      const base = this.config.webBaseUrl.replace(/\/$/, '');
      const email = integrationStaleEmail({
        integrationsUrl: `${base}/?org=1&slug=${encodeURIComponent(notice.slug)}&tab=integrations`,
        providerName: notice.providerName,
        connectionName: notice.connectionName,
        detail: notice.detail,
      });
      for (const to of emails) {
        await this.mailer.send(to, email);
      }
    } catch (error) {
      this.logger.warn(
        `Could not send integration-stale email for ${notice.integrationId}/${notice.connectionId}: ${errorMessage(error)}`,
      );
    }
  }
}
