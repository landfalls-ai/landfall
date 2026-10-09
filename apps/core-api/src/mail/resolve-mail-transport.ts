// resolve-mail-transport.ts — the MAIL_TRANSPORT selection logic (pluggable-
// core T014, plugin-contract.md §3), a plain function kept out of the module's
// useFactory arrow for the same reason `edge/resolve-context-driver.ts` is:
// a config-error path should be unit-testable without building the DI graph.
//
// Fails closed: the default `smtp` reproduces today's MailerService wiring
// exactly; `memory` binds the recording fake (which itself refuses production);
// anything else throws naming the variable and its accepted values, never a
// silent fallback.
import type { AppConfigService } from '@landfall/config';
import { InMemoryMailTransport } from './in-memory-mail-transport';
import type { MailTransport } from './mail-transport.port';
import { SmtpMailTransport } from './smtp-mail-transport';

export const MAIL_TRANSPORT_VALUES = ['smtp', 'memory'] as const;

export function resolveMailTransport(config: AppConfigService): MailTransport {
  const selected: string = config.mailTransport;
  switch (selected) {
    case 'smtp':
      return new SmtpMailTransport(config);
    case 'memory':
      // The validated NODE_ENV, not a raw process.env read, so the production
      // refusal is decided by the same config every other selector uses.
      return new InMemoryMailTransport(config.nodeEnv);
    default:
      throw new Error(
        `MAIL_TRANSPORT=${JSON.stringify(selected)} is not a supported mail transport; ` +
          `accepted values: ${MAIL_TRANSPORT_VALUES.join(', ')}`,
      );
  }
}
