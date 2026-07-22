# Feature Specification: Dynamic Dashboard Engine

**Feature Branch**: `003-dashboard-engine`
**Created**: 2026-07-22
**Status**: Draft
**Input**: User description: "The dynamic dashboard engine — the deep infrastructure that powers Landfall's generative canvas … a secure sandbox that executes agent-generated code … a self-debug loop … a HYBRID canvas contract (typed UI widget library + dynamic sandboxed code behind widgets) … real-time updates … the dashboard is a per-incident, versioned artifact … Security is first-class."

## Overview

This feature is the **engine** behind Landfall's generative canvas (PRODUCT_PLAN §4.2, hybrid model): the deep infrastructure that **safely executes agent-generated code** to build a **per-incident dynamic dashboard** in real time. It builds on feature 001 (realtime, tenancy, timeline, audit) and feature 002 (read-only, credential-proxied **raw-data plugins**; trigger → war room).

The engine does **not** decide *what* to investigate — that reasoning is the Diagnosis Agent (a later feature). This feature provides the machinery the agent drives:

1. A **secure sandbox** that runs untrusted, model-generated code (data-fetch + transform + widget-data logic) under strict isolation — read-only data **only** through the feature-002 plugin proxy (never holding provider/prod credentials), no ambient network or filesystem, and hard CPU/memory/time limits.
2. A **self-debug loop**: when generated code errors, the engine feeds the error back to a code-generation callback and retries until it works or gives up cleanly with a diagnostic.
3. A **hybrid canvas contract**: a **typed widget library** renders the grid (chart, table, log view, stat tile, timeline, …) — the agent never emits freeform HTML — while the **dynamic sandboxed code produces each widget's data**, validated against the widget's typed data contract before render.
4. **Real-time updates**: widgets refresh live as their data changes, propagated to all viewers.
5. The dashboard is a **per-incident, versioned artifact** attached to the incident timeline — replayable and auditable.

**Security is a first-class concern throughout** (constitution Principle II): running model-generated code is the central risk this feature must contain.

**Out of scope** (later features): the Diagnosis Agent's investigation reasoning / prompting strategy (this engine exposes a code-generation *callback* it drives, and can be exercised with a stub/fixture generator); write/remediation actions; new data sources beyond feature 002's plugins.

## Clarifications

### Session 2026-07-22

Grounded in a working reference engine the team built (`WorkSpacePrivate/dashboard-engine/realtime-engine`) — agent-authored dashboard widgets as real **WebAssembly** with zero ambient authority, two nested sandboxes, and a credential wall. The reference resolves the spec's open sandbox-technology question and its adversarial-test shape; the following decisions adapt it to Landfall's stack.

