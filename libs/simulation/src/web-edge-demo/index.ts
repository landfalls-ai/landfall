// web-edge-demo: a long-running, controllable web-edge incident for live demos.
// The story model is pure (story.ts); aws.ts and control.ts are the I/O edges the
// CLI (cli.ts, not exported) drives.
export * from './refs';
export * from './story';
export * from './control';
export * from './aws';
