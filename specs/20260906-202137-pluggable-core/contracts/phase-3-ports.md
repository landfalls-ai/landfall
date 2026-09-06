# Contract: Phase 3 ports

## WidgetTypePlugin (`libs/widget-catalog`)

```ts
interface WidgetTypePlugin<T extends WidgetType = WidgetType> {
  readonly type: T;
  readonly entry: WidgetCatalogEntry;
  validate(data: unknown): data is WidgetDataByType[T];
  describeForAgent(): string;
  readonly op: CodegenOp; // replaces OP_FOR
}
```
Registry: `registerWidgetType(plugin)`; duplicate `type` throws at startup. UI registry
`Record<WidgetType, WidgetRenderer>` replaces the `WidgetCard` switch. Test: registering a
fixture type makes it appear in `catalogForAgents()`, generate through codegen, and render.

## RemediationAdapter (`libs/remediation`)

```ts
interface RemediationAdapter {
  readonly name: string;
  capabilities(): { dryRun: boolean };
  describe(): { name: string; summary: string };
  dryRun(proposal: RemediationProposal): Promise<DryRunResult>;
}
```
Tests: `Expect<Equal<keyof RemediationAdapter, 'name' | 'capabilities' | 'describe' | 'dryRun'>>`
(helper added to `libs/testing`) and a source scan of `libs/remediation` and `apps/core-api/src/remediation` for
`execute|apply|rollback` members.

## Authorizer (`libs/auth`, token `AUTHORIZER`)

`check`, `writeTuples`, `deleteTuples` (the existing `OpenFgaService` surface).
`OpenFgaAuthorizer` is that class implementing the port and keeps the model. `InMemoryAuthorizer` implements the model's relations for
the fixtures the permission tests use. Conformance: default deny; write then check true;
tenant-scoped objects never satisfy another tenant's user.

## AuditSink (`libs/observability`, token `AUDIT_SINK`)

`record(entry)` only; `verifyAuditChain` stays a pure function. `FanOutAuditSink(primary,
secondaries[])`. `dashboard-engine`'s `AuditSink` renamed `RenderAuditSink` first.
Conformance: chain verifies after N records; a tampered entry fails verification; fan-out
delivers to every sink.

## Feature flags (OpenFeature)

`FlagsService.isEnabled(key, { tenantId, plan })` over `OpenFeature.getClient()`.
`BuiltinFlagProvider` resolves plan `featureFlags` then env booleans. Test: a flag set for one
tenant's plan is false for another.

## WorkflowRunner (`apps/core-api/src/workflows`, token `WORKFLOW_RUNNER`)

`runStage(config, stage, ctx)` (today's surface). `StepWorkflowRunner` is the existing step
runner implementing the port; the NATS subscription stays in the module;
`InMemoryWorkflowRunner` records calls.
