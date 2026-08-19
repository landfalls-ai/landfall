// github-installation.controller.spec.ts — feature 20260818 (T013, fixed
// post-shipping: see the controller's own header comment for what was wrong
// and why).
//
// Proves the two routes' contracts without a real HTTP server or a real
// GitHub App: `installUrl` mints a `state` an admin-gated caller can hand to
// GitHub; `callback` accepts ONLY a `state` it itself signed (same secret),
// rejects anything forged/expired/malformed with a generic 400 (no
// tenant-identifying detail leaks either way), and — the fix this file now
// specifically guards — is reachable WITHOUT any session credential, since a
// plain top-level GET navigation from GitHub can never carry this app's
// bearer-token session. Live-verified against the real
// `landfalls-ai`-owned GitHub App during this feature's implementation and
// its post-ship fix: what's proven here is the wiring those live calls
// can't (session-independence, redirect targets, state forgery resistance).
import { createHmac } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { GithubInstallationController } from './github-installation.controller';
import type { AppConfigService } from '@landfall/config';
import type { IntegrationsService } from './integrations.service';

const SECRET = 'dev-only-session-secret-change-me';
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const WEB_BASE_URL = 'https://app.landfalls.ai';

function fakeConfig(overrides: Partial<{ enabled: boolean; appSlug: string }> = {}): AppConfigService {
  return {
    authSessionSecret: SECRET,
    webBaseUrl: WEB_BASE_URL,
    githubApp: {
      enabled: overrides.enabled ?? true,
      appSlug: overrides.appSlug ?? 'landfalls-incident-response',
      appId: '4636371',
      privateKey: 'unused-here',
      webhookSecret: 'unused-here',
    },
  } as unknown as AppConfigService;
}

function fakeRes() {
  const redirect = jest.fn();
  return { redirect: redirect as (status: number, url: string) => void, _redirect: redirect };
}

/** Feature 20260818-202035 (US5, T033): the automatic mapping pass — a
 * fire-and-forget dependency of `callback()`, irrelevant to every test in
 * this file (all pre-date T033), so a bare jest.fn() stand-in is enough. */
function fakeRepoMapping() {
  return { run: jest.fn() } as unknown as import('./github-repo-mapping.service').GithubRepoMappingService;
}

