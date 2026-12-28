-- Reverts 0074_final_read_step.sql: api_usage_log no longer accepts the final read. Revert the application first: it makes
-- the read for every brief. Rows of the step become rows without one, as those written before 0065 are, so that each can
-- still be changed when its account is deleted. Their feature, model, token counts and cost stay.

update public.api_usage_log set step = null where step = 'final_read';

alter table public.api_usage_log
  drop constraint if exists api_usage_log_step_known,
  add constraint api_usage_log_step_known
    check (step is null or step in ('copy', 'copy_retry', 'targeting', 'hooks_recovery'));

comment on column public.api_usage_log.step is 'The model step: copy, copy_retry, targeting or hooks_recovery.';
