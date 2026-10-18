import { renderToStaticMarkup } from 'react-dom/server';
import { ConfirmAction } from './ConfirmAction';

const noop = (): void => undefined;

describe('ConfirmAction (specs/20261018-ui-overhaul, FR-024)', () => {
  it('starts as the single destructive button', () => {
    const html = renderToStaticMarkup(<ConfirmAction label="Revoke" confirmLabel="Revoke key" onConfirm={noop} />);
    expect(html).toContain('>Revoke<');
    expect(html).not.toContain('Revoke key');
    expect(html).not.toContain('Cancel');
  });

  it('asks before acting: the confirming state names what is destroyed and offers Cancel', () => {
    const html = renderToStaticMarkup(
      <ConfirmAction
        label="Revoke"
        confirmLabel="Revoke key"
        consequence="It stops working immediately."
        onConfirm={noop}
        initiallyConfirming
      />,
    );
    expect(html).toContain('Revoke key');
    expect(html).toContain('Cancel');
    expect(html).toContain('It stops working immediately.');
    expect(html).toContain('role="group"');
  });
});
