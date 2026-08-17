// posthog-js stand-in for the BUILD-TIME prerender bundle only, substituted
// via `resolve.alias` in vite.ssr.config.ts. posthog-js is a browser library;
// whether importing it under plain Node is even safe is its business, not
// ours, and the prerender never initializes analytics anyway (initAnalytics
// lives in main.tsx, which the prerender entry does not import). Stubbing the
// module out makes "no analytics code runs and no network is touched during
// prerendering" true by construction instead of by hoping the real module's
// import side effects are harmless in Node. The three methods below are the
// ones analytics/client.ts calls; all are unreachable during prerendering
// (nothing calls initAnalytics or track), so they are inert placeholders.
const posthogStub = {
  init: (): void => undefined,
  identify: (): void => undefined,
  capture: (): void => undefined,
};

export default posthogStub;
