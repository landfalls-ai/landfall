// ai-guardrails-wiring.spec.ts: the guard is injected `@Optional()` everywhere, so a module graph that
// forgot to import it would not fail: it would silently run every model call unmetered. This builds the
// real graphs the deployed processes use and asserts each model call site actually received the guard.
import { Test } from '@nestjs/testing';

function stubEnvironment(): void {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL ??= 'postgresql://u:p@127.0.0.1:1/db';
  process.env.REDIS_URL ??= 'redis://127.0.0.1:1';
  process.env.NATS_URL ??= 'nats://127.0.0.1:1';
  process.env.OPENFGA_API_URL ??= 'http://127.0.0.1:1';
  process.env.KEYCLOAK_URL ??= 'http://127.0.0.1:1';
  process.env.SMTP_HOST ??= '127.0.0.1';
  process.env.SMTP_PORT ??= '1';
  process.env.PUBLIC_BASE_URL ??= 'http://localhost:3000';
  process.env.STRIPE_API_BASE ??= 'http://127.0.0.1:1';
  process.env.STRIPE_WEBHOOK_SECRET ??= 'whsec_test';
  process.env.INTEGRATION_SECRETS_BACKEND ??= 'memory';
  process.env.AUTH_SESSION_SECRET ??= 'a'.repeat(48);
  process.env.WIDGET_TOKEN_SECRET ??= 'w'.repeat(48);
}

/** Every class that makes a model call, or enforces a cap, and the property the guard is injected into. */
function consumers() {
  const m = (path: string, name: string) => (require(path) as Record<string, new (...a: never[]) => unknown>)[name];
  return [
    ['DiagnosisService', m('../diagnosis/diagnosis.service', 'DiagnosisService')],
    ['ChatReactionService', m('../diagnosis/chat-reaction.service', 'ChatReactionService')],
    ['OrgLearningService', m('../org-memory/org-learning.service', 'OrgLearningService')],
    ['IncidentsService', m('../incidents/incidents.service', 'IncidentsService')],
    ['InvitationsService', m('../invitations/invitations.service', 'InvitationsService')],
    ['WidgetBuildService', m('../dashboards/widget-build.service', 'WidgetBuildService')],
  ] as const;
}

describe('the AI guard reaches every call site in the real module graphs', () => {
  it('AppModule (the API)', async () => {
    stubEnvironment();
    const { AppModule } = require('../app.module') as typeof import('../app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    for (const [name, cls] of consumers()) {
      const instance = moduleRef.get(cls, { strict: false }) as { guardrails?: unknown };
      expect([name, instance.guardrails !== undefined]).toEqual([name, true]);
    }
    await moduleRef.close();
  }, 120_000);

  it('WorkerAppModule (the background worker, which runs the queued diagnosis and the learning pass)', async () => {
    stubEnvironment();
    const { WorkerAppModule } = require('../worker/worker-app.module') as typeof import('../worker/worker-app.module');
    const moduleRef = await Test.createTestingModule({ imports: [WorkerAppModule] }).compile();
    const worker = [
      ...consumers().filter(([name]) => ['DiagnosisService', 'ChatReactionService', 'OrgLearningService'].includes(name)),
      ['ArchitectureIngestConsumerService', (require('../architecture-map/architecture-ingest-consumer.service') as Record<string, new () => unknown>)['ArchitectureIngestConsumerService']],
    ] as const;
    for (const [name, cls] of worker) {
      const instance = moduleRef.get(cls, { strict: false }) as { guardrails?: unknown };
      expect([name, instance.guardrails !== undefined]).toEqual([name, true]);
    }
    await moduleRef.close();
  }, 120_000);
});
