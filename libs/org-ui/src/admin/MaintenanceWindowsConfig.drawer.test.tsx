// MaintenanceWindowsConfig.drawer.test.tsx: what the Drawer's form sends and shows when it is
// submitted (specs/20261018-ui-overhaul review of phase 4, finding 30: no test submitted a create or
// an edit through the Drawer). Mounted onto the minimal host in `testing/hostNode`; the Drawer is a
// stand-in that renders its body and footer while `open`, since a Radix drawer needs a real DOM. The
// footer's submit button belongs to the form by id, so the submit is delivered to the form itself.
import React, { act } from 'react';

jest.mock('@landfall/warroom-ui', () => {
  const actual = jest.requireActual<typeof import('@landfall/warroom-ui')>('@landfall/warroom-ui');
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    Drawer: (p: { open: boolean; title: string; footer?: React.ReactNode; children?: React.ReactNode }) =>
      p.open ? R.createElement('div', { 'data-testid': 'drawer', 'data-title': p.title }, p.children, p.footer) : null,
  };
});
jest.mock('../api', () => ({
  listMaintenanceWindows: jest.fn(),
  createMaintenanceWindow: jest.fn(),
  updateMaintenanceWindow: jest.fn(),
  deleteMaintenanceWindow: jest.fn(),
  listSuppressedTriggers: jest.fn(),
}));

import { createMaintenanceWindow, listMaintenanceWindows, updateMaintenanceWindow, type MaintenanceWindowView } from '../api';
import { buttonByText, byTag, byTestId, click, installHostGlobals, mountOn, settle, unmount, type HostNode, type Mounted } from '../testing/hostNode';
import { MaintenanceWindowsConfig } from './MaintenanceWindowsConfig';

const listMock = listMaintenanceWindows as jest.MockedFunction<typeof listMaintenanceWindows>;
const createMock = createMaintenanceWindow as jest.MockedFunction<typeof createMaintenanceWindow>;
const updateMock = updateMaintenanceWindow as jest.MockedFunction<typeof updateMaintenanceWindow>;

const NIGHTLY: MaintenanceWindowView = {
  id: 'w1',
  name: 'Nightly staging deploy',
  scopeSource: 'datadog',
  scopeServiceId: 'staging-api',
  recurrenceKind: 'recurring',
  recurringDaysOfWeekUtc: [1, 3],
  recurringStartMinuteUtc: 120,
  recurringDurationMinutes: 60,
  enabled: true,
  active: false,
  createdBy: 'u1',
  updatedBy: 'u1',
  createdAt: '2026-09-10T10:00:00.000Z',
  updatedAt: '2026-09-10T10:00:00.000Z',
};

beforeAll(installHostGlobals);

let mounted: Mounted | null = null;
beforeEach(() => {
  listMock.mockReset();
  createMock.mockReset();
  updateMock.mockReset();
});
afterEach(async () => {
  await unmount(mounted);
  mounted = null;
});

