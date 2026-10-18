// DeclareIncidentDialog.test.tsx — 2026-09-28 (room copy and declare).
// "+ Declare incident" opens a small dialog: a name is required, a severity
// and a description are optional, and what is entered is sent to the same
// incident-create call. String-rendered (react-dom/server, no jsdom), so the
// submit path is covered through the pure `declareInput` rule.
// specs/20261018-ui-overhaul (T053): no subtitle, no "(optional)" labels, the
// one required field marked "*", the description behind "Add details".
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DECLARE_DESCRIPTION_MAX,
  DECLARE_TITLE_MAX,
  DeclareIncidentDialog,
  declareInput,
} from './DeclareIncidentDialog';

const noop = (): void => undefined;

describe('declareInput', () => {
  it('requires a name', () => {
    expect(declareInput({ title: '', severity: '', description: '' })).toEqual({
      ok: false,
      error: 'Add a short name.',
    });
    expect(declareInput({ title: '   ', severity: 'sev1', description: 'x' }).ok).toBe(false);
  });

  it('sends only the name when nothing else was given ("Not sure yet" is not a severity)', () => {
    expect(declareInput({ title: '  Checkout   errors ', severity: '', description: '   ' })).toEqual({
      ok: true,
      input: { title: 'Checkout errors' },
    });
  });

  it('keeps a real severity and a description', () => {
    expect(declareInput({ title: 'Checkout errors', severity: 'sev2', description: ' 5xx on /pay ' })).toEqual({
      ok: true,
      input: { title: 'Checkout errors', severity: 'sev2', description: '5xx on /pay' },
    });
  });

  it('drops a severity that is not one of the four levels', () => {
    expect(declareInput({ title: 'x', severity: 'P1', description: '' })).toEqual({ ok: true, input: { title: 'x' } });
  });

  it('refuses text past the server limits, with a sentence that says what to do', () => {
    const long = declareInput({ title: 'x'.repeat(DECLARE_TITLE_MAX + 1), severity: '', description: '' });
    expect(long.ok).toBe(false);
    expect(!long.ok && long.error).toContain('Put the rest in the description');
    expect(declareInput({ title: 'x', severity: '', description: 'y'.repeat(DECLARE_DESCRIPTION_MAX + 1) }).ok).toBe(false);
  });
});

describe('<DeclareIncidentDialog>', () => {
  it('opens on two fields: a required name and a severity', () => {
    const html = renderToStaticMarkup(<DeclareIncidentDialog slug="acme" onClose={noop} />);
    expect(html).toContain('Declare an incident');
    expect(html).toContain('What is happening?');
    expect(html).toMatch(/<input[^>]*name="title"[^>]*required/);
    // The one required field is marked; nothing says "(optional)".
    expect(html).toMatch(/What is happening\?<span[^>]*aria-hidden="true"[^>]*> \*<\/span>/);
    expect(html).not.toContain('optional');
    expect(html).toContain('Not sure yet');
    for (const s of ['SEV1 · Critical', 'SEV2 · Major', 'SEV3 · Minor', 'SEV4 · Low'])
      expect(html).toContain(s);
  });

  it('keeps the description behind "Add details" until it is asked for', () => {
    const folded = renderToStaticMarkup(<DeclareIncidentDialog slug="acme" onClose={noop} />);
    expect(folded).toContain('Add details');
    // The button goes away once the field is shown, so it is not a toggle and carries no aria-expanded.
    expect(/<button[^>]*od-declare-more[^>]*>/.exec(folded)?.[0]).not.toContain('aria-expanded');
    expect(folded).not.toContain('name="description"');
    const open = renderToStaticMarkup(
      <DeclareIncidentDialog slug="acme" onClose={noop} initial={{ description: '5xx on /pay' }} />,
    );
    expect(open).toContain('name="description"');
    expect(open).toContain('What you see so far');
    expect(open).not.toContain('Add details');
  });

  it('has no subtitle; the one useful sentence is an InfoTip beside the title', () => {
    const html = renderToStaticMarkup(<DeclareIncidentDialog slug="acme" onClose={noop} />);
    expect(html).not.toContain('Opens a room for it');
    expect(html).not.toContain('anyone you share the room');
    expect(html).toContain('aria-label="About declaring an incident"');
    // The dialog is still named by its plain label, not by the InfoTip button.
    expect(html).toContain('aria-label="Declare an incident"');
  });

  it('cannot be submitted until there is a name', () => {
    const empty = renderToStaticMarkup(<DeclareIncidentDialog slug="acme" onClose={noop} />);
    expect(empty).toMatch(/<button type="submit"[^>]*disabled/);
    const named = renderToStaticMarkup(<DeclareIncidentDialog slug="acme" onClose={noop} initial={{ title: 'Checkout errors' }} />);
    expect(named).not.toMatch(/<button type="submit"[^>]*disabled/);
    expect(named).toContain('Declare incident');
  });

  it('uses plain sentences without dashes', () => {
    const html = renderToStaticMarkup(<DeclareIncidentDialog slug="acme" onClose={noop} />);
    expect(html).not.toContain('—');
  });
});
