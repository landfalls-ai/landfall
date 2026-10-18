// ConfirmDialog (specs/20261018-ui-overhaul, FR-024, review of Phase 4 finding 11). The Radix
// dialog needs a real DOM, so `Modal` is replaced by a plain dialog element that also hands the
// test the `onClose` and `description` it was given; the dialog is mounted onto the minimal host in
// `testing/hostNode`. What this pins: a failure is shown inside the dialog; Esc and the scrim
// (Modal's `onClose`) do nothing while it works; and the message is the Modal's description (Radix
// links `aria-describedby` to it; `Modal.test.tsx` pins that side).
import React from 'react';

let modalProps: { title?: string; description?: React.ReactNode; onClose: () => void } | null = null;
jest.mock('@landfall/warroom-ui', () => {
  const actual = jest.requireActual<typeof import('@landfall/warroom-ui')>('@landfall/warroom-ui');
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    Modal: (p: { title?: string; description?: React.ReactNode; onClose: () => void; children?: React.ReactNode }) => {
      modalProps = p;
      return R.createElement('div', { role: 'dialog', 'data-title': p.title }, R.createElement('div', { 'data-testid': 'modal-description' }, p.description), p.children);
    },
  };
});

import { buttonByText, byRole, byTestId, installHostGlobals, mountOn, unmount, type Mounted } from '../../testing/hostNode';
import { ConfirmDialog } from './ConfirmDialog';

beforeAll(() => {
  installHostGlobals();
});

let mounted: Mounted | null = null;
afterEach(async () => {
  await unmount(mounted);
  mounted = null;
  modalProps = null;
});

const noop = (): void => undefined;
const dialog = (props: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}): React.ReactElement => (
  <ConfirmDialog title="Revoke access" message="Revoke access for Claude? It stops working immediately." confirmLabel="Revoke access" onConfirm={noop} onCancel={noop} {...props} />
);

describe('ConfirmDialog: failure and busy', () => {
  it('shows a failure inside the dialog, as an alert, above the buttons', async () => {
    mounted = await mountOn(dialog({ error: 'You do not have access to do that.' }));
    const c = mounted.container;
    const alert = byRole(c, 'alert')[0];
    expect(alert?.textContent).toContain('You do not have access to do that.');
    // Inside the dialog, between the message and the actions.
    expect(byRole(c, 'dialog')[0].contains(alert)).toBe(true);
    const text = c.textContent;
    expect(text.indexOf('It stops working immediately.')).toBeLessThan(text.indexOf('You do not have access'));
    expect(text.indexOf('You do not have access')).toBeLessThan(text.indexOf('Cancel'));
  });

  it('shows no alert when there is no failure', async () => {
    mounted = await mountOn(dialog());
    expect(byRole(mounted.container, 'alert')).toHaveLength(0);
    mounted = await (async () => {
      await unmount(mounted);
      return mountOn(dialog({ error: null }));
    })();
    expect(byRole(mounted.container, 'alert')).toHaveLength(0);
  });

  it('Esc and a click on the scrim close it when idle, and do nothing while it works', async () => {
    const onCancel = jest.fn();
    mounted = await mountOn(dialog({ onCancel }));
    modalProps?.onClose();
    expect(onCancel).toHaveBeenCalledTimes(1);
    await unmount(mounted);
    mounted = await mountOn(dialog({ onCancel, busy: true }));
    modalProps?.onClose();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('turns Cancel off and keeps the confirming button filled and busy while it works', async () => {
    mounted = await mountOn(dialog({ busy: true }));
    const cancel = buttonByText(mounted.container, 'Cancel');
    const confirm = buttonByText(mounted.container, 'Working…');
    expect(cancel?.getAttribute('disabled')).not.toBeNull();
    expect(confirm?.getAttribute('aria-busy')).toBe('true');
    expect(confirm?.getAttribute('class')).toContain('ds-btn--danger');
  });

  it('hands the message to Modal as its description, and patches nothing by hand', async () => {
    mounted = await mountOn(dialog());
    const c = mounted.container;
    const description = byTestId(c, 'modal-description');
    expect(description?.textContent).toBe('Revoke access for Claude? It stops working immediately.');
    expect(modalProps?.description).toBeTruthy();
    // Radix sets `aria-describedby` from its own Description; this component no longer touches the attribute.
    expect(byRole(c, 'dialog')[0].getAttribute('aria-describedby')).toBeNull();
  });

  it('describes a longer message with one paragraph per sentence group', async () => {
    mounted = await mountOn(dialog({ message: ['First sentence.', 'Second sentence.'], confirmVariant: 'primary' }));
    const description = byTestId(mounted.container, 'modal-description');
    expect(description?.textContent).toBe('First sentence.Second sentence.');
    expect(byTestId(mounted.container, 'modal-description')?.childNodes).toHaveLength(2);
  });

  it('keeps two identical paragraphs apart instead of colliding on their text', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      mounted = await mountOn(dialog({ message: ['Same line.', 'Same line.', 'Another.'] }));
      const description = byTestId(mounted.container, 'modal-description');
      expect(description?.childNodes).toHaveLength(3);
      expect(description?.textContent).toBe('Same line.Same line.Another.');
      // React reports a repeated key through console.error.
      expect(errors.mock.calls.filter((c) => String(c[0]).includes('same key'))).toHaveLength(0);
    } finally {
      errors.mockRestore();
    }
  });
});