async function type(node: HostNode | undefined, value: string): Promise<void> {
  if (!node) throw new Error('nothing to type into');
  await act(async () => {
    (node.reactProps()['onChange'] as (e: unknown) => void)({ target: { value } });
  });
  await settle();
}
const field = (c: HostNode, placeholder: string): HostNode | undefined => byTag(c, 'input').find((i) => i.getAttribute('placeholder') === placeholder);
/** Deliver the footer's submit: a button with `form=<id>` submits that form. */
async function submit(c: HostNode): Promise<void> {
  const form = byTag(c, 'form')[0];
  await act(async () => {
    (form.reactProps()['onSubmit'] as (e: unknown) => void)({ preventDefault: () => undefined });
  });
  await settle();
}
const openEdit = async (c: HostNode): Promise<void> => {
  await click(byTag(c, 'button').find((b) => b.getAttribute('aria-haspopup') === 'menu') ?? null);
  await click(c.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem')[0]);
};

describe('New window through the drawer', () => {
  it('sends the typed name and scope with the default recurring schedule, closes, and lists the new window first', async () => {
    listMock.mockResolvedValue([]);
    createMock.mockResolvedValue({ ...NIGHTLY, id: 'w9', name: 'Deploy freeze', scopeSource: 'datadog', scopeServiceId: undefined, recurringDaysOfWeekUtc: [0, 1, 2, 3, 4, 5, 6] });
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const c = mounted.container;
    await click(buttonByText(c, 'New window'));
    expect(byTestId(c, 'drawer')?.getAttribute('data-title')).toBe('New maintenance window');
    await type(field(c, 'e.g. Nightly staging deploy'), '  Deploy freeze ');
    await type(field(c, 'e.g. datadog'), 'datadog');
    await submit(c);
    expect(createMock).toHaveBeenCalledWith('acme', {
      name: 'Deploy freeze',
      scopeSource: 'datadog',
      recurrenceKind: 'recurring',
      recurringDaysOfWeekUtc: [0, 1, 2, 3, 4, 5, 6],
      recurringStartMinuteUtc: 120,
      recurringDurationMinutes: 60,
    });
    expect(byTestId(c, 'drawer')).toBeNull();
    expect(byTestId(c, 'maintenance-windows-list')?.textContent).toContain('Deploy freeze');
  });

  it('sends nothing and says why when the form is not valid', async () => {
    listMock.mockResolvedValue([]);
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const c = mounted.container;
    await click(buttonByText(c, 'New window'));
    await submit(c);
    expect(createMock).not.toHaveBeenCalled();
    expect(byTestId(c, 'drawer')?.textContent).toContain('Give the window a name.');
    await type(field(c, 'e.g. Nightly staging deploy'), 'Deploy freeze');
    await submit(c);
    expect(createMock).not.toHaveBeenCalled();
    expect(byTestId(c, 'drawer')?.textContent).toContain('Needs a source or a service.');
  });

  it('stays open with the reason when the server refuses', async () => {
    listMock.mockResolvedValue([]);
    createMock.mockRejectedValue(new Error('You must be an organization admin to manage maintenance windows.'));
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const c = mounted.container;
    await click(buttonByText(c, 'New window'));
    await type(field(c, 'e.g. Nightly staging deploy'), 'Deploy freeze');
    await type(field(c, 'e.g. datadog'), 'datadog');
    await submit(c);
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(byTestId(c, 'drawer')).not.toBeNull();
    expect(byTestId(c, 'drawer')?.textContent).toContain('You must be an organization admin to manage maintenance windows.');
  });
});

describe('Edit through the drawer', () => {
  it('starts from the stored window and sends only a PATCH without the kind', async () => {
    listMock.mockResolvedValue([NIGHTLY]);
    updateMock.mockResolvedValue({ ...NIGHTLY, name: 'Nightly deploy' });
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const c = mounted.container;
    await openEdit(c);
    expect(byTestId(c, 'drawer')?.getAttribute('data-title')).toBe('Edit maintenance window');
    expect(field(c, 'e.g. Nightly staging deploy')?.value).toBe('Nightly staging deploy');
    await type(field(c, 'e.g. Nightly staging deploy'), 'Nightly deploy');
    await submit(c);
    expect(updateMock).toHaveBeenCalledWith('acme', 'w1', {
      name: 'Nightly deploy',
      scopeSource: 'datadog',
      scopeServiceId: 'staging-api',
      recurringDaysOfWeekUtc: [1, 3],
      recurringStartMinuteUtc: 120,
      recurringDurationMinutes: 60,
    });
    expect(byTestId(c, 'drawer')).toBeNull();
    expect(byTestId(c, 'maintenance-windows-list')?.textContent).toContain('Nightly deploy');
  });

  it('refuses to clear a scope that was set, in the drawer, without calling the server', async () => {
    listMock.mockResolvedValue([NIGHTLY]);
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const c = mounted.container;
    await openEdit(c);
    await type(field(c, 'e.g. staging-api'), '');
    await submit(c);
    expect(updateMock).not.toHaveBeenCalled();
    expect(byTestId(c, 'drawer')?.textContent).toContain('A scope can be changed but not removed. Create a new window instead.');
  });
});
