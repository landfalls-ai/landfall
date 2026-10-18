// @landfall/org-ui — the organization-level surface, extracted from
// `apps/web` (specs/20260914-090029-edge-desktop-parity, research R4; plan.md
// "libs/org-ui"). One implementation of Home, Incidents, Integrations,
// Grandbo, Architecture, Settings and Your settings, rendered by the web and
// by the Edge panel through `configureOrgUi` — the same shape as
// `@landfall/warroom-ui`'s host seam, one level up. `apps/web` re-exports
// what it used to own.
export * from './host';
export * from './api';
export * from './hooks/useMyRole';
export * from './hooks/useCurrentUser';
export * from './hooks/useOrgName';
export * from './hooks/useViewOnce';
export * from './lib/incidentDisplayId';
export * from './lib/alertSourceLabel';
export * from './lib/groupParticipants';
export { OrgDashboardPage, coerceTab, type OrgDashboardTab } from './pages/OrgDashboardPage';
export { ResourcePage, type ResourcePageProps } from './features/resources/ResourcePage';
export * from './api/resources';
export { IntegrationsPage } from './pages/IntegrationsPage';
export { YourSettingsPage } from './pages/YourSettingsPage';
export { ContactPrompt } from './features/contact/ContactPrompt';
export { contactReminderAllowedOnRoute } from './features/contact/useContactPrompt';
export { ContactStep } from './features/contact/ContactStep';
export { SecuritySettingsPage } from './pages/SecuritySettingsPage';
export { PostmortemPage } from './pages/PostmortemPage';
export { CommsPage, commsViewPatch } from './pages/CommsPage';
export { StatusPage } from './pages/StatusPage';
export * from './pages/onCallJoinDisplay';
export * from './features/org/apiErrors';
export { SettingsManagedByAdmins } from './features/settings/SettingsManagedByAdmins';
export { IntegrationsTabs, readIntegrationsSection } from './features/integrations/IntegrationsTabs';
