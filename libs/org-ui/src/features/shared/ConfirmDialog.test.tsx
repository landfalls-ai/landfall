// ConfirmDialog (specs/20261018-ui-overhaul, FR-024, review of Phase 4 finding 11). The Radix
// dialog needs a real DOM, so `Modal` is replaced by a plain dialog element that also hands the
// test the `onClose` it was given; the dialog is mounted onto the minimal host in
// `testing/hostNode`. What this pins: a failure is shown inside the dialog; Esc and the scrim
// (Modal's `onClose`) do nothing while it works; and the dialog is described by its message.
import React from 'react';

let modalProps: { title?: string; onClose: () => void } | null = null;
jest.mock('@landfall/warroom-ui', () => {
  const actual = jest.requireActual<typeof import('@landfall/warroom-ui')>('@landfall/warroom-ui');
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    Modal: (p: { title?: string; onClose: () => void; children?: React.ReactNode }) => {
      modalProps = p;
      return R.createElement('div', { role: 'dialog', 'data-title': p.title }, p.children);
    },
  };
});

import { HostNode, buttonByText, byRole, byTestId, installHostGlobals, mountOn, unmount, type Mounted } from '../../testing/hostNode';
import { ConfirmDialog } from './ConfirmDialog';

// The host has no selector engine; `closest` is all the dialog asks of it.
beforeAll(() => {
  installHostGlobals();
  (HostNode.prototype as unknown as { closest: (selector: string) => HostNode | null }).closest = function closest(this: HostNode, selector: string): HostNode | null {
    const role = /^\[role="(\w+)"\]$/.exec(selector)?.[1];
    if (this.nodeType === 1 && this.getAttribute('role') === role) return this;
    return this.parentNode ? (this.parentNode as unknown as { closest: (s: string) => HostNode | null }).closest(selector) : null;
  };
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

  it('describes the dialog by its message, and lets go on unmount', async () => {
    mounted = await mountOn(dialog());
    const c = mounted.container;
    const message = byTestId(c, 'confirm-message');
    const box = byRole(c, 'dialog')[0];
    expect(message?.getAttribute('id')).toBeTruthy();
    expect(box.getAttribute('aria-describedby')).toBe(message?.getAttribute('id'));
    await unmount(mounted);
    expect(box.getAttribute('aria-describedby')).toBeNull();
    mounted = null;
  });
});
