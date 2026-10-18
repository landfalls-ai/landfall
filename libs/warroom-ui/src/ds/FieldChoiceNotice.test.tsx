// Field, Choice, Notice, specs/20261018-ui-overhaul (T024).
import { renderToStaticMarkup } from 'react-dom/server';
import { Choice } from './Choice';
import { Field } from './Field';
import { Notice } from './Notice';

const noop = (): void => undefined;

describe('Field', () => {
  it('renders the label, the control, the hint, in that order', () => {
    const html = renderToStaticMarkup(
      <Field label="Mobile number" hint="Start with + and your country code.">
        <input type="tel" />
      </Field>,
    );
    const label = html.indexOf('Mobile number');
    const control = html.indexOf('<input');
    const hint = html.indexOf('Start with +');
    expect(label).toBeGreaterThan(-1);
    expect(control).toBeGreaterThan(label);
    expect(hint).toBeGreaterThan(control);
  });

  it('points the label at a single DOM control and describes it by the hint', () => {
    const html = renderToStaticMarkup(
      <Field label="Name" hint="As on your badge.">
        <input type="text" />
      </Field>,
    );
    const forId = /<label[^>]*for="([^"]+)"/.exec(html)?.[1];
    expect(forId).toBeTruthy();
    expect(html).toContain(`id="${forId}"`);
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`id="${describedBy}"`);
  });

  it('keeps the control own id and the htmlFor of a custom component', () => {
    const own = renderToStaticMarkup(
      <Field label="Email">
        <input id="email" type="email" />
      </Field>,
    );
    expect(own).toContain('for="email"');
    expect(own).toContain('id="email"');
    function Custom(): JSX.Element {
      return <input id="custom-id" />;
    }
    const custom = renderToStaticMarkup(
      <Field label="Custom" htmlFor="custom-id">
        <Custom />
      </Field>,
    );
    expect(custom).toContain('for="custom-id"');
  });

  it('shows the error with role=alert and marks the control invalid', () => {
    const html = renderToStaticMarkup(
      <Field label="Email" error="Enter a valid address.">
        <input type="email" />
      </Field>,
    );
    expect(html).toMatch(/<p[^>]*role="alert"[^>]*>Enter a valid address\.<\/p>/);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('ds-field--invalid');
  });

  it('renders no alert when there is no error', () => {
    const html = renderToStaticMarkup(
      <Field label="Email">
        <input type="email" />
      </Field>,
    );
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('aria-invalid');
  });

  it('puts the info node after the label, in the label row', () => {
    const html = renderToStaticMarkup(
      <Field
        label="Quorum"
        info={
          <button type="button" aria-label="About quorum">
            i
          </button>
        }
      >
        <input type="number" />
      </Field>,
    );
    const row = html.slice(html.indexOf('ds-field-labelrow'), html.indexOf('ds-field-control'));
    expect(row.indexOf('Quorum')).toBeGreaterThan(-1);
    expect(row.indexOf('About quorum')).toBeGreaterThan(row.indexOf('Quorum'));
  });

  it('marks a required control for assistive tech and shows a quiet asterisk', () => {
    const html = renderToStaticMarkup(
      <Field label="Name" required>
        <input type="text" />
      </Field>,
    );
    expect(html).toContain('aria-required="true"');
    expect(html).toContain('ds-field-required');
  });
});

describe('Choice', () => {
  it('renders a radio beside a label that points at it', () => {
    const html = renderToStaticMarkup(
      <Choice
        type="radio"
        name="mode"
        value="auto"
        checked
        onChange={noop}
        label="Admit automatically"
      />,
    );
    expect(html).toContain('type="radio"');
    expect(html).toContain('name="mode"');
    expect(html).toContain('value="auto"');
    expect(html).toContain('checked=""');
    const inputId = /<input[^>]*id="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`for="${inputId}"`);
    expect(html).toContain('Admit automatically');
    expect(html).toContain('ds-choice-input');
  });

  it('renders a checkbox, unchecked', () => {
    const html = renderToStaticMarkup(
      <Choice type="checkbox" checked={false} onChange={noop} label="Send a copy" />,
    );
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('checked=""');
  });

  it('describes the control by its description and keeps info out of the label', () => {
    const html = renderToStaticMarkup(
      <Choice
        type="checkbox"
        checked
        onChange={noop}
        label="Admins may admit directly"
        description="Needs a reason."
        info={
          <button type="button" aria-label="About direct admission">
            i
          </button>
        }
      />,
    );
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toMatch(new RegExp(`id="${describedBy}"[^>]*>Needs a reason\\.`));
    const label = /<label[^>]*>(.*?)<\/label>/.exec(html)?.[1] ?? '';
    expect(label).toContain('Admins may admit directly');
    expect(label).not.toContain('About direct admission');
    expect(html).toContain('About direct admission');
  });

  it('disables the control and marks the row', () => {
    const html = renderToStaticMarkup(
      <Choice type="radio" checked={false} onChange={noop} label="Off" disabled />,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('ds-choice--disabled');
  });
});

describe('Notice', () => {
  it('info is a polite status', () => {
    const html = renderToStaticMarkup(
      <Notice tone="info">No channel connected, so this is recorded in the room.</Notice>,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('ds-notice--info');
    expect(html).toContain('No channel connected');
    expect(html).toContain('aria-hidden="true"');
  });

  it('warning is a status in the amber tone', () => {
    const html = renderToStaticMarkup(
      <Notice tone="warning">This closes the room for everyone.</Notice>,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('ds-notice--warning');
  });

  it('danger is an alert', () => {
    const html = renderToStaticMarkup(<Notice tone="danger">Nothing was sent.</Notice>);
    expect(html).toContain('role="alert"');
    expect(html).toContain('ds-notice--danger');
  });

  it('draws a different icon per tone', () => {
    const icon = (tone: 'info' | 'warning' | 'danger'): string =>
      /<svg.*<\/svg>/.exec(renderToStaticMarkup(<Notice tone={tone}>x</Notice>))?.[0] ?? '';
    expect(new Set([icon('info'), icon('warning'), icon('danger')]).size).toBe(3);
  });
});
