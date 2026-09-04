// Barrel for the raw signal model (feature 002, US2). `EntityRef` is the only
// surviving normalized shape (it scopes an incident's reads); everything else is
// the raw provenance envelope + plugin descriptors.
export * from './entity';
export * from './raw';
export * from './window';
