// config-store.token.ts — the Nest DI token for the ConfigStore port (feature
// 035). The port itself stays in `libs/integrations`, unchanged — this token
// just lets `IntegrationsModule` bind a durable implementation without the
// port needing to be a class (it's an interface).
export const CONFIG_STORE = Symbol('CONFIG_STORE');
