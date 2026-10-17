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
  BUSINESS_STATUS_TOOL,
  ALIAS_TOOLS,
  LOCAL_BRIDGE_WRITE_TOOLS,
  BRAIN_PROMPTS,
  CONNECTOR_INSTRUCTIONS,
  PRESENTATION_RULES,
  isKnownTool,
  isReadOnlyTool,
  toolByName,
  catalogFor,
} from './tools';

export { dispatchTool } from './mapping';
// specs/20261008-150000-edge-components (FR-10): the pure fold behind `get_room`.
export {
  buildRoomView,
  clipRoomText,
  ROOM_CLAIMS_MAX,
  ROOM_PEOPLE_MAX,
  ROOM_TIMELINE_MAX,
  ROOM_TEXT_MAX,
  type RoomInput,
  type RoomPersonInput,
} from './room';
// 20260921-160000 (MCP Apps): the UI resources this connector serves (three since
// specs/20261008-150000-edge-components FR-10).
export {
  UI_CANVAS_URI,
  UI_INCIDENTS_URI,
  UI_ROOM_URI,
  UI_META_KEYS,
  MCP_APP_MIME,
  UI_EXTENSION_KEY,
  UI_RESOURCES,
  uiResourceFor,
  uiMetaFor,
  type UiResourceDescriptor,
} from './ui-resource';

export {
  redact,
  serializeToolResult,
  serializeToolMeta,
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
  buildBusinessStatusView,
  BUSINESS_STATUS_NOTE,
  BUSINESS_STATUS_NOTE_NONE,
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
  lifecycleOf,
  MAX_CANDIDATES,
  MAX_DISAMBIGUATION,
  NOT_FOUND_MESSAGE,
  NO_ONGOING_MESSAGE,
  CHOOSE_MESSAGE,
  AMBIGUOUS_MESSAGE,
} from './incident-ref';

// Feature 081 — closed-investigation history + org-wide memory (pure core).
export {
  parseClosedListArgs,
  parseTopicArg,
  deriveClosures,
  buildClosedList,
  CLOSED_LIST_LIMIT,
  DEFAULT_CLOSED_WINDOW_DAYS,
  NO_CLOSED_MESSAGE,
  CLOSE_TIME_NOT_RECORDED,
  MORE_BEYOND_BOUND_NOTE,
  NOTHING_ON_RECORD_MESSAGE,
  INCIDENT_SCOPED_MEMORY_REFUSAL,
  INVALID_DAYS_MESSAGE,
  INVALID_RANGE_MESSAGE,
  INVALID_WINDOW_MIX_MESSAGE,
  INVALID_INCLUDE_ARCHIVED_MESSAGE,
  INVALID_TOPIC_MESSAGE,
  type ClosureEvent,
  type Closure,
  type ClosedCandidateRow,
  type ClosedListArgsResult,
} from './closed-list';

// specs/20261002-second-brain-vault: the second brain's four reads (pure core).
export {
  parseBrainIndexArgs,
  parseBrainSearchArgs,
  parseBrainChangesArgs,
  parseBrainPathArg,
  parseBrainReadArgs,
  BRAIN_FOLDERS,
  BRAIN_INDEX_PREVIEW,
  BRAIN_INDEX_DEFAULT_LIMIT,
  BRAIN_INDEX_MAX_LIMIT,
  BRAIN_LISTING_MAX_BYTES,
  BRAIN_ROW_TITLE_CHARS,
  BRAIN_READ_DEFAULT_CHARS,
  BRAIN_READ_MIN_CHARS,
  BRAIN_READ_MAX_CHARS,
  BRAIN_LINKS_MAX,
  BRAIN_SEARCH_DEFAULT_LIMIT,
  BRAIN_SEARCH_MAX_LIMIT,
  BRAIN_CHANGES_DEFAULT_LIMIT,
  BRAIN_CHANGES_MAX_LIMIT,
  BRAIN_PATH_MAX_CHARS,
  INVALID_BRAIN_QUERY_MESSAGE,
  INVALID_BRAIN_SEARCH_LIMIT_MESSAGE,
  INVALID_BRAIN_CHANGES_LIMIT_MESSAGE,
  INVALID_BRAIN_PATH_MESSAGE,
  INVALID_BRAIN_FOLDER_MESSAGE,
  INVALID_BRAIN_INDEX_LIMIT_MESSAGE,
  INVALID_BRAIN_OFFSET_MESSAGE,
  INVALID_BRAIN_MAX_CHARS_MESSAGE,
  BRAIN_PAGING_NEEDS_FOLDER_MESSAGE,
  type BrainFolder,
  type BrainIndexRequest,
  type BrainReadWindow,
} from './brain';
