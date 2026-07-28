-- Feature 032 follow-up fix (PR #114 review, finding #2): SloEvaluatorService
-- was reusing one static signal read for the fast window, slow window, AND
-- the full rolling-windowDays budget calculation. Fixing that requires
-- issuing three separately time-scoped reads per tick, which requires
-- knowing which of an SLO Definition's `params` keys carry the time bounds --
-- providers disagree (CloudWatch StartTime/EndTime vs Datadog from/to, mixed
-- ISO/epoch units), and the platform deliberately never normalizes provider
-- shapes. So, mirroring total_count_path/bad_count_path's existing
-- caller-supplied design, the caller now optionally declares the two param
-- keys (and their encoding) directly on the definition.
ALTER TABLE "slo_definitions" ADD COLUMN "start_param_key" TEXT;
ALTER TABLE "slo_definitions" ADD COLUMN "end_param_key" TEXT;
ALTER TABLE "slo_definitions" ADD COLUMN "time_param_encoding" TEXT NOT NULL DEFAULT 'iso';
