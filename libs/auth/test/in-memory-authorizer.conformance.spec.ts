// in-memory-authorizer.conformance.spec.ts — runs the shared Authorizer
// conformance battery (../conformance/authorizer-conformance.ts) against
// InMemoryAuthorizer, plus the in-memory specifics the battery cannot see.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { AUTHORIZER, incidentObject, orgObject, userSubject, type Authorizer } from '../src/authorizer';
import { InMemoryAuthorizer } from '../src/in-memory-authorizer';
import { resolveAuthorizer } from '../src/resolve-authorizer';
import { OpenFgaService } from '../src/openfga.service';
import type { AppConfigService } from '@landfall/config';
import { runAuthorizerConformance, type AuthorizerConformanceHarness } from '../conformance/authorizer-conformance';

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

const harness: AuthorizerConformanceHarness = {
  authorizer: new InMemoryAuthorizer({ nodeEnv: 'test' }),
  freshTenant: () => ({
    tenantId: randomUUID(),
    userId: randomUUID(),
    otherUserId: randomUUID(),
    incidentId: randomUUID(),
  }),
};

runAuthorizerConformance(() => harness);

describe('InMemoryAuthorizer specifics', () => {
  it('refuses to construct under NODE_ENV=production', () => {
    expect(() => new InMemoryAuthorizer({ nodeEnv: 'production' })).toThrow(/must never be used in production/);
  });

  it('rejects a write the model does not allow, the way OpenFGA does, and keeps the rest', async () => {
    const authz = new InMemoryAuthorizer({ nodeEnv: 'test' });
    const tenant = randomUUID();
    await authz.writeTuples([
      { user: userSubject('u1'), relation: 'owner', object: orgObject(tenant) }, // unknown relation
      { user: orgObject(tenant), relation: 'admin', object: orgObject(tenant) }, // wrong user type
      { user: userSubject('u1'), relation: 'admin', object: `widget:${tenant}` }, // unknown type
      { user: userSubject('u1'), relation: 'admin', object: orgObject(tenant) }, // valid
    ]);
    expect(authz.snapshot()).toEqual([{ user: userSubject('u1'), relation: 'admin', object: orgObject(tenant) }]);
  });

  it('expands a userset subject (`organization:x#member` as viewer)', async () => {
    const authz = new InMemoryAuthorizer({ nodeEnv: 'test' });
    const tenant = randomUUID();
    const incident = randomUUID();
    await authz.writeTuples([
      { user: userSubject('u1'), relation: 'member', object: orgObject(tenant) },
      { user: `${orgObject(tenant)}#member`, relation: 'viewer', object: incidentObject(incident) },
    ]);
    expect(await authz.check(userSubject('u1'), 'viewer', incidentObject(incident))).toBe(true);
    expect(await authz.check(userSubject('u2'), 'viewer', incidentObject(incident))).toBe(false);
  });

  it('two instances do not share tuples (no accidental global state)', async () => {
    const a = new InMemoryAuthorizer({ nodeEnv: 'test' });
    const b = new InMemoryAuthorizer({ nodeEnv: 'test' });
    const tenant = randomUUID();
    await a.writeTuples([{ user: userSubject('u1'), relation: 'admin', object: orgObject(tenant) }]);
    expect(await a.check(userSubject('u1'), 'admin', orgObject(tenant))).toBe(true);
    expect(await b.check(userSubject('u1'), 'admin', orgObject(tenant))).toBe(false);
  });
});

describe('resolveAuthorizer', () => {
  const config = (authorizer: string): AppConfigService =>
    ({ authorizer, nodeEnv: 'test' }) as unknown as AppConfigService;

  it('memory builds an InMemoryAuthorizer', () => {
    const authz: Authorizer = resolveAuthorizer(config('memory'), null);
    expect(authz).toBeInstanceOf(InMemoryAuthorizer);
    expect(authz.name).toBe('memory');
  });

  it('openfga returns the provided instance and refuses a missing one', () => {
    const openfga = Object.create(OpenFgaService.prototype) as OpenFgaService;
    expect(resolveAuthorizer(config('openfga'), openfga)).toBe(openfga);
    expect(() => resolveAuthorizer(config('openfga'), null)).toThrow(/AUTHORIZER=openfga but no OpenFgaService/);
  });

  it('an unknown selector names the variable and the accepted values', () => {
    expect(() => resolveAuthorizer(config('zanzibar'), null)).toThrow(/AUTHORIZER="zanzibar".*accepted values: openfga, memory/);
  });

  it('the DI token is a symbol', () => {
    expect(typeof AUTHORIZER).toBe('symbol');
  });
});
