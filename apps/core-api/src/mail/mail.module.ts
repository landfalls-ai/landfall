// mail.module.ts — binds the one MailTransport per process (pluggable-core
// T014, plugin-contract.md §2: exactly one provider entry, resolved from the
// MAIL_TRANSPORT selector).
//
// GLOBAL on purpose, following AnalyticsModule's reasoning: MailerService is
// provided directly by OnboardingModule, IncidentsModule, IntegrationsModule
// and CxiGrpcServerModule rather than imported from one place, so every one of
// those would otherwise need its own MailModule import — and a forgotten one
// is a boot failure on a module nobody edits for mail's sake. Each root module
// (app, ingest, gateway, worker, cxi-grpc-server) registers it once.
import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { MailTransport } from './mail-transport.port';
import { resolveMailTransport } from './resolve-mail-transport';

@Global()
@Module({
  providers: [
    { provide: MailTransport, useFactory: resolveMailTransport, inject: [AppConfigService] },
  ],
  exports: [MailTransport],
})
export class MailModule {}
