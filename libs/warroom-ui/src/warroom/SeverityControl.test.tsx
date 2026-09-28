// 2026-09-28 (room copy and declare): the header's severity chip is also the
// control that sets it. Rendered to a static string (no jsdom in this repo).
import { renderToStaticMarkup } from 'react-dom/server';
import { SeverityControl } from './SeverityControl';

const noop = (): void => undefined;

describe('<SeverityControl>', () => {
  it('a decided severity reads as the level, in its tone', () => {
    const html = renderToStaticMarkup(<SeverityControl severity="sev1" onSetSeverity={noop} />);
    expect(html).toContain('>SEV1<');
    expect(html).toContain('ds-badge--danger');
    expect(html).not.toContain('proposed');
    expect(html).toContain('aria-haspopup="menu"');
  });

  it("a trigger's proposal reads as a proposal, never as the decided value", () => {
    const html = renderToStaticMarkup(
      <SeverityControl severity={null} proposedSeverity="sev2" proposedBasis="datadog priority=P2" onSetSeverity={noop} />,
    );
    expect(html).toContain('SEV2 proposed');
    expect(html).toContain('wr-severity-chip--proposed');
    expect(html).toContain('data-proposed="true"');
    expect(html).toContain('datadog priority=P2');
    expect(html).not.toContain('ds-badge--warning');
  });

  it('with neither, it offers to set one', () => {
    const html = renderToStaticMarkup(<SeverityControl severity={null} onSetSeverity={noop} />);
    expect(html).toContain('Set severity');
    expect(html).toContain('wr-severity-chip--unset');
  });

  it('the level menu is closed until the chip is clicked', () => {
    const html = renderToStaticMarkup(<SeverityControl severity="sev3" onSetSeverity={noop} />);
    expect(html).not.toContain('menuitem');
  });

  it('an archived room shows the chip with no control, and nothing when there is no severity', () => {
    const html = renderToStaticMarkup(<SeverityControl severity="sev2" archived onSetSeverity={noop} />);
    expect(html).toContain('SEV2');
    expect(html).not.toContain('<button');
    expect(renderToStaticMarkup(<SeverityControl severity={null} archived onSetSeverity={noop} />)).toBe('');
  });

  it('shows a conflict error verbatim and says it is saving while pending', () => {
    const err = renderToStaticMarkup(
      <SeverityControl severity="sev2" error="changed by someone else, refreshed" onSetSeverity={noop} />,
    );
    expect(err).toContain('changed by someone else, refreshed');
    const pending = renderToStaticMarkup(<SeverityControl severity="sev2" pending onSetSeverity={noop} />);
    expect(pending).toContain('Saving…');
    expect(pending).toContain('disabled');
  });
});
