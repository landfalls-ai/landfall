// docTrailingSlot — how a document tab (Postmortem, Comms, Status) finds the
// war room it is rendering inside.
//
// 2026-09-27: `App` keeps ONE `WarRoomPage` mounted for every tab of an
// incident and hands it the document page as `docPage`, instead of each
// document page building its own `WarRoomPage` around itself. That wrapping is
// what made every tab switch tear the room down and rebuild it: presence left
// and rejoined, the voice room reconnected, the socket resubscribed and about
// sixteen queries refetched, each behind a CORS preflight.
//
// `undefined` (the default) means "not inside a war room": `DocShell`'s web
// `docFrame` then builds the room around the document itself, as before. Inside
// one, the value is the tab strip's trailing element (null until it mounts),
// which the document portals its note and actions into.
import React from 'react';

export const DocTrailingSlot = React.createContext<HTMLElement | null | undefined>(undefined);
