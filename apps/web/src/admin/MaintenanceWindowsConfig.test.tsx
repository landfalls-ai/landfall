// MaintenanceWindowsConfig.test.tsx — specs/20260910-222116-maintenance-suppression-windows
// (epic #201, story #230, US1).
//
// Jest + `renderToStaticMarkup`, no jsdom, `../api` mocked wholesale — the convention
// `RetractionDeliveryConfig.test.tsx`/`AdminAdmitConfig.test.tsx` state. Only the synchronous
// first render is exercised here; the create-form validation logic (`formToCreate`) is exported
// and unit-tested directly, which needs no DOM at all.
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  listMaintenanceWindows: jest.fn(() => new Promise(() => undefined)),
  createMaintenanceWindow: jest.fn(),
  updateMaintenanceWindow: jest.fn(),
  deleteMaintenanceWindow: jest.fn(),
  listSuppressedTriggers: jest.fn(),
}));

import { MaintenanceWindowsConfig } from './MaintenanceWindowsConfig';

describe('MaintenanceWindowsConfig', () => {
  it('renders the list card, the create form, and the history card on first render', () => {
    const html = renderToStaticMarkup(<MaintenanceWindowsConfig slug="acme" />);
    expect(html).toContain('data-testid="maintenance-windows-list"');
    expect(html).toContain('data-testid="maintenance-window-create-form"');
    expect(html).toContain('data-testid="maintenance-windows-history"');
    expect(html).toContain('Maintenance windows');
    expect(html).toContain('Loading');
    // FR-008/SC-005's exemption, stated on-screen — not just in the spec.
    expect(html).toContain('never suppressed');
  });
});
