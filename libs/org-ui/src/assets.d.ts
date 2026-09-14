// Ambient declarations for the static assets this lib imports, on top of
// `libs/warroom-ui/src/assets.d.ts` (included by tsconfig.lib.json): the
// integrations catalogue ships one vendor mark as an `.ico`.
declare module '*.ico' {
  const src: string;
  export default src;
}