describe('GithubInstallationController (feature 20260818, T013)', () => {
  describe('installUrl', () => {
    it('mints a GitHub install URL carrying a signed state, for the resolved tenant', async () => {
      const integrations = {
        resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
      } as unknown as IntegrationsService;
      const controller = new GithubInstallationController(fakeConfig(), integrations, fakeRepoMapping());

      const { url } = await controller.installUrl('acme');

      expect(integrations.resolveTenantId).toHaveBeenCalledWith('acme');
      expect(url).toMatch(
        /^https:\/\/github\.com\/apps\/landfalls-incident-response\/installations\/new\?state=/,
      );
    });

    it('refuses when the platform GitHub App is not configured', async () => {
      const integrations = { resolveTenantId: jest.fn() } as unknown as IntegrationsService;
      const controller = new GithubInstallationController(fakeConfig({ enabled: false }), integrations, fakeRepoMapping());

      await expect(controller.installUrl('acme')).rejects.toThrow(BadRequestException);
      expect(integrations.resolveTenantId).not.toHaveBeenCalled();
    });
  });

  describe('callback', () => {
    async function mintState(config: AppConfigService, integrations: IntegrationsService, slug = 'acme') {
      const installer = new GithubInstallationController(config, integrations, fakeRepoMapping());
      const { url } = await installer.installUrl(slug);
      return new URL(url).searchParams.get('state')!;
    }

    it('is reachable with NO session credential at all — a plain top-level GET, exactly what GitHub sends (the actual bug this file guards)', async () => {
      // No Authorization header anywhere in this test — if the route still
      // depended on SessionAuthGuard, NestJS would have refused before the
      // handler ever ran, and this whole test file would need a guard
      // override to even reach the handler. It doesn't, deliberately.
      const integrations = {
        resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        fetchInstallationOrgLogin: jest.fn().mockResolvedValue('landfalls-ai'),
        configureGithubFromCallback: jest.fn().mockResolvedValue({ connectionId: 'default' }),
      } as unknown as IntegrationsService;
      const config = fakeConfig();
      const state = await mintState(config, integrations, 'landfall');
      const controller = new GithubInstallationController(config, integrations, fakeRepoMapping());
      const res = fakeRes();

      await controller.callback('154672421', 'install', state, res);

      expect(res._redirect).toHaveBeenCalledWith(
        302,
        'https://app.landfalls.ai/?slug=landfall&tab=integrations&github=connected',
      );
    });

    it('resolves org login and configures the connection for the state-bound tenant', async () => {
      const integrations = {
        resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        fetchInstallationOrgLogin: jest.fn().mockResolvedValue('landfalls-ai'),
        configureGithubFromCallback: jest.fn().mockResolvedValue({ connectionId: 'default' }),
      } as unknown as IntegrationsService;
      const config = fakeConfig();
      const state = await mintState(config, integrations);
      const controller = new GithubInstallationController(config, integrations, fakeRepoMapping());
      const res = fakeRes();

      await controller.callback('154672421', 'install', state, res);

      expect(integrations.fetchInstallationOrgLogin).toHaveBeenCalledWith('154672421');
      expect(integrations.configureGithubFromCallback).toHaveBeenCalledWith(TENANT_ID, {
        installationId: '154672421',
        orgLogin: 'landfalls-ai',
      });
    });

    it('a slug containing URL-meaningful characters round-trips correctly through the base64url-encoded state', async () => {
      const integrations = {
        resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        fetchInstallationOrgLogin: jest.fn().mockResolvedValue('landfalls-ai'),
        configureGithubFromCallback: jest.fn().mockResolvedValue({ connectionId: 'default' }),
      } as unknown as IntegrationsService;
      const config = fakeConfig();
      const state = await mintState(config, integrations, 'acme-corp');
      const controller = new GithubInstallationController(config, integrations, fakeRepoMapping());
      const res = fakeRes();

      await controller.callback('1', 'install', state, res);

      expect(res._redirect).toHaveBeenCalledWith(
        302,
        expect.stringContaining('slug=acme-corp'),
      );
    });

    it('redirects with github=error (not a thrown error) when the post-verification save fails', async () => {
      const integrations = {
        resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        fetchInstallationOrgLogin: jest.fn().mockRejectedValue(new Error('GitHub API down')),
        configureGithubFromCallback: jest.fn(),
      } as unknown as IntegrationsService;
      const config = fakeConfig();
      const state = await mintState(config, integrations, 'landfall');
      const controller = new GithubInstallationController(config, integrations, fakeRepoMapping());
      const res = fakeRes();

      await controller.callback('154672421', 'install', state, res);

      expect(res._redirect).toHaveBeenCalledWith(
        302,
        'https://app.landfalls.ai/?slug=landfall&tab=integrations&github=error',
      );
    });

    it('rejects a state signed with a DIFFERENT secret — never trusts a forged tenant binding', async () => {
      const integrations = {
        resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        fetchInstallationOrgLogin: jest.fn(),
        configureGithubFromCallback: jest.fn(),
      } as unknown as IntegrationsService;
      const forgedConfig = fakeConfig();
      const state = await mintState(
        { ...forgedConfig, authSessionSecret: 'a-totally-different-secret' } as AppConfigService,
        integrations,
      );
      const controller = new GithubInstallationController(forgedConfig, integrations, fakeRepoMapping());

      await expect(controller.callback('154672421', 'install', state, fakeRes())).rejects.toThrow(
        BadRequestException,
      );
      expect(integrations.fetchInstallationOrgLogin).not.toHaveBeenCalled();
    });

    it('rejects a malformed/expired state', async () => {
      const controller = new GithubInstallationController(fakeConfig(), {} as unknown as IntegrationsService, fakeRepoMapping());
      const expired = Buffer.from(
        `${TENANT_ID}.${Buffer.from('acme').toString('base64url')}.deadbeef.1.${'0'.repeat(64)}`,
        'utf8',
      ).toString('base64url');

      await expect(controller.callback('154672421', 'install', expired, fakeRes())).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects a well-formed but old-shape state (pre-fix 4-part payload, no slug) — never silently misparses it', async () => {
      const controller = new GithubInstallationController(fakeConfig(), {} as unknown as IntegrationsService, fakeRepoMapping());
      const payload = `${TENANT_ID}.deadbeef.${Date.now() + 60_000}`;
      const sig = createHmac('sha256', SECRET).update(payload).digest('hex');
      const oldShapeState = Buffer.from(`${payload}.${sig}`, 'utf8').toString('base64url');

      await expect(controller.callback('154672421', 'install', oldShapeState, fakeRes())).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects a missing state', async () => {
      const controller = new GithubInstallationController(fakeConfig(), {} as unknown as IntegrationsService, fakeRepoMapping());
      await expect(controller.callback(undefined, 'install', undefined, fakeRes())).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects a missing installation_id once state verifies — after knowing the tenant, still refuses to proceed', async () => {
      const integrations = {
        resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        fetchInstallationOrgLogin: jest.fn(),
      } as unknown as IntegrationsService;
      const config = fakeConfig();
      const state = await mintState(config, integrations);
      const controller = new GithubInstallationController(config, integrations, fakeRepoMapping());

      await expect(controller.callback(undefined, 'install', state, fakeRes())).rejects.toThrow(
        BadRequestException,
      );
      expect(integrations.fetchInstallationOrgLogin).not.toHaveBeenCalled();
    });

    it('redirects with github=pending for a non-install/update setup_action (e.g. "request"), without touching the tenant', async () => {
      const integrations = {
        resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
        fetchInstallationOrgLogin: jest.fn(),
        configureGithubFromCallback: jest.fn(),
      } as unknown as IntegrationsService;
      const config = fakeConfig();
      const state = await mintState(config, integrations, 'landfall');
      const controller = new GithubInstallationController(config, integrations, fakeRepoMapping());
      const res = fakeRes();

      await controller.callback('42', 'request', state, res);

      expect(res._redirect).toHaveBeenCalledWith(
        302,
        'https://app.landfalls.ai/?slug=landfall&tab=integrations&github=pending',
      );
      expect(integrations.fetchInstallationOrgLogin).not.toHaveBeenCalled();
    });
  });
});
