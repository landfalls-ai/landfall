// The per-connection "plain http to a private address" opt-in: its reader fails
// closed, and exactly the four self-hosted providers expose it as a non-secret,
// optional, off-by-default field.
import {
  ALLOW_PLAIN_HTTP_PRIVATE_KEY,
  allowsPlainHttpToPrivate,
  GrafanaIntegrationAdapter,
  LokiIntegrationAdapter,
  partitionSecrets,
  PrometheusIntegrationAdapter,
  readRemoteSourceConnection,
  RemoteSourceIntegrationAdapter,
  DatadogIntegrationAdapter,
} from '../src';

describe('allowsPlainHttpToPrivate', () => {
  it.each([
    [{ allowPlainHttpPrivate: true }, true],
    [{ allowPlainHttpPrivate: 'true' }, true],
    [{ allowPlainHttpPrivate: ' TRUE ' }, true],
    [{ allowPlainHttpPrivate: false }, false],
    [{ allowPlainHttpPrivate: 'false' }, false],
    [{ allowPlainHttpPrivate: 'yes' }, false],
    [{ allowPlainHttpPrivate: 1 }, false],
    [{}, false],
    [undefined, false],
  ])('%j -> %s', (config, expected) => {
    expect(allowsPlainHttpToPrivate(config as Record<string, unknown> | undefined)).toBe(expected);
  });
});

describe('the allowPlainHttpPrivate field', () => {
  it.each([
    ['prometheus', new PrometheusIntegrationAdapter()],
    ['loki', new LokiIntegrationAdapter()],
    ['grafana', new GrafanaIntegrationAdapter()],
    ['remote-source', new RemoteSourceIntegrationAdapter()],
  ])('%s exposes it as an optional, non-secret checkbox', (_id, adapter) => {
    const field = adapter.configSchema.fields.find((f) => f.key === ALLOW_PLAIN_HTTP_PRIVATE_KEY);
    expect(field).toMatchObject({ type: 'boolean', required: false });
    expect(field?.label).toBe('Allow plain http to a private address (this network only)');
    // Non-secret: stored in plain config where the credential resolver reads it.
    const { nonSecrets, secrets } = partitionSecrets(adapter.configSchema, { allowPlainHttpPrivate: true });
    expect(nonSecrets).toEqual({ allowPlainHttpPrivate: true });
    expect(secrets).toEqual({});
  });

  it('is not offered on a hosted SaaS provider', () => {
    const fields = new DatadogIntegrationAdapter().configSchema.fields.map((f) => f.key);
    expect(fields).not.toContain(ALLOW_PLAIN_HTTP_PRIVATE_KEY);
  });

  it('reaches the remote connection only for the http transport', () => {
    const http = readRemoteSourceConnection({ baseUrl: 'http://10.0.1.60:8080', transport: 'http', allowPlainHttpPrivate: 'true' });
    expect(http.ok && http.value.allowPlainHttpPrivate).toBe(true);
    const grpc = readRemoteSourceConnection({ baseUrl: 'grpc://10.0.1.60:9000', transport: 'grpc', allowPlainHttpPrivate: true });
    expect(grpc.ok && grpc.value.allowPlainHttpPrivate).toBeUndefined();
    const off = readRemoteSourceConnection({ baseUrl: 'http://10.0.1.60:8080', transport: 'http' });
    expect(off.ok && off.value.allowPlainHttpPrivate).toBeUndefined();
  });
});
