// agent-token.spec.ts: specs/20261003-020000-k8s-cluster-agent (S3). The token shape the
// contract fixes (`lfa_` + 40 base62), sha256-hex at rest, and the install command the token
// route returns.
import { hashAgentToken, installInstructions, isAgentTokenShape, lastFourOf, mintAgentToken } from './agent-token';
import { agentApiUrlFor } from './cluster-agent-admin.service';

describe('agent token', () => {
  it('mints lfa_ plus 40 base62 characters, each different', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => mintAgentToken()));
    expect(tokens.size).toBe(50);
    for (const t of tokens) expect(t).toMatch(/^lfa_[0-9A-Za-z]{40}$/);
    expect(isAgentTokenShape([...tokens][0])).toBe(true);
    expect(isAgentTokenShape('lfa_short')).toBe(false);
    expect(isAgentTokenShape(`lfx_${'a'.repeat(40)}`)).toBe(false);
  });

  it('stores sha256 hex and shows the last four', () => {
    const token = `lfa_${'A'.repeat(36)}wxyz`;
    expect(hashAgentToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAgentToken(token)).toBe(hashAgentToken(token));
    expect(lastFourOf(token)).toBe('wxyz');
  });

  it('builds the helm install command, insecure only for a plain-http API', () => {
    const https = installInstructions('https://api.landfalls.ai', 'prod-eu', 'lfa_x');
    expect(https.helmInstall).toBe(
      [
        'helm install landfall-agent oci://ghcr.io/landfalls-ai/charts/landfall-agent',
        '  --namespace landfall --create-namespace',
        '  --set landfall.apiUrl=https://api.landfalls.ai',
        '  --set landfall.connectionId=prod-eu',
        '  --set landfall.token=lfa_x',
      ].join(' \\\n'),
    );
    expect(installInstructions('http://host.docker.internal:3002', 'prod-eu', 'lfa_x').helmInstall).toMatch(/--set landfall\.insecure=true$/);
  });

  it('derives the API url from the request unless one is configured', () => {
    expect(agentApiUrlFor('https://api.example.com', { host: 'x' })).toBe('https://api.example.com');
    expect(agentApiUrlFor('', { host: 'api.landfalls.ai', 'x-forwarded-proto': 'https' })).toBe('https://api.landfalls.ai');
    expect(agentApiUrlFor('', { host: 'localhost:3002' })).toBe('http://localhost:3002');
  });
});
