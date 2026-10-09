// org-learning.controller.spec.ts: specs/20261002-second-brain-learning-cycle
// (contracts/rest.md section 2). The route is a thin pass-through; what it
// owns is the guard chain and the 404 for something that cannot be an
// incident id. The four statuses are covered in org-learning.service.spec.ts.
import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { OrgLearningController } from './org-learning.controller';

jest.mock('@landfall/persistence', () => ({ PrismaService: class {}, Prisma: {} }));
jest.mock('../diagnosis/esm-loader', () => ({ loadDiagnosisEngine: jest.fn() }));

const INCIDENT = '11111111-2222-4333-8444-555555555555';

describe('OrgLearningController', () => {
  it('returns what the learning service says for the incident', async () => {
    const getLearning = jest.fn(async () => ({ status: 'pending' as const }));
    const controller = new OrgLearningController({ getLearning } as never);
    await expect(controller.get('acme', 't-acme', INCIDENT)).resolves.toEqual({ status: 'pending' });
    expect(getLearning).toHaveBeenCalledWith('acme', 't-acme', INCIDENT);
  });

  it('404s for an incident id that is not an id, without asking the service', async () => {
    const getLearning = jest.fn();
    const controller = new OrgLearningController({ getLearning } as never);
    await expect(controller.get('acme', 't-acme', 'latest')).rejects.toBeInstanceOf(NotFoundException);
    expect(getLearning).not.toHaveBeenCalled();
  });

  it('lets an unknown incident\'s 404 from the service through', async () => {
    const controller = new OrgLearningController({ getLearning: jest.fn(async () => { throw new NotFoundException('Incident not found'); }) } as never);
    await expect(controller.get('acme', 't-acme', INCIDENT)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sits at GET /o/:slug/incidents/:incidentId/learning behind the session and policy guards', () => {
    expect(Reflect.getMetadata('path', OrgLearningController)).toBe('o/:slug/incidents/:incidentId/learning');
    const guards = (Reflect.getMetadata('__guards__', OrgLearningController) as Array<{ name: string }>).map((g) => g.name);
    expect(guards).toEqual(['SessionAuthGuard', 'PoliciesGuard']);
  });
});
