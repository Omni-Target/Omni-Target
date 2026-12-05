-- 0065: generation records (Phase 6, task 3; D5, D6, AI-04).
--
-- api_usage_log gains one row for every model attempt, failures and timeouts included, written by
-- src/platform/ai/gateway.ts. A row holds identifiers, versions, token counts, cost, latency, the stop reason and the
-- outcome code. No copy, prompt or product text is stored.
--
-- Additive: every new column is nullable, and existing rows (written before this task, with no step) are untouched
-- and still valid. The checks apply to rows that name a step, which only the gateway writes.
--
-- Account deletion is unchanged: delete_user_data (0016) still clears user_id. workspace_id and request_id stay, as
-- they do on anonymised payments and on workspace_events; they are internal identifiers and the row holds no text.

alter table public.api_usage_log
  add column if not exists request_id uuid,
  add column if not exists workspace_id uuid references public.workspaces (id),
  add column if not exists step text,
  add column if not exists attempt smallint,
  add column if not exists tier text,
  add column if not exists model_requested text,
  add column if not exists routing_version text,
  add column if not exists prompt_version text,
  add column if not exists price_version text,
  add column if not exists cost_usd numeric(12, 6),
  add column if not exists latency_ms integer,
  add column if not exists stop_reason text,
  add column if not exists outcome text,
  add column if not exists failed_rule_ids text[];

-- Dropped first so a manual re-apply reconciles cleanly.
alter table public.api_usage_log
  drop constraint if exists api_usage_log_step_known,
  drop constraint if exists api_usage_log_attempt_bounded,
  drop constraint if exists api_usage_log_tier_known,
  drop constraint if exists api_usage_log_outcome_known,
  drop constraint if exists api_usage_log_prompt_version_hash,
  drop constraint if exists api_usage_log_measures_non_negative,
  drop constraint if exists api_usage_log_generation_record_complete;

alter table public.api_usage_log
  -- The steps business logic may request (src/platform/ai/models.ts).
  add constraint api_usage_log_step_known
    check (step is null or step in ('copy', 'copy_retry', 'targeting', 'hooks_recovery')),
  -- The first attempt and at most one bounded retry (MAX_TRANSIENT_RETRIES = 1): no unaccounted attempt.
  add constraint api_usage_log_attempt_bounded
    check (attempt is null or attempt between 1 and 2),
  -- D5's tiers. Sonnet is the only one in use until Task 11.
  add constraint api_usage_log_tier_known
    check (tier is null or tier in ('haiku', 'sonnet', 'opus')),
  -- The failure codes (src/platform/ai/failures.ts), or ok.
  add constraint api_usage_log_outcome_known
    check (outcome is null or outcome in (
      'ok', 'model_timeout', 'model_unavailable', 'model_refused', 'output_truncated', 'output_invalid',
      'claims_unsupported', 'style_rules_failed', 'targeting_unusable', 'hooks_unusable')),
  -- A hash of the fixed instructions, never the text.
  add constraint api_usage_log_prompt_version_hash
    check (prompt_version is null or prompt_version ~ '^sha256:[0-9a-f]{16}$'),
  add constraint api_usage_log_measures_non_negative
    check ((cost_usd is null or cost_usd >= 0) and (latency_ms is null or latency_ms >= 0)),
  -- A generation record names everything that identifies its attempt.
  add constraint api_usage_log_generation_record_complete
    check (step is null or (
      request_id is not null and attempt is not null and tier is not null and model_requested is not null
      and routing_version is not null and prompt_version is not null and price_version is not null
      and latency_ms is not null and outcome is not null and feature = step));

create index if not exists api_usage_log_request_idx on public.api_usage_log (request_id) where request_id is not null;
create index if not exists api_usage_log_workspace_idx on public.api_usage_log (workspace_id, created_at) where workspace_id is not null;

comment on column public.api_usage_log.request_id is 'The generation request this attempt belongs to (Phase 6, task 3).';
comment on column public.api_usage_log.step is 'The model step: copy, copy_retry, targeting or hooks_recovery.';
comment on column public.api_usage_log.attempt is 'The attempt number within the step: 1, or 2 for the one bounded retry.';
comment on column public.api_usage_log.model_requested is 'The model the configuration requested; model holds the model that served it (null when none answered).';
comment on column public.api_usage_log.prompt_version is 'A hash of the system prompt and tool definitions; no prompt text is stored.';
comment on column public.api_usage_log.cost_usd is 'Cost in US dollars at price_version, rounded up to the micro-dollar.';
comment on column public.api_usage_log.outcome is 'ok, or the failure code the attempt ended in.';
comment on column public.api_usage_log.failed_rule_ids is 'Validation rule IDs that failed, when the outcome is a validation failure.';
