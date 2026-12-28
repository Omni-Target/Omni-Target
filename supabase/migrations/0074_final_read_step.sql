-- 0074: the final read is a model step (Phase 6; decision D21). A stronger model reads every finished ad once before it is
-- saved, and that attempt is recorded in api_usage_log like any other. The table names the steps it accepts (0065), so the
-- new one is added to its list. No row, column or function changes.
--
-- Apply this before the application that makes the read is deployed: without it the attempt's record is refused. The
-- application before it does not use the step.

alter table public.api_usage_log
  drop constraint if exists api_usage_log_step_known,
  add constraint api_usage_log_step_known
    check (step is null or step in ('copy', 'copy_retry', 'targeting', 'hooks_recovery', 'final_read'));

comment on column public.api_usage_log.step is 'The model step: copy, copy_retry, targeting, hooks_recovery or final_read.';
