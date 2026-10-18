// MaintenanceWindowsConfig.test.tsx — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230, US1), reshaped by specs/20261018-ui-overhaul (T063, FR-005, FR-024).
//
// Jest + `renderToStaticMarkup`, no jsdom, `../api` mocked wholesale — the convention
// `RetractionDeliveryConfig.test.tsx`/`AdminAdmitConfig.test.tsx` state. The first render and the
// form are string-rendered; the list, the delete confirmation and the update/delete calls are
// driven through `testing/hostNode` (a mount onto a minimal host, no jsdom). The form's pure
// rules (`validateForm`, `formToCreate`, `formToUpdate`) are exported and unit-tested directly.
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  listMaintenanceWindows: jest.fn(() => new Promise(() => undefined)),
  createMaintenanceWindow: jest.fn(),
  updateMaintenanceWindow: jest.fn(),
  deleteMaintenanceWindow: jest.fn(),
  listSuppressedTriggers: jest.fn(),
}));

import { deleteMaintenanceWindow, listMaintenanceWindows, updateMaintenanceWindow, type MaintenanceWindowView } from '../api';
import { buttonByText, byRole, byTag, click, installHostGlobals, mountOn, settle, unmount, type Mounted } from '../testing/hostNode';
import {
  MaintenanceWindowForm,
  MaintenanceWindowsConfig,
  clockToMinutes,
  emptyForm,
  formToCreate,
  formToUpdate,
  recurrenceSummary,
  scopeSummary,
  validateForm,
  windowToForm,
  type FormState,
} from './MaintenanceWindowsConfig';

const listMock = listMaintenanceWindows as jest.MockedFunction<typeof listMaintenanceWindows>;
const updateMock = updateMaintenanceWindow as jest.MockedFunction<typeof updateMaintenanceWindow>;
const deleteMock = deleteMaintenanceWindow as jest.MockedFunction<typeof deleteMaintenanceWindow>;

const NIGHTLY: MaintenanceWindowView = {
  id: 'w1',
  name: 'Nightly staging deploy',
  scopeSource: 'datadog',
  scopeServiceId: 'staging-api',
  recurrenceKind: 'recurring',
  recurringDaysOfWeekUtc: [0, 1, 2, 3, 4, 5, 6],
  recurringStartMinuteUtc: 120,
  recurringDurationMinutes: 60,
  enabled: true,
  active: false,
  createdBy: 'u1',
  updatedBy: 'u1',
  createdAt: '2026-09-10T10:00:00.000Z',
  updatedAt: '2026-09-10T10:00:00.000Z',
};
const MIGRATION: MaintenanceWindowView = {
  id: 'w2',
  name: 'Planned migration',
  scopeSource: 'pagerduty',
  recurrenceKind: 'one_off',
  oneOffStartAt: '2026-09-11T02:00:00.000Z',
  oneOffEndAt: '2026-09-11T03:00:00.000Z',
  enabled: false,
  active: false,
  createdBy: 'u1',
  updatedBy: 'u1',
  createdAt: '2026-09-10T10:00:00.000Z',
  updatedAt: '2026-09-10T10:00:00.000Z',
};

const valid = (over: Partial<FormState> = {}): FormState => ({ ...emptyForm(), name: 'Nightly', scopeSource: 'datadog', ...over });

