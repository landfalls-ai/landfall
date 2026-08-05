// @landfall/mcp-gateway — the pure, framework-free core of the HOSTED MANAGER
// CONNECTOR (feature 042, absorbing feature 030's remote MCP gateway).
//
// No NestJS, no database, no transport, and — critically — NO LANGUAGE MODEL.
// Every safety invariant of this feature is a pure function here and is
// exhaustively unit-testable offline:
//
//   • the advertised capability catalog and the single write gate  (tools.ts)
//   • the safe client-registration policy, incl. the corrected
//     RFC 8252 loopback redirect rule                 (registration-policy.ts)
//   • the three-way confidence classification, incl. the explicit
//     gate-off degradation branch                              (confidence.ts)
//   • the deterministic manager-brief projection                   (brief.ts)
//   • human-readable incident references + disambiguation    (incident-ref.ts)
//   • the dispatcher's gate order                                (mapping.ts)
//   • redaction, plus the no-raw-identifier assertion             (redact.ts)
//
// The core-api `McpGatewayModule` wires the adopted MCP SDK's authorization
// server + transport and an `IncidentReader` over the existing tenant-isolated
// read surfaces onto this core.

export * from './types';

export {
  READ_TOOLS,
  ACK_TOOL,
  ALIAS_TOOLS,
  LOCAL_BRIDGE_WRITE_TOOLS,
  CONNECTOR_INSTRUCTIONS,
  PRESENTATION_RULES,
  isKnownTool,
  isReadOnlyTool,
  toolByName,
  catalogFor,
} from './tools';

export { dispatchTool } from './mapping';

export {
  redact,
  serializeToolResult,
  assertNoRawIdentifiers,
  RedactionViolation,
} from './redact';

export {
  SAFE_DCR_POLICY,
  enforceSafeRegistration,
  isAllowedRedirectUri,
  isLoopbackHost,
  isReverseDnsScheme,
  sanitizeClientName,
  type McpScope,
  type ClientRegistrationRequest,
  type SafeClientRegistration,
  type EnforceResult,
} from './registration-policy';

export {
  classifyClaim,
  classifyClaims,
  confidenceNote,
  recordedFact,
  isEstablished,
  GATE_DISABLED_EXPLANATION,
  type ConfidenceInputs,
} from './confidence';

export {
  buildManagerBrief,
  buildAwaitingCorroboration,
  formatElapsed,
  formatDurationMs,
  pendingDecisionsNote,
  AWAITING_MAX,
  NOTHING_AWAITS,
  GATE_DISABLED_AWAITS,
  UNKNOWN_CAUSE,
  UNKNOWN_IMPACT,
  UNKNOWN_CONTAINMENT,
  UNKNOWN_OWNER,
  UNKNOWN_ONCALL,
  type BriefInput,
} from './brief';

export {
  parseIncidentReference,
  resolveIncidentReference,
  MAX_CANDIDATES,
  MAX_DISAMBIGUATION,
  NOT_FOUND_MESSAGE,
  NO_ONGOING_MESSAGE,
  CHOOSE_MESSAGE,
  AMBIGUOUS_MESSAGE,
} from './incident-ref';
