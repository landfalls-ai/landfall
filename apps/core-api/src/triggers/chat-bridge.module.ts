// chat-bridge.module.ts — the ONE provider of {@link ChatBridgeBindingService}
// (Landfall Edge US8, T195/T200).
//
// ⚠️ IT IS ITS OWN MODULE FOR A SINGLE-INSTANCE REASON, NOT A TIDINESS ONE. Two
// modules need the binding index and they sit on opposite sides of the bridge:
// `OncallModule` (outbound — `ChannelMirrorService` reads the binding and its
// standing approval to decide draft-only versus auto-send) and
// `SlackBridgeModule` (inbound — the interactivity controller resolves an
// incident from a channel id). Providing it twice would be two answers to
// "which incident is this channel bridged to, and was posting to it approved",
// and the half of that pair that matters is the APPROVAL: a second instance is
// a second place a stale grant can survive a re-point.
//
// It deliberately imports nothing. The service reads only the GLOBAL
// PrismaService, so this module closes no cycle and drags no graph behind it —
// which is exactly what lets both sides import it freely.

import { Module } from '@nestjs/common';
import { ChatBridgeBindingService } from './chat-bridge-binding.service';

@Module({
  providers: [ChatBridgeBindingService],
  exports: [ChatBridgeBindingService],
})
export class ChatBridgeModule {}
