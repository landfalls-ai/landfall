// diagnosis.ts — the request body of `POST /o/:slug/incidents/:id/diagnose`
// (specs/20260921-101054-war-room-chat-context, FR-027, research.md R14,
// contracts/http.md). The route has always accepted an empty body; the one
// optional field is a person's suspicion line, which the run records as
// `focus`/`focusedBy` on `agent.run.started` (`AgentRunStartedAdditionsSchema`)
// and renders into the opening prompt as UNTRUSTED data, never an instruction.
import { z } from 'zod';

/** The longest focus line a run accepts — the same bound `steer.recorded` uses. */
export const DIAGNOSE_FOCUS_MAX = 500;

export const DiagnoseBodySchema = z.object({
  /** What the person suspects; whitespace-only is treated as absent by the run. */
  focus: z.string().trim().max(DIAGNOSE_FOCUS_MAX).optional(),
});
export type DiagnoseBody = z.infer<typeof DiagnoseBodySchema>;
