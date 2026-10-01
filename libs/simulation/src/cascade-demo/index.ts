// cascade-demo: a long-running, controllable cascading failure for live two-person
// sessions (demos/live-session). The model is pure (model.ts, lines.ts); infra.ts
// and control.ts are the I/O edges the CLI (cli.ts, not exported) drives.
//
// Deliberately not re-exported from the library root: nothing in a production
// path should be able to import it.
export * from './refs';
export * from './model';
export * from './lines';
export * from './alerts';
export * from './control';
export * from './infra';
