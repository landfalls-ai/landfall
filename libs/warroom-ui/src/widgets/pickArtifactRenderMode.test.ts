import { pickArtifactRenderMode } from './pickArtifactRenderMode';

describe('pickArtifactRenderMode (feature 115, US1)', () => {
  it('T010/SC-001: text/markdown always resolves to markdown mode', () => {
    expect(pickArtifactRenderMode('text/markdown', 'text')).toBe('markdown');
  });

  it('T011: overrides a HISTORICAL stored safeRenderMode of "text" — a Markdown artifact shared before this feature shipped still renders as Markdown today', () => {
    // 'text' is exactly what a pre-feature-115 artifact.shared event stamped
    // for text/markdown (policy.ts's old classifySafeRenderMode mapping).
    expect(pickArtifactRenderMode('text/markdown', 'text')).toBe('markdown');
  });

  it('leaves every non-Markdown content type on its stored render mode, unchanged', () => {
    expect(pickArtifactRenderMode('text/html', 'sandboxed-iframe')).toBe('sandboxed-iframe');
    expect(pickArtifactRenderMode('image/png', 'inline')).toBe('inline');
    expect(pickArtifactRenderMode('text/plain', 'text')).toBe('text');
    expect(pickArtifactRenderMode('application/json', 'text')).toBe('text');
    expect(pickArtifactRenderMode('application/x-msdownload', 'download')).toBe('download');
  });

  it('a NEWLY-shared markdown artifact (already stamped "markdown" by the updated policy.ts) stays markdown', () => {
    expect(pickArtifactRenderMode('text/markdown', 'markdown')).toBe('markdown');
  });
});
