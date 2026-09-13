// @landfall/artifacts — shared-artifact policy, content addressing, event
// builder + projection for uploading a locally-created file into a war room
// (feature 025). Pure TS: no NestJS, no DB, no transport — the size/type
// policy, safe-render classification, content addressing, filename
// sanitization, and the `artifact.shared` projection are all functions, so they
// are exhaustively unit-testable. Byte storage + HTTP wiring live in core-api.
export * from './types';
export * from './policy';
export * from './storage-key';
export * from './sanitize';
export * from './events';
export * from './projection';
export * from './text-excerpt';
