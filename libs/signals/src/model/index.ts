// Barrel for the raw signal model (feature 002, US2). `EntityRef` is the only
// surviving normalized shape (it scopes an incident's reads); everything else is
// the raw provenance envelope + plugin descriptors. 20260906-204144-data-source-sdk
// adds `shapes` (the optional shaped views a source may offer).
export * from './entity';
export * from './raw';
export * from './shapes';
export * from './window';
