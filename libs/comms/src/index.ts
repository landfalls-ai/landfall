// @landfall/comms — stakeholder comms (feature 009). Draft status updates +
// milestone messages, and gate every outbound message (draft → human approval →
// send-at-most-once) through a CommsAdapter port whose only registered
// implementation is dry-run/simulation. Pure TS: formatters + the send-gate are
// exhaustively unit-testable; nothing leaves the system without a human approval.
export * from './types';
export * from './format';
export * from './messages';
export * from './adapter';
export * from './simulation-adapter';
export * from './mock-http-adapter';
export * from './slack-comms-adapter';
// 20260905-104436-buzz-acp-integration: Buzz — posts go through THIS gate, never a parallel sender.
export * from './buzz-comms-adapter';
// pluggable-core US4 (research.md R18): the chat send-port shape every chat
// comms adapter takes, and the Teams + Telegram adapters over it — the same gate.
export * from './chat-send-port';
export * from './teams-comms-adapter';
export * from './telegram-comms-adapter';
// 195-paging-sync: PagerDuty/Opsgenie write-back — same gate, channel-encoded verb (M1).
export * from './paging-target';
export * from './pagerduty-comms-adapter';
export * from './opsgenie-comms-adapter';
// epic #197 (notification channel breadth): Email — no per-tenant credential,
// bound once, process-wide, to MailTransport (see email-comms-adapter.ts).
export * from './email-comms-adapter';
// specs/20261017-120818-jira-follow-ups: Jira issue creation, the same gate, a
// channel-encoded verb, project and follow-up; human approval only.
export * from './jira-target';
export * from './jira-comms-adapter';
