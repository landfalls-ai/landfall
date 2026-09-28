// @landfall/scribe — the postmortem draft projection (feature 008). Pure TS:
// buildPostmortem folds the incident timeline (findings/hypotheses/widgets/edge
// contributions/remediations) into a structured, attributed, read-only draft that
// a human finalizes. No external publish (that is feature 009).
export * from './types';
export * from './postmortem';
// 2026-09-28 readable record: the plain wording the fold and the export share.
export * from './readable';
// Landfall Edge T190 — the record rendered to a file. An ADD-ON to the live
// view, not a second record: it takes a draft that has ALREADY been through the
// service's redaction boundary and turns it into bytes for the shipped
// `upload_artifact` path. It holds no redactor and never will (FR-051's one
// ruleset, one boundary).
export * from './export';
