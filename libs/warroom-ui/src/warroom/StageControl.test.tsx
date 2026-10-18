import { renderToStaticMarkup } from 'react-dom/server';
import { StageControl } from './StageControl';

const noop = (): void => undefined;

describe('<StageControl> (feature 20260818, incident-lifecycle-workflows)', () => {
  it('a null stage reads as Triggered and offers advance to Converging', () => {
    const html = renderToStaticMarkup(<StageControl stage={null} onAdvance={noop} />);
    expect(html).toContain('Triggered');
    expect(html).toContain('Converging');
  });
  it('converging offers advance to Mitigating', () => {
    const html = renderToStaticMarkup(<StageControl stage="converging" onAdvance={noop} />);
    expect(html).toContain('Converging');
    expect(html).toContain('Mitigating');
  });
  it('landfall offers no further advance', () => {
    const html = renderToStaticMarkup(<StageControl stage="landfall" onAdvance={noop} />);
    expect(html).toContain('Landfall');
    expect(html).not.toContain('→');
  });
  it('an archived room offers nothing', () => {
    expect(renderToStaticMarkup(<StageControl stage="triggered" archived onAdvance={noop} />)).toBe('');
  });

  it('a resolved room offers no stage advance either', () => {
    expect(renderToStaticMarkup(<StageControl stage="triggered" ended onAdvance={noop} />)).toBe('');
  });
  it('shows a conflict error verbatim', () => {
    const html = renderToStaticMarkup(
      <StageControl stage="triggered" error="changed by someone else, refreshed" onAdvance={noop} />,
    );
    expect(html).toContain('changed by someone else, refreshed');
  });
});
