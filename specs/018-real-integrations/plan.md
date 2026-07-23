# Plan: Real Integrations (018)
018a: a pure-TS `libs/integrations` — Integration adapter port + registry + config-schema types +
health-check engine + a MockIntegrationAdapter (test template; NO real API). Jest-gated. Later: core-api
IntegrationsModule (list/configure/health endpoints, secrets via vault), a web Integrations page + wizards,
then provider adapters in waves (each with an API research note). Constitution Check: PASS — no new infra;
real creds are user-entered (V/II); gate uses contract tests + fixtures, never real APIs. Structure:
libs/integrations/src/{index,types,registry,validate,mock-adapter}.ts + test.
