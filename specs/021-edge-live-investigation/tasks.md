# Tasks — 021 Edge Live Investigation

- [x] T001 EdgeShareService: mint join ticket (15m, jti) + instruction block from a fixed
      template; redeem → verify + event-sourced single-use (`edge.ticket.redeemed`) +
      mint scoped edge session token (8h, `aud=landfall-edge`).
- [x] T002 `POST edge/share-link` (guarded) on EdgeController; new unguarded
      EdgeJoinController `POST edge/redeem` (ticket is the credential).
- [x] T003 SessionAuthGuard: accept edge-scoped tokens only when route params match the
      token's `edge:{slug,incidentId}` (default-deny elsewhere; plain sessions unchanged).
- [x] T004 RealtimeGateway: accept edge tokens on the handshake; scope subscribe/resync
      to the bound incident.
- [x] T005 `GET :id/events?sinceSeq=` cursor delta on IncidentsController.
- [x] T006 Bridge `link.mjs`: parseShareLink + redeemShareLink; client `getUpdates(sinceSeq)`.
- [x] T007 Bridge session refactor: `buildBridgeTools(session)` with mutable client +
      cursor; new MCP tools `join_war_room`, `get_updates`; tools require a joined session.
- [x] T008 `warroom` CLI: `serve [--link <url>]` / `WARROOM_LINK` / `warroom join <url>`;
      env config still works; `WARROOM_BASE_URL` overrides link origin.
- [x] T009 Bridge live watch (`live.mjs`, socket.io-client): stderr nudges on new shared
      context while serving (best-effort).
- [x] T010 Web: `useLiveRoom` socket hook patches events cache + invalidates presence;
      mounted in WarRoomPage.
- [x] T011 Web: Share-with-agent button (header) + AgentShareDialog (copyable instruction
      block); `createAgentShareLink` API fn.
- [x] T012 Bridge unit tests updated/extended (node --test): link parsing, join_war_room,
      get_updates cursor, session gating.
- [x] T013 GATE `edge-live-investigation.integration-spec.ts` (two replicas + Redis): two
      real `warroom serve` processes joined by magic links; cross-instance finding sync via
      get_updates; socket.io main-window client receives both live; ticket reuse → 410;
      edge token cross-incident → 401.
