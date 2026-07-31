// in-memory-secrets-backend.ts — test-only SecretsBackend (feature 041, FR-012).
// Selected via INTEGRATION_SECRETS_BACKEND=memory. Refuses to construct in a
// production configuration so a real deploy can never silently hold tenant
// secrets in a process Map (the exact bug this feature exists to fix).
import { Injectable } from '@nestjs/common';
import { SecretsBackend } from './secrets-backend.port';

@Injectable()
export class InMemorySecretsBackend extends SecretsBackend {
  private readonly byRef = new Map<string, Record<string, string>>();

  constructor(nodeEnv: string) {
    super();
    if (nodeEnv === 'production') {
      throw new Error('InMemorySecretsBackend must never be used in production (FR-012)');
    }
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async put(ref: string, secrets: Record<string, string>): Promise<string> {
    this.byRef.set(ref, { ...secrets });
    return ref;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async get(ref: string): Promise<Record<string, string>> {
    return { ...(this.byRef.get(ref) ?? {}) };
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async delete(ref: string): Promise<void> {
    this.byRef.delete(ref);
  }
}
