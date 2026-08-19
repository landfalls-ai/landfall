-- Feature 20260819 (Org-Editable Agent Definitions, "Beacon"): one nullable
-- text column on organizations for an org's custom Diagnosis Agent
-- investigation guidance, layered alongside -- never instead of -- the
-- fixed default instructions and security rules. NULL means never
-- customized. Same additive, no-backfill-needed precedent as
-- on_call_handoff_warning_minutes (migration 0033).

ALTER TABLE "organizations"
  ADD COLUMN "agent_instructions" TEXT;
