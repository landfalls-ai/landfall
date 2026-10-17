// The organization surface's typed API layer (specs/20260914-090029-edge-
// desktop-parity, research R4). Flattened like the web's own barrel was, so
// `import { … } from '../../api'` inside a moved feature resolves exactly as
// it did in `apps/web`. The shared client and the war-room modules come from
// `@landfall/warroom-ui`; everything else lives here. `apps/web/src/api/index.ts`
// re-exports this barrel.
export {
  apiBase,
  authHeaders,
  fetchJson,
  fetchResponse,
  fetchVoid,
  incidentPath,
  orgPath,
  parseError,
  type FetchOptions,
} from '@landfall/warroom-ui';
export * from '@landfall/warroom-ui/src/api/incidents';
export * from '@landfall/warroom-ui/src/api/warroom';
export * from '@landfall/warroom-ui/src/api/vetting';
export * from '@landfall/warroom-ui/src/api/admission';
export * from '@landfall/warroom-ui/src/api/oncall';
export * from '@landfall/warroom-ui/src/api/voice';
export * from '@landfall/warroom-ui/src/api/assistants';
export * from '@landfall/warroom-ui/src/api/me';
export * from './agentDefinition';
export * from './apiKeys';
export * from './architectureMap';
export * from './businessProcesses';
export * from './audit';
export * from './aws';
export * from './billing';
export * from './buzz';
export * from './comms';
export * from './contact';
export * from './demo';
export * from './governanceSettings';
export * from './followUps';
export * from './guestJoin';
export * from './integrations';
// specs/20261003-020000-k8s-cluster-agent: cluster connections and their agent tokens.
export * from './kubernetes';
export * from './invitations';
export * from './learning';
export * from './maintenance-windows';
export * from './marketplace';
export * from './metrics';
export * from './nativeOnCall';
export * from './overview';
export * from './org-memory';
export * from './orgAuth';
export * from './organizations';
export * from './scim';
export * from './selfMonitoring';
export * from './slo';
export * from './sso';
export * from './tenant-idp';
export * from './vault';
export * from './vendorStatus';
export * from './workflows';
