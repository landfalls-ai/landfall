// memory-vault.http.spec.ts: the three vault routes through a real Express
// pipeline (specs/20261002-second-brain-vault, contracts/vault.md section 3).
// The controller spec calls the handlers directly; this one proves what only
// HTTP can: the routes are mounted where the contract says, `path` arrives
// decoded from the query string, the 404 body is exactly `{ message, nearest }`,
// and the archive leaves as bytes a zip reader accepts, with the contract's
// headers. The two guards are replaced by one that says who is calling; the
// service is a fake.
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { PoliciesGuard } from '@landfall/auth';
import { PrismaService } from '@landfall/persistence';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MemoryVaultController } from './memory-vault.controller';
import { MemoryVaultService } from './memory-vault.service';

jest.mock('@landfall/observability', () => ({ AuditService: class {} }));
jest.mock('../architecture-map/architecture-map.service', () => ({ ArchitectureMapService: class {} }));

const TENANT = 't-acme';
const PAGE = { path: 'lessons/Cache stampede.md', title: 'Cache stampede', kind: 'lesson', properties: { type: 'lesson' }, markdown: '# Cache stampede', raw: '---\ntype: lesson\n---\n\n# Cache stampede\n', entryId: 'entry-1', outgoing: [], backlinks: [] };
const ZIP = zipSync({ 'acme-incident-memory/Start here.md': strToU8('# Start here\n') });

describe('the vault routes over HTTP', () => {
  let app: INestApplication;
  const vault = {
    tree: jest.fn(async () => ({ generatedAt: '2026-10-02T16:00:00.000Z', org: { slug: 'acme', name: 'Acme' }, pages: [{ path: 'Start here.md', title: 'Start here', kind: 'start', folder: '', summary: 's' }], links: [] })),
    page: jest.fn(async (_slug: string, _tenant: string, path: string) => (path === PAGE.path ? PAGE : { found: false, nearest: [{ path: PAGE.path, title: PAGE.title }] })),
    archive: jest.fn(async () => ({ bytes: ZIP, filename: 'acme-incident-memory-2026-10-02.zip', fileCount: 1 })),
  };

  beforeAll(async () => {
    const asMember = {
      canActivate: (context: { switchToHttp(): { getRequest(): Record<string, unknown> } }) => {
        const req = context.switchToHttp().getRequest();
        req['user'] = { sub: 'u-dana' };
        req['orgTenant'] = { slug: 'acme', tenantId: TENANT };
        return true;
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [MemoryVaultController],
      providers: [
        { provide: MemoryVaultService, useValue: vault },
        { provide: PrismaService, useValue: {} },
      ],
    })
      .overrideGuard(SessionAuthGuard)
      .useValue(asMember)
      .overrideGuard(PoliciesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /o/:slug/memory/vault/tree answers the tree', async () => {
    const res = await request(app.getHttpServer()).get('/o/acme/memory/vault/tree').expect(200);
    expect(res.body).toEqual({ generatedAt: '2026-10-02T16:00:00.000Z', org: { slug: 'acme', name: 'Acme' }, pages: [{ path: 'Start here.md', title: 'Start here', kind: 'start', folder: '', summary: 's' }], links: [] });
    expect(vault.tree).toHaveBeenCalledWith('acme', TENANT);
  });

  it('GET /o/:slug/memory/vault/page?path= answers the page, with the path decoded', async () => {
    const res = await request(app.getHttpServer()).get('/o/acme/memory/vault/page').query({ path: PAGE.path }).expect(200);
    expect(res.body).toEqual(PAGE);
    expect(vault.page).toHaveBeenLastCalledWith('acme', TENANT, 'lessons/Cache stampede.md');
  });

  it('answers 404 with exactly a message and the nearest pages for an unknown path', async () => {
    const res = await request(app.getHttpServer()).get('/o/acme/memory/vault/page').query({ path: 'lessons/Cache stampedes.md' }).expect(404);
    expect(res.body).toEqual({ message: 'No such page in incident memory.', nearest: [{ path: PAGE.path, title: PAGE.title }] });
  });

  it('answers 400 for a missing or traversal-shaped path', async () => {
    await request(app.getHttpServer()).get('/o/acme/memory/vault/page').expect(400);
    await request(app.getHttpServer()).get('/o/acme/memory/vault/page').query({ path: '../../etc/passwd' }).expect(400);
    await request(app.getHttpServer()).get('/o/acme/memory/vault/page').query({ path: '/etc/passwd' }).expect(400);
  });

  it('GET /o/:slug/memory/vault/archive sends a zip a reader accepts, with the contract\'s headers', async () => {
    const res = await request(app.getHttpServer())
      .get('/o/acme/memory/vault/archive')
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe('attachment; filename="acme-incident-memory-2026-10-02.zip"');
    expect(Number(res.headers['content-length'])).toBe(ZIP.length);
    const files = unzipSync(new Uint8Array(res.body as Buffer));
    expect(Object.keys(files)).toEqual(['acme-incident-memory/Start here.md']);
    expect(vault.archive).toHaveBeenCalledWith('acme', TENANT, 'u-dana');
  });
});
