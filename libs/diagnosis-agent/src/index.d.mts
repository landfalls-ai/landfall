// Type surface of @landfall/diagnosis-agent (pluggable-core T017). Runtime
// exports live in index.mjs; only the model-provider types are declared here.
export type { ModelProviderName, ModelProviderConfig } from './model-provider.d.mts';
export { buildModel, MODEL_PROVIDER_NAMES } from './model-provider.d.mts';
// pluggable-core T062 (research.md R14): the capability wall between the engine
// and its host — see ports.d.mts.
export type {
  AgentPorts,
  AgentContext,
  AgentScope,
  ScopeCapability,
  ScopeOperation,
  AgentWidgetCatalogEntry,
  DataQueryInput,
  DiscoveryInput,
  DataQueryResult,
  NarrationEvent,
  AgentFinding,
  AgentHypothesis,
  AgentProposal,
  AgentTimeWindow,
  AgentWidgetSpec,
  AgentWidgetOutcome,
  RoomActivityRow,
  OrgMemoryLookup,
} from './ports.d.mts';
