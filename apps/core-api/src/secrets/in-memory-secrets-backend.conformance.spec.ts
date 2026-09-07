// in-memory-secrets-backend.conformance.spec.ts — runs the shared
// SecretsBackend battery (./conformance/secrets-backend-conformance.ts)
// against InMemorySecretsBackend (pluggable-core T031). A thin adapter, not a
// reimplementation of the assertions.
import { randomUUID } from 'node:crypto';
import { InMemorySecretsBackend } from '../integrations/in-memory-secrets-backend';
import { runSecretsBackendConformance } from './conformance/secrets-backend-conformance';

const backend = new InMemorySecretsBackend('test');

runSecretsBackendConformance(() => ({
  backend,
  freshRef: () => `landfall/conformance/${randomUUID()}/integrations/test`,
}));
