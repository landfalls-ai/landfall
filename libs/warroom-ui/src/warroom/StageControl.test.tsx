import { renderToStaticMarkup } from 'react-dom/server';
import { READ_ONLY_HINT } from '../lib/readOnly';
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

// specs/20261018-ui-overhaul (R4, senior review 10): the state pill's popover lists the four
// stages, FORWARD ONLY. `WorkflowStepRunnerService` reacts to every `stage.changed`, so a list
// that let a person skip ahead or go back would run stage workflows out of order.
describe('<StageControl layout="list">', () => {
  const enabled = (html: string): string[] =>
    [...html.matchAll(/<button type="button" class="wr-pick"([^>]*)>([^<]*)/g)].filter((m) => !/disabled/.test(m[1])).map((m) => m[2]);

  it('lists the four stages and enables only the next one', () => {
    const html = renderToStaticMarkup(<StageControl layout="list" stage="triggered" onAdvance={noop} />);
    for (const label of ['Triggered', 'Converging', 'Mitigating', 'Landfall']) expect(html).toContain(label);
    expect(enabled(html)).toEqual(['Converging']);
    expect(html).toContain('Triggered · current');
    expect(html).toMatch(/aria-current="step"/);
  });

  it('never enables a past stage or one more than a step ahead', () => {
    expect(enabled(renderToStaticMarkup(<StageControl layout="list" stage="converging" onAdvance={noop} />))).toEqual(['Mitigating']);
    expect(enabled(renderToStaticMarkup(<StageControl layout="list" stage="mitigating" onAdvance={noop} />))).toEqual(['Landfall']);
  });

  it('enables nothing at the last stage, and a null stage reads as Triggered', () => {
    expect(enabled(renderToStaticMarkup(<StageControl layout="list" stage="landfall" onAdvance={noop} />))).toEqual([]);
    expect(enabled(renderToStaticMarkup(<StageControl layout="list" stage={null} onAdvance={noop} />))).toEqual(['Converging']);
  });

  it('offers nothing on an ended or archived room', () => {
    expect(renderToStaticMarkup(<StageControl layout="list" stage="triggered" ended onAdvance={noop} />)).toBe('');
    expect(renderToStaticMarkup(<StageControl layout="list" stage="triggered" archived onAdvance={noop} />)).toBe('');
  });

  it('disables the advance while pending and shows a conflict error verbatim', () => {
    const pending = renderToStaticMarkup(<StageControl layout="list" stage="triggered" pending onAdvance={noop} />);
    expect(enabled(pending)).toEqual([]);
    expect(pending).toContain('Advancing…');
    expect(renderToStaticMarkup(<StageControl layout="list" stage="triggered" error="changed by someone else, refreshed" onAdvance={noop} />)).toContain(
      'changed by someone else, refreshed',
    );
  });
});

// landfalls-ai/landfall#2408: a viewer reads the stage and cannot advance it.
describe('<StageControl> read-only', () => {
  const buttons = (html: string): string[] => html.match(/<button[^>]*>/g) ?? [];

  it('list layout: the next stage is disabled too, and every stage carries the reason', () => {
    const html = renderToStaticMarkup(<StageControl layout="list" stage="triggered" onAdvance={noop} readOnly />);
    expect(buttons(html)).toHaveLength(4);
    for (const b of buttons(html)) {
      expect(b).toContain('disabled=""');
      expect(b).toContain(`title="${READ_ONLY_HINT}"`);
    }
  });

  it('inline layout: the current stage reads, and the advance button is disabled', () => {
    const html = renderToStaticMarkup(<StageControl stage="converging" onAdvance={noop} readOnly />);
    expect(html).toContain('Converging');
    const [advance] = buttons(html);
    expect(advance).toContain('disabled=""');
    expect(advance).toContain(`title="${READ_ONLY_HINT}"`);
  });

  it('a member who may write has exactly one enabled stage, the next', () => {
    const html = renderToStaticMarkup(<StageControl layout="list" stage="triggered" onAdvance={noop} />);
    expect(buttons(html).filter((b) => !b.includes('disabled'))).toHaveLength(1);
  });
});
