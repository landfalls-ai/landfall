// vault-secrets-backend.ts — the `vault` arm of SecretsBackend (pluggable-core
// T030, research.md R7). Talks KV v2 over plain `fetch` to OpenBao or HashiCorp
// Vault (the API is identical for the three calls used here), so no client
// dependency: `node-vault` is unmaintained relative to this surface.
//
//   put    -> POST   ${addr}/v1/${mount}/data/landfall/${ref}     { data: secrets }
//   get    -> GET    ${addr}/v1/${mount}/data/landfall/${ref}     -> data.data
//   delete -> DELETE ${addr}/v1/${mount}/metadata/landfall/${ref} (all versions)
//
// Semantics match AwsSecretsManagerBackend exactly: `get` of a missing entry
// returns `{}` (the port's documented contract — the AWS backend maps
// ResourceNotFoundException to `{}`); any other failure THROWS so callers fail
// closed (FR-015); `delete` is idempotent. Secret values never touch Postgres.
import { Logger } from '@nestjs/common';
import { SecretsBackend } from '../integrations/secrets-backend.port';

export interface VaultSecretsBackendOptions {
  /** Base address, e.g. `http://localhost:8200`. */
  addr: string;
  /** Token sent as `X-Vault-Token`. */
  token: string;
  /** KV v2 mount name; OpenBao/Vault dev mode mounts `secret` by default. */
  mount: string;
}

/** A Vault/OpenBao call failed with a status this backend does not absorb. */
export class VaultSecretsBackendError extends Error {
  constructor(
    readonly op: 'put' | 'get' | 'delete',
    readonly status: number,
    detail: string,
  ) {
    super(`Vault ${op} failed with HTTP ${status}: ${detail}`);
    this.name = 'VaultSecretsBackendError';
  }
}

/** The backend was constructed without an address or token. */
export class VaultSecretsBackendUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultSecretsBackendUnavailableError';
  }
}

/** Every ref lives under this KV path so a shared mount never collides with
 * anything else stored there. */
const PATH_PREFIX = 'landfall';

export class VaultSecretsBackend extends SecretsBackend {
  private readonly logger = new Logger(VaultSecretsBackend.name);
  private readonly addr: string;
  private readonly token: string;
  private readonly mount: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: VaultSecretsBackendOptions, fetchImpl: typeof fetch = fetch) {
    super();
    const addr = options.addr.trim().replace(/\/+$/, '');
    const token = options.token.trim();
    if (!addr) {
      throw new VaultSecretsBackendUnavailableError(
        'INTEGRATION_SECRETS_BACKEND=vault requires VAULT_ADDR (e.g. http://localhost:8200)',
      );
    }
    if (!token) {
      throw new VaultSecretsBackendUnavailableError(
        'INTEGRATION_SECRETS_BACKEND=vault requires VAULT_TOKEN',
      );
    }
    this.addr = addr;
    this.token = token;
    this.mount = encodeSegments(options.mount.trim() || 'secret');
    this.fetchImpl = fetchImpl;
  }

  async put(ref: string, secrets: Record<string, string>): Promise<string> {
    const res = await this.call('POST', this.dataUrl(ref), { data: secrets });
    if (!res.ok) throw await this.failure('put', res);
    return ref;
  }

  async get(ref: string): Promise<Record<string, string>> {
    const res = await this.call('GET', this.dataUrl(ref));
    if (res.status === 404) return {};
    if (!res.ok) throw await this.failure('get', res);
    const body = (await res.json()) as { data?: { data?: Record<string, string> | null } };
    // A soft-deleted latest version answers 200 with `data.data: null`.
    return { ...(body.data?.data ?? {}) };
  }

  async delete(ref: string): Promise<void> {
    const res = await this.call('DELETE', this.metadataUrl(ref));
    if (res.status === 404 || res.ok) return; // idempotent
    const error = await this.failure('delete', res);
    this.logger.warn(`delete(${ref}) failed: ${error.message}`);
    throw error;
  }

  private dataUrl(ref: string): string {
    return `${this.addr}/v1/${this.mount}/data/${PATH_PREFIX}/${encodeSegments(ref)}`;
  }

  private metadataUrl(ref: string): string {
    return `${this.addr}/v1/${this.mount}/metadata/${PATH_PREFIX}/${encodeSegments(ref)}`;
  }

  private call(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown): Promise<Response> {
    return this.fetchImpl(url, {
      method,
      headers: {
        'X-Vault-Token': this.token,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  private async failure(op: 'put' | 'get' | 'delete', res: Response): Promise<VaultSecretsBackendError> {
    let detail = res.statusText || 'no detail';
    try {
      const body = (await res.json()) as { errors?: string[] };
      if (Array.isArray(body.errors) && body.errors.length > 0) detail = body.errors.join('; ');
    } catch {
      /* non-JSON error body: keep the status text */
    }
    return new VaultSecretsBackendError(op, res.status, detail);
  }
}

/**
 * Encode a slash-separated ref one segment at a time: the `/` separators are
 * real KV path structure (`landfall/tenants/<tenantId>/integrations/...`), but
 * every segment is percent-encoded so a ref can never escape its path or
 * smuggle a query string. Empty segments (from `//` or a trailing slash) are
 * dropped rather than producing a `%2F`-style oddity.
 */
function encodeSegments(path: string): string {
  return path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}
