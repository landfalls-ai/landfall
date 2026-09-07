// resolve-secrets-backend.ts — INTEGRATION_SECRETS_BACKEND -> SecretsBackend
// (pluggable-core T028, contracts/plugin-contract.md §3, research.md R7).
//
// This is the ONE copy of the switch that used to live twice — in
// `integrations.module.ts` and `tenant-idp.module.ts` — which meant
// `memory` produced two disjoint stores (senior review F16). A plain function
// so it is unit-testable without the DI graph; `SecretsModule` binds it once.
import type { AppConfigService } from '@landfall/config';
import { SecretsBackend } from '../integrations/secrets-backend.port';
import { AwsSecretsManagerBackend } from '../integrations/aws-secrets-manager-backend';
import { InMemorySecretsBackend } from '../integrations/in-memory-secrets-backend';
import { VaultSecretsBackend } from './vault-secrets-backend';

export const SECRETS_BACKENDS = ['aws', 'memory', 'vault'] as const;

export function resolveSecretsBackend(config: AppConfigService): SecretsBackend {
  const backend: string = config.integrationSecrets.backend;
  switch (backend) {
    case 'aws':
      return new AwsSecretsManagerBackend(config);
    case 'memory':
      return new InMemorySecretsBackend(config.nodeEnv);
    case 'vault': {
      const { addr, token, mount } = config.vault;
      if (!addr.trim()) {
        throw new Error(
          'INTEGRATION_SECRETS_BACKEND=vault requires VAULT_ADDR (e.g. http://localhost:8200)',
        );
      }
      if (!token.trim()) {
        throw new Error('INTEGRATION_SECRETS_BACKEND=vault requires VAULT_TOKEN');
      }
      return new VaultSecretsBackend({ addr, token, mount });
    }
    default:
      throw new Error(
        `INTEGRATION_SECRETS_BACKEND=${JSON.stringify(backend)} is not supported; accepted values: ${SECRETS_BACKENDS.join(', ')}`,
      );
  }
}
