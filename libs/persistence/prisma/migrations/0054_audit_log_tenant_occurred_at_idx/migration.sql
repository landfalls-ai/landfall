-- Feature 20260904-091743 (organization settings for admins): the Audit log
-- tab pages newest-first per tenant; without this index every page sorts the
-- whole tenant slice.
CREATE INDEX IF NOT EXISTS "audit_log_entries_tenant_id_occurred_at_idx"
  ON "audit_log_entries" ("tenant_id", "occurred_at" DESC);
