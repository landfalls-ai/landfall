// @landfall/org-ui — the organization-level React surface, shared by apps/web
// and the Landfall Edge panel (specs/20260914-090029-edge-desktop-parity).
//
// Pages arrive here in the order research R4 prescribes (P3a–P3e); until then
// the package exports only its host seam. `apps/web` re-exports whatever moves
// so no page ever exists twice (FR-023).
export {
  configureOrgUi,
  orgHost,
  isOrgUiConfigured,
  type OrgHost,
  type OrgRoutes,
  type IntegrationsSection,
  type OrgSettingsSection,
  type YourSettingsTab,
} from './host';