describe('MaintenanceWindowsConfig (first render)', () => {
  it('opens on the list, with no form: a title with its info tip, and the history behind a disclosure', () => {
    const html = renderToStaticMarkup(<MaintenanceWindowsConfig slug="acme" />);
    expect(html).toContain('data-testid="maintenance-windows-list"');
    expect(html).toContain('Maintenance windows');
    expect(html).toContain('Loading');
    expect(html.match(/<h2/g)).toHaveLength(1);
    expect(html).not.toContain('<h1');
    // The three-line description became an info tip beside the title; the form is not on screen.
    expect(html).toContain('aria-label="About maintenance windows"');
    expect(html).not.toContain('data-testid="maintenance-window-create-form"');
    expect(html).not.toContain('Trigger source');
    // The history is a closed disclosure, not a second card.
    expect(html).toMatch(/<details[^>]*data-testid="maintenance-windows-history"[^>]*>/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    expect(html).toContain('<summary>Suppression history</summary>');
  });
});

describe('the form (in the drawer)', () => {
  const render = (form: FormState, over: { editing?: boolean; error?: string | null } = {}): string =>
    renderToStaticMarkup(
      <MaintenanceWindowForm form={form} setForm={() => undefined} editing={over.editing ?? false} error={over.error ?? null} onSubmit={() => undefined} />,
    );

  it('keeps what must stay visible: the source-or-service rule and the UTC labels', () => {
    const html = render(emptyForm());
    expect(html).toContain('Needs a source or a service.');
    expect(html).toContain('Days (UTC)');
    expect(html).toContain('Start time (UTC)');
    expect(html).not.toContain('At least one of the two fields above');
  });

  it('lays Recurring and One-off out as radios beside their labels, and the days as seven chips', () => {
    const html = render(emptyForm());
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toMatch(/<label class="ds-choice-label"[^>]*>Recurring<\/label>/);
    expect(html).toMatch(/<label class="ds-choice-label"[^>]*>One-off<\/label>/);
    expect(html).not.toContain('type="checkbox"');
    expect(html.match(/class="ss-day"/g)).toHaveLength(7);
    // A new window starts on every day, each chip pressed.
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(7);
    expect(html).toContain('type="time"');
  });

  it('shows the one-off fields instead of the days, and locks the kind while editing', () => {
    const oneOff = render({ ...emptyForm(), recurrenceKind: 'one_off' });
    expect(oneOff).toContain('type="datetime-local"');
    expect(oneOff).not.toContain('ss-day');
    const editing = render(emptyForm(), { editing: true });
    expect(editing.match(/disabled/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('shows a form error as an alert', () => {
    const html = render(emptyForm(), { error: 'Give the window a name.' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Give the window a name.');
  });
});

describe('summaries', () => {
  it('reads a recurring window as "Every day 02:00 to 03:00 UTC"', () => {
    expect(recurrenceSummary(NIGHTLY)).toBe('Every day 02:00 to 03:00 UTC');
  });
  it('lists the days of a partial week and wraps past midnight', () => {
    expect(recurrenceSummary({ ...NIGHTLY, recurringDaysOfWeekUtc: [5, 1, 3], recurringStartMinuteUtc: 23 * 60 + 30, recurringDurationMinutes: 90 })).toBe(
      'Every Mon, Wed, Fri 23:30 to 01:00 UTC',
    );
  });
  it('reads a one-off on one day with the end time only, and across days with both dates', () => {
    expect(recurrenceSummary(MIGRATION)).toBe('One-off, 2026-09-11 02:00 to 03:00 UTC');
    expect(recurrenceSummary({ ...MIGRATION, oneOffEndAt: '2026-09-12T03:00:00.000Z' })).toBe('One-off, 2026-09-11 02:00 to 2026-09-12 03:00 UTC');
  });
  it('names the scope in words, and a dash when there is none', () => {
    expect(scopeSummary(NIGHTLY)).toBe('Source datadog · Service staging-api');
    expect(scopeSummary({ ...NIGHTLY, scopeSource: undefined, scopeServiceId: undefined })).toBe('-');
  });
});

describe('form rules', () => {
  it('parses a clock and refuses a bad one', () => {
    expect(clockToMinutes('02:00')).toBe(120);
    expect(clockToMinutes('2:05')).toBe(125);
    expect(clockToMinutes('24:00')).toBeUndefined();
    expect(clockToMinutes('0200')).toBeUndefined();
  });

  it('says what is wrong in plain words', () => {
    expect(validateForm({ ...emptyForm() })).toBe('Give the window a name.');
    expect(validateForm({ ...emptyForm(), name: 'x' })).toBe('Needs a source or a service.');
    expect(validateForm(valid({ recurringDays: new Set() }))).toBe('Pick at least one day.');
    expect(validateForm(valid({ recurringStartTime: 'soon' }))).toBe('Enter a start time like 02:00.');
    expect(validateForm(valid({ recurringDurationMinutes: '0' }))).toBe('Duration must be 1 to 1440 minutes.');
    expect(validateForm(valid({ recurrenceKind: 'one_off' }))).toBe('Pick a start and an end.');
    expect(validateForm(valid({ recurrenceKind: 'one_off', oneOffStartAt: '2026-09-11T03:00', oneOffEndAt: '2026-09-11T02:00' }))).toBe('The end must be after the start.');
    expect(validateForm(valid())).toBeNull();
  });

  it('builds the create body for a recurring window, days sorted', () => {
    expect(formToCreate(valid({ recurringDays: new Set([3, 1]), recurringStartTime: '03:30', recurringDurationMinutes: '45' }))).toEqual({
      name: 'Nightly',
      scopeSource: 'datadog',
      recurrenceKind: 'recurring',
      recurringDaysOfWeekUtc: [1, 3],
      recurringStartMinuteUtc: 210,
      recurringDurationMinutes: 45,
    });
  });

  it('reads a one-off in UTC, the way its labels say', () => {
    expect(formToCreate(valid({ recurrenceKind: 'one_off', oneOffStartAt: '2026-09-11T02:00', oneOffEndAt: '2026-09-11T03:00' }))).toEqual({
      name: 'Nightly',
      scopeSource: 'datadog',
      recurrenceKind: 'one_off',
      oneOffStartAt: '2026-09-11T02:00:00.000Z',
      oneOffEndAt: '2026-09-11T03:00:00.000Z',
    });
  });

  it('starts an edit from what is stored, and round-trips it', () => {
    const form = windowToForm(NIGHTLY);
    expect(form.name).toBe('Nightly staging deploy');
    expect(form.recurringStartTime).toBe('02:00');
    expect(form.recurringDurationMinutes).toBe('60');
    expect([...form.recurringDays]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const oneOff = windowToForm(MIGRATION);
    expect(oneOff.oneOffStartAt).toBe('2026-09-11T02:00');
    expect(formToCreate(oneOff)?.oneOffEndAt).toBe('2026-09-11T03:00:00.000Z');
  });

  it('an edit never sends the kind, and cannot remove a scope that was set', () => {
    const changed = formToUpdate({ ...windowToForm(NIGHTLY), name: 'Renamed' }, NIGHTLY);
    expect('patch' in changed && changed.patch.name).toBe('Renamed');
    expect('patch' in changed && 'recurrenceKind' in changed.patch).toBe(false);
    // Switching the form's kind has no effect on an existing window's PATCH.
    const flipped = formToUpdate({ ...windowToForm(NIGHTLY), recurrenceKind: 'one_off' }, NIGHTLY);
    expect('patch' in flipped && flipped.patch.recurringDaysOfWeekUtc).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(formToUpdate({ ...windowToForm(NIGHTLY), scopeServiceId: '' }, NIGHTLY)).toEqual({
      error: 'A scope can be changed but not removed. Create a new window instead.',
    });
    // A scope that was never set may be added.
    expect('patch' in formToUpdate({ ...windowToForm(MIGRATION), scopeServiceId: 'checkout' }, MIGRATION)).toBe(true);
  });
});

describe('MaintenanceWindowsConfig (loaded)', () => {
  let mounted: Mounted | null = null;
  beforeAll(installHostGlobals);
  beforeEach(() => {
    listMock.mockReset();
    updateMock.mockReset();
    deleteMock.mockReset();
  });
  afterEach(async () => {
    await unmount(mounted);
    mounted = null;
  });

  it('with no windows it says so once and offers one New window', async () => {
    listMock.mockResolvedValue([]);
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const text = mounted.container.textContent;
    expect(text).toContain('No maintenance windows');
    expect(text).toContain('Silence automated alerts during planned work.');
    expect(byTag(mounted.container, 'button').filter((b) => b.textContent.trim() === 'New window')).toHaveLength(1);
    expect(mounted.container.textContent).not.toContain('Trigger source');
  });

  it('lists each window with its schedule, scope and state, and a switch and a menu per row', async () => {
    listMock.mockResolvedValue([NIGHTLY, { ...MIGRATION, active: false }]);
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const { container } = mounted;
    const text = container.textContent;
    expect(text).toContain('Nightly staging deploy');
    expect(text).toContain('Every day 02:00 to 03:00 UTC');
    expect(text).toContain('Source datadog · Service staging-api');
    expect(text).toContain('One-off, 2026-09-11 02:00 to 03:00 UTC');
    expect(text).toContain('Disabled');
    expect(byRole(container, 'switch')).toHaveLength(2);
    expect(byTag(container, 'button').filter((b) => b.getAttribute('aria-haspopup') === 'menu')).toHaveLength(2);
    // With rows on screen the one New window sits in the header.
    expect(byTag(container, 'button').filter((b) => b.textContent.trim() === 'New window')).toHaveLength(1);
  });

  it('the switch PATCHes only the enabled flag', async () => {
    listMock.mockResolvedValue([NIGHTLY]);
    updateMock.mockResolvedValue({ ...NIGHTLY, enabled: false });
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    await click(byRole(mounted.container, 'switch')[0]);
    expect(updateMock).toHaveBeenCalledWith('acme', 'w1', { enabled: false });
    expect(mounted.container.textContent).toContain('Disabled');
  });

  it('Delete asks first: nothing is deleted until it is confirmed, and Cancel puts the row back', async () => {
    listMock.mockResolvedValue([NIGHTLY]);
    deleteMock.mockResolvedValue(undefined);
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const { container } = mounted;

    // Open the row menu and choose Delete.
    await click(byTag(container, 'button').find((b) => b.getAttribute('aria-haspopup') === 'menu') ?? null);
    const items = container.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Edit', 'Delete']);
    await click(items[1]);

    expect(deleteMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Delete this window?');
    expect(buttonByText(container, 'Delete window')).not.toBeNull();

    // Cancel: still there, still nothing deleted.
    await click(buttonByText(container, 'Cancel'));
    expect(deleteMock).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Delete this window?');
    expect(container.textContent).toContain('Nightly staging deploy');

    // Ask again and confirm.
    await click(byTag(container, 'button').find((b) => b.getAttribute('aria-haspopup') === 'menu') ?? null);
    await click(container.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem')[1]);
    await click(buttonByText(container, 'Delete window'));
    expect(deleteMock).toHaveBeenCalledWith('acme', 'w1');
    expect(container.textContent).not.toContain('Nightly staging deploy');
    expect(container.textContent).toContain('No maintenance windows');
  });

  it('shows the delete as under way on the button that was pressed, which keeps its fill', async () => {
    listMock.mockResolvedValue([NIGHTLY]);
    let finish: () => void = () => undefined;
    deleteMock.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const { container } = mounted;
    await click(byTag(container, 'button').find((b) => b.getAttribute('aria-haspopup') === 'menu') ?? null);
    await click(container.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem')[1]);
    expect(buttonByText(container, 'Delete window')?.getAttribute('aria-busy')).toBeNull();
    await click(buttonByText(container, 'Delete window'));
    const pressed = buttonByText(container, 'Delete window');
    expect(pressed?.getAttribute('aria-busy')).toBe('true');
    expect(pressed?.getAttribute('class')).toContain('ds-btn--danger');
    // Cancel is only unavailable, not busy.
    expect(buttonByText(container, 'Cancel')?.getAttribute('aria-busy')).toBeNull();
    expect(buttonByText(container, 'Cancel')?.getAttribute('disabled')).not.toBeNull();
    await act(async () => {
      finish();
    });
    await settle();
  });

  it('a failed delete is shown and the window stays', async () => {
    listMock.mockResolvedValue([NIGHTLY]);
    deleteMock.mockRejectedValue(new Error('You must be an organization admin to manage maintenance windows.'));
    mounted = await mountOn(<MaintenanceWindowsConfig slug="acme" />);
    const { container } = mounted;
    await click(byTag(container, 'button').find((b) => b.getAttribute('aria-haspopup') === 'menu') ?? null);
    await click(container.findAll((n) => n.nodeType === 1 && n.getAttribute('role') === 'menuitem')[1]);
    await click(buttonByText(container, 'Delete window'));
    expect(container.textContent).toContain('You must be an organization admin to manage maintenance windows.');
    expect(container.textContent).toContain('Nightly staging deploy');
  });
});
