-- Reverts 0065_generation_records.sql: the generation-record columns, their checks and indexes go (recorded
-- attempt details are lost; the token counts, model, feature and user of each row stay).

drop index if exists public.api_usage_log_workspace_idx;
drop index if exists public.api_usage_log_request_idx;

alter table public.api_usage_log
  drop constraint if exists api_usage_log_generation_record_complete,
  drop constraint if exists api_usage_log_measures_non_negative,
  drop constraint if exists api_usage_log_prompt_version_hash,
  drop constraint if exists api_usage_log_outcome_known,
  drop constraint if exists api_usage_log_tier_known,
  drop constraint if exists api_usage_log_attempt_bounded,
  drop constraint if exists api_usage_log_step_known;

alter table public.api_usage_log
  drop column if exists failed_rule_ids,
  drop column if exists outcome,
  drop column if exists stop_reason,
  drop column if exists latency_ms,
  drop column if exists cost_usd,
  drop column if exists price_version,
  drop column if exists prompt_version,
  drop column if exists routing_version,
  drop column if exists model_requested,
  drop column if exists tier,
  drop column if exists attempt,
  drop column if exists step,
  drop column if exists workspace_id,
  drop column if exists request_id;
