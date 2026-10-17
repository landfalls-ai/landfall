// follow-ups.controller.spec.ts: specs/20261017-120818-jira-follow-ups (T009, T013).
import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { FollowUpsController } from './follow-ups.controller';
import type { FollowUpsService } from './follow-ups.service';

function build() {
  const service = {
    list: jest.fn().mockResolvedValue({ followUps: [], candidates: [], jira: { connected: false, writeEnabled: false }, pushAllowed: false, pushBlockedReason: 'not-connected' }),
    create: jest.fn().mockResolvedValue({ followUpId: 'f' }),
    update: jest.fn().mockResolvedValue({ followUpId: 'f' }),
    dismissCandidate: jest.fn().mockResolvedValue(undefined),
    pushToJira: jest.fn(),
  };
  const controller = new FollowUpsController(service as unknown as FollowUpsService);
  return { service, controller };
}

const member = { headers: {}, user: { sub: 'user-1', email: 'a@b.c' } };
const edge = { headers: {}, user: { sub: 'agent-1', email: '', edge: { slug: 'acme', incidentId: 'i1' } } } as never;

describe('FollowUpsController', () => {
  it('an incident-scoped edge or guest session can read but never write or push', async () => {
    const { controller, service } = build();
    await controller.list('acme', 'i1');
    expect(service.list).toHaveBeenCalled();
    expect(() => controller.create('acme', 'i1', { description: 'x' }, edge)).toThrow(ForbiddenException);
    expect(() => controller.update('acme', 'i1', 'f', { status: 'done' }, edge)).toThrow(ForbiddenException);
    await expect(controller.dismiss('acme', 'i1', 'suggestion:1', edge)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.push('acme', 'i1', 'f', edge, { status: jest.fn() })).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.pushToJira).not.toHaveBeenCalled();
  });

  it('writes act as the session member', async () => {
    const { controller, service } = build();
    await controller.create('acme', 'i1', { description: 'x' }, member);
    expect(service.create).toHaveBeenCalledWith('acme', 'i1', 'user-1', { description: 'x' });
  });

  it('push answers 200 when linked and 202 while in progress', async () => {
    const { controller, service } = build();
    const res = { status: jest.fn() };
    service.pushToJira.mockResolvedValueOnce({ status: 'linked', issueKey: 'OPS-1', issueUrl: 'https://x/browse/OPS-1' });
    await expect(controller.push('acme', 'i1', 'f', member, res)).resolves.toMatchObject({ status: 'linked' });
    expect(res.status).toHaveBeenLastCalledWith(200);
    service.pushToJira.mockResolvedValueOnce({ status: 'in-progress' });
    await controller.push('acme', 'i1', 'f', member, res);
    expect(res.status).toHaveBeenLastCalledWith(202);
    expect(service.pushToJira).toHaveBeenCalledWith('acme', 'i1', 'f', 'user-1');
  });

  it('the push route is throttled to 10 a minute (review finding 16)', () => {
    const meta = Reflect.getMetadataKeys(FollowUpsController.prototype.push).map((k) => [k, Reflect.getMetadata(k, FollowUpsController.prototype.push)]);
    const limits = meta.filter(([k]) => String(k).includes('THROTTLER:LIMIT')).map(([, v]) => v);
    const ttls = meta.filter(([k]) => String(k).includes('THROTTLER:TTL')).map(([, v]) => v);
    expect(limits).toContain(10);
    expect(ttls).toContain(60_000);
  });
});
