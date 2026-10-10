variable "environment" {
  description = "Environment name (dev | prod). Names the alarms and the SNS topic."
  type        = string
}

variable "alert_email" {
  description = <<-EOT
    Where AI spend alarms go. This is a DEDICATED email-only topic, not the shared budget topic,
    on purpose: the shared topic can have an HTTPS subscriber that delivers alarms into Landfall's
    own incident intake (feature 040), and a runaway-spend alarm must not depend on the product it
    is protecting being alive. AWS sends a confirmation email on first apply; it must be clicked.
  EOT
  type        = string
}

variable "bedrock_chat_model_id" {
  description = <<-EOT
    The model or inference-profile id the app invokes for chat, diagnosis and learning (BEDROCK_MODEL_ID).
    Used as the CloudWatch ModelId dimension. The calling root passes module.app_instance's own
    `bedrock_model_id` output (review S8), so the alarms always watch the model that is really invoked and
    cannot drift when the model is switched. The default only keeps a standalone plan valid. Unverified
    against live metrics: see specs/20261010-cost-guardrails/verification.md.
  EOT
  type        = string
  default     = "us.anthropic.claude-haiku-4-5-20251001-v1:0"
}

variable "bedrock_embedding_model_id" {
  description = "The embedding model id (BEDROCK_EMBEDDING_MODEL_ID), passed from module.app_instance's `bedrock_embedding_model_id` output. Used as the CloudWatch ModelId dimension."
  type        = string
  default     = "amazon.titan-embed-text-v2:0"
}

variable "app_log_groups" {
  description = <<-EOT
    CloudWatch log groups of the processes that run the AI guard (core-api, background-worker and
    trigger-ingest, for example "/landfall/dev/core-api"). A metric filter on each counts the log lines the
    guard writes when it FAILS OPEN (every limit silently stops working) or finds its ledger unusable at
    boot (review S1), and an alarm emails when there is any. Empty (the default) creates neither.
  EOT
  type        = list(string)
  default     = []
}

# ---------------------------------------------------------------------------------------------
# Alarm thresholds. Starting values: tune them once the usage ledger has real data.
# ---------------------------------------------------------------------------------------------

variable "throttle_alarm_threshold" {
  description = "Alarm when Bedrock reports at least this many InvocationThrottles for the chat model in 5 minutes. Haiku 4.5 allowed about 10 requests a minute across all tenants on 2026-10-04, so sustained throttling means tenants are starving each other."
  type        = number
  default     = 5
}

variable "invocations_per_hour_alarm_threshold" {
  description = "Alarm when the chat model is invoked more than this many times in an hour. At a quota of about 10 a minute the physical ceiling is about 600, so 400 means the quota is close to saturated for a whole hour."
  type        = number
  default     = 400
}

variable "tokens_per_hour_alarm_threshold" {
  description = "Alarm when the chat model processes more than this many input plus output tokens in an hour. A cost tripwire, not a cap: it is meant to fire when something unusual is running, long before the monthly budget does."
  type        = number
  default     = 2000000
}

variable "embedding_invocations_per_hour_alarm_threshold" {
  description = "Alarm when the embedding model is invoked more than this many times in an hour."
  type        = number
  default     = 3000
}

# ---------------------------------------------------------------------------------------------
# Application limits. Each becomes one SSM parameter and therefore one container environment
# variable (render-env.sh.tftpl turns every /landfall/<env>/* parameter into a .env line, and every
# service reads .env through env_file). The app's own defaults are the same numbers, so an absent
# parameter and a parameter holding its default behave identically.
#
# These are STARTING VALUES. They were chosen to stop abuse, not to fit measured use: there is no
# per-organization usage data yet (the ledger this feature adds is what will produce it). Adjust
# them after a week of real data. See docs/runbooks/ai-guardrails.md.
# ---------------------------------------------------------------------------------------------

variable "ai_enabled" {
  description = "BOOT DEFAULT of the global kill switch for every model call. false keeps incident intake working and stops all Bedrock calls with a clear message. This is NOT the emergency stop: a row `ai_enabled` in the platform_settings table overrides it at runtime within about 10 seconds with no restart (docs/runbooks/ai-guardrails.md, \"Emergency: stop all AI now\"). Changing this value needs the staged rollout."
  type        = bool
  default     = true
}

variable "ai_require_verified_email_since" {
  description = <<-EOT
    ISO-8601 instant. Accounts created at or after it must have a verified email before any model
    call is made on their behalf; accounts created earlier are grandfathered. Empty (the default)
    turns the rule off. Set it only after the verification email flow has been deployed, to the
    deploy time, so nobody who signed up before the flow existed is locked out.
  EOT
  type        = string
  default     = ""
}

variable "limits" {
  description = <<-EOT
    Overrides for the per-organization and per-incident caps, as a partial map. Any key left out
    keeps its starting value (the defaults are in main.tf's `default_limits`, and they equal the
    app's own defaults). An unknown key is an error, so a misspelling cannot silently do nothing.
  EOT
  type        = map(number)
  default     = {}

  validation {
    condition = alltrue([
      for k in keys(var.limits) : contains([
        "global_calls_per_day", "diagnosis_runs_per_incident", "diagnosis_runs_per_org_per_day", "diagnosis_cooldown_seconds",
        "incidents_per_org_per_day", "chat_replies_per_org_per_day", "learning_passes_per_org_per_day",
        "architecture_ingests_per_org_day", "embedding_calls_per_org_per_day", "agent_max_model_calls",
        "agent_max_tool_calls", "agent_max_input_tokens", "bedrock_rpm_budget", "bedrock_org_rpm_max",
        "bedrock_rpm_max_wait_ms", "artifacts_max_per_org", "artifacts_max_bytes_per_org",
        "widget_builds_per_org_per_day", "invites_max_per_org_per_day", "orgs_max_per_user",
        "signup_max_per_ip_per_day", "signup_max_per_email_per_hour",
      ], k)
    ])
    error_message = "limits contains a key this module does not know. See default_limits in modules/ai_guardrails/main.tf for the accepted keys."
  }

  # A cap of 0 is ambiguous (off, or block everything) and the app rejects it too: it falls back to the
  # default and says so at startup. To stop AI use, set ai_enabled = false or the per-organization flag.
  # Only the two durations may be 0: no cooldown, and no waiting for a free Bedrock slot.
  validation {
    condition = alltrue([
      for k, v in var.limits : v >= (contains(["diagnosis_cooldown_seconds", "bedrock_rpm_max_wait_ms"], k) ? 0 : 1) && v == floor(v)
    ])
    error_message = "Every limit must be a whole number of at least 1. Only diagnosis_cooldown_seconds and bedrock_rpm_max_wait_ms may be 0."
  }
}

variable "signup_blocked_email_domains" {
  description = "Extra email domains refused at registration, comma separated, on top of the disposable-address list built into the app."
  type        = string
  default     = ""
}

variable "turnstile_secret_key" {
  description = "Cloudflare Turnstile secret key. Empty (the default) leaves the check off: registration then behaves as it does today. Set it only together with the site key in the web build (VITE_TURNSTILE_SITE_KEY), or registration will start failing."
  type        = string
  default     = ""
  sensitive   = true
}

variable "ai_price_table_json" {
  description = "Optional JSON override of the price table the usage report uses to estimate cost: {\"<modelId>\": {\"inputPerMTok\": 1, \"outputPerMTok\": 5}}. Empty uses the table built into the app. Prices are an estimate to verify against the Bedrock price page."
  type        = string
  default     = ""
}
