// oncall-provider.token.ts — the DI token for the PROCESS-LEVEL default
// `OnCallProvider` (pluggable-core US4, research.md R18). The symbol itself is
// defined next to the port in @landfall/integrations so a lib can name it
// without importing core-api; this module is the Nest-side handle
// `OnCallModule` binds it with.
//
// Per-tenant resolution does NOT go through this token: `IntegrationsService
// .onCallReadPort(slug)` runs `resolveOnCallProvider` (`./resolve-oncall-provider`),
// where a tenant's own configured provider wins over this process default and a
// tenant whose configured provider is missing gets a clear error naming it.
export { ONCALL_PROVIDER } from '@landfall/integrations';
export type { OnCallProvider, OnCallProviderCapabilities, OnCallProviderContext } from '@landfall/integrations';
