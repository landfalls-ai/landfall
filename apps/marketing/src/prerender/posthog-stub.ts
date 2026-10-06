// posthog-js stand-in for the BUILD-TIME prerender bundle only, substituted via
// `resolve.alias` in vite.ssr.config.ts. Mirrors apps/docs/src/prerender/posthog-stub.ts,
// for the same reason: posthog-js is a browser library, whether importing it under
// plain Node is safe is its business rather than ours, and the prerender never
// initializes analytics anyway (initAnalytics lives in main.tsx, which the prerender
// entry deliberately does not import). Stubbing the module out makes "no analytics
// code runs and no network is touched during prerendering" true by construction
// instead of by hoping the real module's import side effects are harmless in Node.
//
// The two methods below are the ones analytics/client.ts calls (it stopped calling
// `identify` on 2026-10-06, when the visit id moved to `bootstrap`). Both are
// unreachable during prerendering (nothing calls initAnalytics or track), so they
// are inert placeholders rather than recording stubs.
const posthogStub = {
  init: (): void => undefined,
  capture: (): void => undefined,
};

export default posthogStub;
