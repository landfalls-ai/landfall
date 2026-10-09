// DeclareIncidentDialog.test.tsx — 2026-09-28 (room copy and declare).
// "+ Declare incident" opens a small dialog: a name is required, a severity
// and a description are optional, and what is entered is sent to the same
// incident-create call. String-rendered (react-dom/server, no jsdom), so the
// submit path is covered through the pure `declareInput` rule.
import { renderToStaticMarkup } from 'react-dom/server';
import { DeclareIncidentButton } from './DeclareIncidentButton';
import { DECLARE_DESCRIPTION_MAX, DECLARE_TITLE_MAX, DeclareIncidentDialog, declareInput } from './DeclareIncidentDialog';

const noop = (): void => undefined;

describe('declareInput', () => {
  it('requires a name', () => {
    expect(declareInput({ title: '', severity: '', description: '' })).toEqual({
      ok: false,
      error: 'Give the incident a short name so people know what the room is for.',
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
  it('asks for a name, an optional severity and an optional description', () => {
    const html = renderToStaticMarkup(<DeclareIncidentDialog slug="acme" onClose={noop} />);
    expect(html).toContain('Declare an incident');
    expect(html).toContain('What is happening?');
    expect(html).toMatch(/<input[^>]*name="title"[^>]*required/);
    expect(html).toContain('Not sure yet');
    for (const s of ['SEV1 · Critical', 'SEV2 · Major', 'SEV3 · Minor', 'SEV4 · Low']) expect(html).toContain(s);
    expect(html).toContain('name="description"');
    expect(html).toContain('You are recorded as the person who declared it');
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

describe('<DeclareIncidentButton>', () => {
  it('opens the dialog instead of creating an untitled incident', () => {
    const closed = renderToStaticMarkup(<DeclareIncidentButton slug="acme" />);
    expect(closed).toContain('+ Declare incident');
    expect(closed).toContain('aria-haspopup="dialog"');
    expect(closed).not.toContain('declare-incident-form');
    const open = renderToStaticMarkup(<DeclareIncidentButton slug="acme" initiallyOpen />);
    expect(open).toContain('declare-incident-form');
  });
});
