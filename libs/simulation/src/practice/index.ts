// practice: the scenario catalog and kit behind the Demo sandbox. Exported from the
// library root as the `practice` namespace, so its generic names (ScenarioCard,
// Debrief, Tone...) stay out of the root.
export * from './types';
export * from './io';
export * from './catalog';
export * from './cleanup';
export { egressCascade, type CascadeState } from './scenarios/cascade';
export { oneBadValue, type OneBadValueState } from './scenarios/one-bad-value';
/** Whether a sandbox has the EC2 service (some scenarios use real network resources when it does). */
export { detectNetworkMode } from '../cascade-demo/infra';
