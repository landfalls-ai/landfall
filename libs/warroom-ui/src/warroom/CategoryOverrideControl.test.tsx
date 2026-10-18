import { renderToStaticMarkup } from 'react-dom/server';
import { CategoryOverrideControl } from './CategoryOverrideControl';

const noop = (): void => undefined;

describe('<CategoryOverrideControl> (FR-006/FR-011)', () => {
  it('an unclassified incident offers "Classify"', () => {
    const html = renderToStaticMarkup(<CategoryOverrideControl category={null} onSetCategory={noop} />);
    expect(html).toContain('Classify');
  });
  it('an unconfirmed suggestion offers "Confirm"', () => {
    const html = renderToStaticMarkup(<CategoryOverrideControl category="app" confirmed={false} onSetCategory={noop} />);
    expect(html).toContain('Confirm');
  });
  it('a confirmed classification offers "Reclassify"', () => {
    const html = renderToStaticMarkup(<CategoryOverrideControl category="app" confirmed onSetCategory={noop} />);
    expect(html).toContain('Reclassify');
  });
  it('an archived room offers nothing', () => {
    expect(renderToStaticMarkup(<CategoryOverrideControl category="app" archived onSetCategory={noop} />)).toBe('');
  });
  it('shows a conflict error verbatim', () => {
    const html = renderToStaticMarkup(
      <CategoryOverrideControl category="app" error="changed by someone else, refreshed" onSetCategory={noop} />,
    );
    expect(html).toContain('changed by someone else, refreshed');
  });
  it('reachable directly from the control — no separate settings screen (FR-011): the popover is closed by default but present, not a link elsewhere', () => {
    const html = renderToStaticMarkup(<CategoryOverrideControl category={null} onSetCategory={noop} />);
    expect(html).not.toContain('menuitem');
  });
});

// specs/20261018-ui-overhaul (T036): the state pill's popover lists the three classes.
describe('<CategoryOverrideControl layout="list">', () => {
  it('lists the choices with no button to open', () => {
    const html = renderToStaticMarkup(<CategoryOverrideControl layout="list" category={null} onSetCategory={noop} />);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Incident classification"');
    for (const label of ['Security', 'Infrastructure', 'Application']) expect(html).toContain(label);
    expect(html).not.toContain('Classify');
    expect(html).not.toContain('aria-haspopup');
  });

  it('marks a suggestion as suggested and a confirmed value as confirmed', () => {
    expect(renderToStaticMarkup(<CategoryOverrideControl layout="list" category="app" onSetCategory={noop} />)).toContain('Application · suggested');
    expect(renderToStaticMarkup(<CategoryOverrideControl layout="list" category="app" confirmed onSetCategory={noop} />)).toContain('Application · confirmed');
  });

  it('offers nothing on an archived room, and shows a conflict error verbatim', () => {
    expect(renderToStaticMarkup(<CategoryOverrideControl layout="list" category="app" archived onSetCategory={noop} />)).toBe('');
    expect(
      renderToStaticMarkup(<CategoryOverrideControl layout="list" category="app" error="changed by someone else, refreshed" onSetCategory={noop} />),
    ).toContain('changed by someone else, refreshed');
  });
});
