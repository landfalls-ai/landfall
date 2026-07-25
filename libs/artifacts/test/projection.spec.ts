// projection.spec.ts — gate tests for projectArtifacts (US1,
// FR-002/FR-003/SC-001): folds `artifact.shared` events into ArtifactViews
// attributed by name + initials (never a raw id), narrows to one participant,
// collapses identical bytes, and disambiguates duplicate filenames.
import { artifactSharedEvent, projectArtifacts, type SharedArtifact } from '../src';

function sharedEvent(seq: number, over: Partial<SharedArtifact> = {}) {
  const base: SharedArtifact = {
    artifactId: `art_${seq}`,
    incidentId: 'inc_1',
    tenantId: 't_1',
    filename: 'report.html',
    contentType: 'text/html',
    size: 100,
    sha256: `sha${seq}`,
    storageKey: `tenants/t_1/incidents/inc_1/artifacts/sha${seq}.html`,
    safeRenderMode: 'sandboxed-iframe',
    sharer: { humanActorId: 'usr_maya', displayName: 'Maya K', initials: 'MK', kind: 'member' },
    sharedAt: `2026-07-25T12:0${seq}:00.000Z`,
  };
  const merged: SharedArtifact = {
    ...base,
    ...over,
    sharer: { ...base.sharer, ...(over.sharer ?? {}) },
  };
  const built = artifactSharedEvent(merged);
  return { seq, type: built.type, payload: built.payload };
}

describe('projectArtifacts', () => {
  it('folds shared events into views attributed by name + initials, never a raw id', () => {
    const views = projectArtifacts([sharedEvent(1)]);
    expect(views).toHaveLength(1);
    const v = views[0];
    expect(v.sharer).toEqual({ displayName: 'Maya K', initials: 'MK', kind: 'member' });
    // internal fields never leak into the view
    expect(JSON.stringify(v)).not.toContain('sha1');
    expect(JSON.stringify(v)).not.toContain('storageKey');
    expect(JSON.stringify(v)).not.toContain('usr_maya');
    expect(v.openUrl).toContain('art_1');
    expect(v.safeRenderMode).toBe('sandboxed-iframe');
  });

  it('orders by seq ascending', () => {
    const views = projectArtifacts([sharedEvent(2), sharedEvent(1), sharedEvent(3)]);
    expect(views.map((v) => v.artifactId)).toEqual(['art_1', 'art_2', 'art_3']);
  });

  it('narrows to one participant (sub-investigation window)', () => {
    const events = [
      sharedEvent(1, { sharer: { humanActorId: 'usr_maya', displayName: 'Maya K', initials: 'MK', kind: 'member' } }),
      sharedEvent(2, { sharer: { humanActorId: 'usr_sam', displayName: 'Sam T', initials: 'ST', kind: 'guest' } }),
    ];
    const mine = projectArtifacts(events, { humanActorId: 'usr_sam' });
    expect(mine).toHaveLength(1);
    expect(mine[0].sharer.displayName).toBe('Sam T');
    expect(mine[0].sharer.kind).toBe('guest');
  });

  it('collapses identical bytes (same sha256) to a single entry', () => {
    const dup = { sha256: 'sha_same' };
    const events = [
      sharedEvent(1, { ...dup, artifactId: 'art_a' }),
      sharedEvent(2, { ...dup, artifactId: 'art_b' }),
    ];
    const views = projectArtifacts(events);
    expect(views).toHaveLength(1);
    expect(views[0].artifactId).toBe('art_a'); // keeps the first sharing
  });

  it('disambiguates duplicate display names with a content-hash suffix', () => {
    const events = [
      sharedEvent(1, { filename: 'report.html', sha256: 'abc1234def' }),
      sharedEvent(2, { filename: 'report.html', sha256: 'zzz9876yyy' }),
    ];
    const names = projectArtifacts(events).map((v) => v.filename);
    expect(new Set(names).size).toBe(2); // no two identical labels
    expect(names.every((n) => n.startsWith('report'))).toBe(true);
    expect(names.some((n) => n.includes('.html'))).toBe(true);
  });

  it('lets the caller build the openUrl (core-api uses the /o/:slug path)', () => {
    const views = projectArtifacts([sharedEvent(1)], {
      openUrlFor: (id, inc) => `/o/acme/incidents/${inc}/artifacts/${id}/open`,
    });
    expect(views[0].openUrl).toBe('/o/acme/incidents/inc_1/artifacts/art_1/open');
  });
});