- Q: Which sandbox technology runs the untrusted agent-generated code? → A: **WebAssembly** — agent code is compiled to WASM and instantiated with zero ambient authority (its only import is a host log function; no network/filesystem/credential import exists).
- Q: Where does the untrusted WASM execute? → A: **Server-side, in an isolated sandbox worker** (not per-viewer in the browser). The worker runs a widget's code once and pushes its produced data to all viewers via the feature-001 realtime bus. Because untrusted code runs inside our own infrastructure, the worker MUST use microVM/Kata-grade isolation.
- Q: How does the agent supply widget logic — full code or a constrained spec? → A: **Full build-and-sign pipeline (agent writes real code)** — the two nested sandboxes are: (1) a **build-time** boundary that compiles the code, validates its imports against an allowlist, checks required exports, hashes it, and signs a manifest binding `{hash, scope}`; (2) a **runtime** boundary that verifies the artifact hash against the signed manifest before executing it. Unsigned/tampered artifacts are refused.
- Q: What is the credential boundary the sandbox reads data through? → A: **Feature 002's read-only credential-proxied plugins.** The sandbox has no data path except a host-mediated call that the proxy gates: the proxy derives the tenant from the verified session (never from code-supplied input), checks the request against the module's **signed manifest scope**, and only then invokes the read-only provider plugin. The generated code never holds provider/platform credentials. Scope violations (forged tenant/source/resource) are denied server-side.
- Q: Does the sandbox produce data or UI markup? → A: **Data only.** Generated code produces widget *data* (validated against the widget type's data contract); a fixed, typed widget library renders it host-side. There is no path for generated code to emit HTML/markup (the hybrid-canvas safety property).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Execute agent-generated widget code safely in a sandbox (Priority: P1)

The engine receives a unit of generated code for a widget and runs it in an isolated sandbox, giving it **only** read-only, credential-proxied access to the feature-002 data plugins, under strict resource and time limits. It returns the widget's produced data, or a structured error — and **no code, however malicious, can escape the sandbox, reach credentials, open network/filesystem, or exhaust the host**.

**Why this priority**: This is the core and the highest-risk capability. Everything else (self-debug, rendering, refresh) depends on being able to run untrusted model code safely. It is independently valuable and must be proven in isolation.

**Independent Test**: Submit benign widget code that calls a plugin and returns data → the data is returned. Submit hostile/abusive code — an infinite loop, excessive memory, an attempt to read the filesystem, open a socket, or access credentials/environment — and confirm each is **contained** (killed on limit, denied capability) with no host impact and no credential/network/fs access.

**Acceptance Scenarios**:

1. **Given** valid widget code that fetches via a plugin, **When** the engine executes it, **Then** the widget's data is returned within the limits, and the plugin call went through the read-only credential-proxy (the code never saw credentials).
2. **Given** code that loops forever or exceeds the CPU/time limit, **When** executed, **Then** it is terminated at the limit and reported as a timeout — the host is unaffected.
3. **Given** code that tries to allocate beyond the memory limit, **When** executed, **Then** it is terminated and reported, not the host.
4. **Given** code that attempts filesystem access, an outbound network connection, or to read environment/credentials, **When** executed, **Then** the attempt fails (capability denied) — the sandbox exposes only the plugin data API.
5. **Given** any execution, **When** it runs, **Then** it is tenant-scoped and audited (who/what code/which plugins/outcome), and the code cannot access another tenant's data.

---

### User Story 2 - Self-debug loop for generated code (Priority: P1)

When generated code fails (throws, times out, or returns data that doesn't satisfy the widget's contract), the engine feeds the failure back to the code-generation callback and requests a revision, retrying up to a bounded limit. If it still fails, the engine gives up **cleanly** — surfacing a clear diagnostic rather than a broken widget or a hang.

**Why this priority**: Model-generated code frequently fails on first try; a bounded, automated repair loop is what makes the generative dashboard actually work in practice (per the vision: "debug until it's working"). It depends on US1's safe execution.

**Independent Test**: Provide a generator whose code errors on attempt 1 and succeeds on attempt 2 → the widget succeeds after one retry. Provide a generator that always errors → the engine stops after the retry limit and returns a clear, structured failure (no infinite loop, no hang, no partial/dangling execution).

**Acceptance Scenarios**:

1. **Given** code that errors once then succeeds, **When** the engine runs the loop, **Then** it captures the error, requests a revision (passing the error as context), and succeeds within the retry budget.
2. **Given** code that always fails, **When** the loop runs, **Then** it stops at the configured max attempts and returns a structured "could not produce this widget" result with the last error — never loops indefinitely.
3. **Given** the loop, **When** each attempt runs, **Then** every attempt (code + error) is recorded for provenance/debugging.
4. **Given** a retry, **When** it runs, **Then** it is subject to the same sandbox limits (a failing widget cannot consume unbounded resources across retries — total budget is bounded).

---

### User Story 3 - Hybrid canvas: render widgets from a typed library, data from sandboxed code (Priority: P1)

The dashboard is a grid of **typed widget shells** from a fixed component library (chart, table, log view, stat tile, timeline, …). The **shape** of each widget is a known, versionable typed component; the **data** feeding it is produced by that widget's sandboxed code. The engine validates the produced data against the widget's typed data contract before it is rendered — so the agent supplies data logic, never freeform HTML.

**Why this priority**: This is the hybrid contract that keeps the UI safe/consistent while allowing arbitrary data logic. It's how the executed code (US1/US2) becomes a visible dashboard.

**Independent Test**: Given a widget of type `chart` with sandboxed code that returns series data → it renders in the chart shell. Given code that returns data not matching the widget's data contract → it is rejected (surfaced as a widget error, routed into the self-debug loop) and never rendered as-is. Confirm no path lets generated code inject raw HTML/markup into the page.

**Acceptance Scenarios**:

1. **Given** a widget spec (type + its sandboxed data code), **When** the code produces contract-valid data, **Then** the widget renders in the typed shell of that type.
2. **Given** produced data that violates the widget type's data contract, **When** validated, **Then** it is rejected (and fed to the self-debug loop), not rendered.
3. **Given** the widget library, **When** the agent composes a dashboard, **Then** it can only use library widget types — there is no way to inject freeform HTML/scripts into the rendered page.
4. **Given** a dashboard, **When** rendered, **Then** it is a grid of widgets each traceable to the code + plugin calls that produced its data (provenance).

---

### User Story 4 - Real-time widget refresh (Priority: P2)

Widgets refresh live as their underlying data changes — the engine re-runs each widget's data code on a cadence (or on a data signal) and pushes updated data to every viewer of the incident dashboard, so the canvas is a live view, not a snapshot.

**Why this priority**: A live incident dashboard must update as the situation evolves (the whole point of a "war room" canvas). It depends on US1–US3 and reuses feature 001's realtime.

**Independent Test**: Open a dashboard with a data-backed widget; change the underlying data (e.g. via the feature-002 simulator); confirm the widget's value updates for a subscribed viewer within the latency budget, without a manual reload.

**Acceptance Scenarios**:

1. **Given** a rendered widget, **When** its underlying data changes, **Then** its data is re-fetched (re-running its sandboxed code under the same limits) and the update is pushed to viewers.
2. **Given** multiple viewers of the same incident dashboard, **When** a widget updates, **Then** all viewers receive the update in real time.
3. **Given** a refresh whose code now fails, **When** it runs, **Then** the widget shows a stale-with-error state (last good data + an error indicator) rather than disappearing or breaking the dashboard.

---

### User Story 5 - Per-incident, versioned dashboard artifact (Priority: P2)

The dashboard — its widgets, their generated code, and layout — is persisted as a **versioned artifact attached to the incident**. Every change (a widget added, code revised, layout reshaped) creates a new version linked into the incident timeline, so the dashboard is replayable and auditable ("what did the canvas look like at 14:41, and why").

**Why this priority**: The trail/replay is core to Landfall (§4.4). Versioning the canvas makes the generative dashboard auditable and reproducible, and ties it to the timeline. Depends on US3 and feature 001's timeline.

**Independent Test**: Build a dashboard (version 1); modify a widget (version 2); confirm both versions are retrievable, each linked to a timeline entry, and the artifact records which code/plugins produced each widget. Confirm a viewer can scrub to an earlier version's layout.

**Acceptance Scenarios**:

1. **Given** a newly built dashboard, **When** it is saved, **Then** it is stored as version 1, tenant-scoped and attached to the incident, with each widget's code + provenance.
2. **Given** a change to the dashboard, **When** applied, **Then** a new version is created and a corresponding entry is appended to the incident timeline.
3. **Given** a versioned dashboard, **When** an earlier version is requested, **Then** its layout + widget definitions are returned (replay); live data resolves at view time.
4. **Given** any version, **When** inspected, **Then** each widget links to the generated code and plugin calls that produced it (auditable, no unsourced widgets).

### Edge Cases

- **Malicious code escape attempt**: any attempt to break isolation (spawn processes, load native modules, access host globals, prototype-pollute the host, read env/creds) is denied/contained — verified by adversarial tests.
- **Resource exhaustion**: CPU/time, memory, and output-size limits are enforced; a widget that returns gigabytes is truncated/rejected, not streamed to the host.
- **Runaway self-debug**: total attempts and total time/compute per widget are bounded; the loop always terminates.
- **Plugin failure during widget execution**: a failed/partial plugin read (feature 002 graceful degradation) surfaces to the widget as a handled error, not a crash.
- **Data contract drift**: if produced data can't be coerced to the widget contract, it's rejected and repaired, never rendered raw.
- **Concurrent edits to one dashboard**: two responders reshaping at once produce consistent, ordered versions (no lost update / corruption).
- **Cross-tenant isolation**: sandboxed code for one tenant can never reach another tenant's data, plugins, or dashboards.
- **Non-determinism**: live data means widget *data* isn't reproducible, but the widget *code + layout* (the artifact) is versioned and replayable; the spec distinguishes the two.
- **Stale/erroring refresh**: a widget whose refresh fails shows last-good data + an error badge; it does not vanish or block others.

## Requirements *(mandatory)*

### Functional Requirements

#### Secure sandbox execution
- **FR-001**: The system MUST execute agent-generated code in an **isolated sandbox** that treats the code as untrusted.
- **FR-002**: The sandbox MUST enforce hard **CPU/time, memory, and output-size limits**, terminating code that exceeds them and reporting a structured limit error.
- **FR-003**: The sandbox MUST expose **only** a read-only data API backed by feature 002's **credential-proxied plugins**; generated code MUST NOT be able to open network connections, access the filesystem, spawn processes, load native/host modules, or read environment/credentials.
- **FR-004**: Generated code MUST NOT be able to obtain source/provider or platform credentials; all data access is proxied (feature 002 FR-008).
- **FR-005**: Every execution MUST be **tenant-scoped** and unable to access another tenant's data, plugins, or dashboards.
- **FR-006**: Every execution MUST be **audited** (actor, incident, widget, the code run, plugins/params invoked, outcome, resource usage) consistent with the base platform.

#### Self-debug loop
- **FR-007**: When generated code fails (throws, times out, or produces contract-invalid data), the system MUST feed the failure back to a **code-generation callback** and request a revised version, retrying up to a **bounded maximum number of attempts**.
- **FR-008**: The self-debug loop MUST **terminate cleanly** — on exhausting attempts it returns a structured "could not produce widget" result with the last error; it MUST NOT loop indefinitely or hang.
- **FR-009**: The total resources/time consumed across a widget's attempts MUST be bounded (a persistently-failing widget cannot exhaust the host).
- **FR-010**: Each attempt (code + error/outcome) MUST be recorded for provenance and debugging.

#### Hybrid canvas contract
- **FR-011**: The system MUST render dashboards only from a **typed widget library** (a fixed set of widget types: chart, table, log view, stat tile, timeline, etc.); generated code supplies each widget's **data**, never markup — there MUST be no path for generated code to inject freeform HTML/scripts into the rendered page.
- **FR-012**: The system MUST validate each widget's produced data against that widget type's **typed data contract** before rendering; data that fails validation MUST be rejected (and routed into the self-debug loop), never rendered as-is.
- **FR-013**: Each rendered widget MUST be traceable to the generated code and the plugin calls that produced its data (**provenance**; no unsourced widgets).

#### Real-time
- **FR-014**: The system MUST refresh a widget's data live — re-running its data code (under the same sandbox limits) on a cadence or data signal — and push updates to all viewers of the incident dashboard in real time (reusing feature 001 realtime).
- **FR-015**: A widget whose refresh fails MUST show a last-good-data + error state rather than disappearing or breaking the dashboard.

#### Versioned artifact
- **FR-016**: The dashboard (widgets + their generated code + layout) MUST be persisted as a **per-incident, tenant-scoped, versioned artifact**; every change creates a new version.
- **FR-017**: Each dashboard version change MUST append a corresponding entry to the **incident timeline** (feature 001) with provenance.
- **FR-018**: The system MUST allow retrieving any past version's layout + widget definitions (**replay**); live data resolves at view time (the artifact stores code/layout, not frozen data).

#### Engine boundary
- **FR-019**: The engine MUST be drivable via a **code-generation callback interface** (so the Diagnosis Agent supplies code later, and the engine can be exercised now with a stub/fixture generator); the engine owns execution, the self-debug loop, validation, rendering, refresh, and versioning — **not** the investigation reasoning.
- **FR-020**: The engine MUST perform no write/remediation actions against any external system (read-only investigation; consistent with §9 Phase 0 and constitution Principle V).

### Key Entities *(include if feature involves data)*

- **DashboardArtifact**: a per-incident, tenant-scoped, versioned dashboard — `{ incident, version, layout (grid), widgets[], createdBy, createdAt }`. Attached to the incident; each version linked to a timeline entry.
- **Widget**: one grid cell — `{ id, type (from the library), title, layoutPosition, dataCode (the generated code), dataContractRef, provenance }`.
- **WidgetType (library)**: a typed component in the widget library — `{ type, dataContract (schema the data must satisfy), rendering shell }`. Fixed set; the agent selects from these.
- **ExecutionRequest / ExecutionResult**: a sandbox run — request `{ tenant, incident, widgetId, code, limits }`; result `{ data | error, resourceUsage, pluginCalls[], attempt }`.
- **SelfDebugSession**: the bounded retry loop for one widget — `{ attempts[] (code + outcome), maxAttempts, finalOutcome }`.
- **CodeGenerator (callback/port)**: the injected interface the engine calls to (re)generate widget code given the widget intent + prior error; implemented by the agent later, stubbed now.
- **Reuses (feature 001/002)**: Incident + TimelineEvent (dashboard-version events), realtime channel, tenancy/auth, audit; the credential-proxied data **plugins** (feature 002) as the sandbox's only data API.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of adversarial sandbox tests are contained — no test achieves filesystem access, an outbound network connection, credential/environment access, process spawn, host-global/prototype escape, or host resource exhaustion.
- **SC-002**: Code exceeding the CPU/time or memory limit is terminated at the limit (verified), and the host process remains healthy and responsive.
- **SC-003**: Generated code reaches provider data **only** through the read-only plugin proxy, and never holds provider/platform credentials (verified by test/inspection).
- **SC-004**: The self-debug loop repairs a first-attempt failure that is fixable within the retry budget in ≥ the expected cases, and **always terminates** — a persistently-failing widget stops within the configured max attempts and returns a clear failure (0 infinite loops/hangs across the test suite).
- **SC-005**: 100% of rendered widgets come from the typed library with contract-validated data; no test can inject freeform HTML/script into the rendered page.
- **SC-006**: A widget's data update reaches all subscribed viewers within 2 seconds of the underlying data change.
- **SC-007**: A dashboard is versioned per change, each version is retrievable (replay), and each version links to a timeline entry and to the code/plugins that produced each widget — verified across a build → modify → retrieve-old cycle.
- **SC-008**: Cross-tenant isolation holds — sandboxed code for one tenant cannot reach another tenant's data/plugins/dashboards (zero leakage in isolation tests).
- **SC-009**: The engine runs with an injected stub code-generator (no real agent) end-to-end — build a dashboard for the canonical CloudFront-5xx incident from feature 002's simulated data — proving the engine is agent-agnostic.

## Assumptions

- **Engine, not agent**: this feature is the execution + self-debug + render + refresh + versioning engine. The Diagnosis Agent's reasoning/prompting is a later feature; here the code-generator is an injected callback (stub/fixture for tests). The self-debug loop calls this callback for revisions.
- **Sandbox technology (resolved, see Clarifications)**: generated code is compiled to **WebAssembly** and executed **server-side in an isolated sandbox worker** (microVM/Kata-grade), following the team's reference engine. The build-time validation + signing boundary and the runtime hash-verify boundary are the two nested sandboxes. The concrete microVM/runtime choice and its resource-limit mechanics are detailed in `/speckit-plan`'s research.
- **Hybrid canvas**: typed widget library shells + dynamic sandboxed data code (PRODUCT_PLAN §4.2 hybrid, per the feature-002 clarification). No freeform HTML from generated code.
- **Raw data in**: generated code consumes feature 002's **raw** plugin data (no normalization) and shapes it to the widget's data contract itself — resilient to provider changes (that's the point of raw).
- **Read-only**: no write/remediation; the sandbox's only capability is read-only, proxied data access.
- **Builds on 001 + 002**: incidents, timeline, realtime, tenancy, auth, audit (001) and the credential-proxied plugins + trigger + LocalStack sim (002) are reused; the canonical CloudFront-5xx scenario provides test data.
- **Refresh cadence**: widgets refresh on a bounded interval and/or a data signal; exact policy tuned in planning.
- **Verifiability**: the engine is exercised in tests with a **stub/fixture code-generator** (deterministic), so the engine's behavior (sandboxing, self-debug, validation, versioning) is testable without a real LLM.
