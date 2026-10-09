// Ambient declarations for the static assets this lib imports.
//
// `apps/web` gets these from `vite/client` via its own `vite-env.d.ts`. The lib
// cannot rely on that: it is consumed by two hosts, and the Edge panel's
// renderer is a different Vite build with its own env. Declaring the handful of
// asset types the surface actually imports keeps `tsc -p tsconfig.lib.json`
// honest without making the lib depend on a particular bundler's global types.
//
// The VALUE is a URL string in every bundler that handles these (Vite emits a
// hashed asset path), and Jest maps them to `test/file-stub.js` — so the type
// here matches what both environments actually produce.
declare module '*.svg' {
  const src: string;
  export default src;
}
declare module '*.png' {
  const src: string;
  export default src;
}
declare module '*.gif' {
  const src: string;
  export default src;
}
declare module '*.css';
