-- Reverts 0069_policy_operator_role.sql: the five ruleset lifecycle functions are again executable by service_role, as
-- 0068 left them, and the policy_operator role is dropped.
--
-- WARNING: this REOPENS B-1. While it is in force, any process or person holding the service-role key (the application
-- runtime on Vercel and Trigger.dev, or anyone who obtains that key) can register, approve, activate and retire
-- rulesets and record freshness reviews through the REST API, outside the operator command and its authority checks.
-- The operator command fails closed meanwhile: it requires 0069 and switches to policy_operator, which no longer exists.
--
-- Never run this against staging or production without the owner's written authorisation, a reason and a time limit,
-- the read-only checks before and after, and the re-apply (or a forward fix) authorised with it. A forward fix that
-- keeps service_role revoked is preferred. See supabase/migrations/README.md, "0069 and the policy operator role".

revoke all on function
  public.policy_register_ruleset(text, integer, text, text, text, text, text, text),
  public.policy_approve_ruleset(text, integer, text, text, text),
  public.policy_activate_ruleset(text, integer, text, text, text, text),
  public.policy_retire_ruleset(text, integer, text, text),
  public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)
  from policy_operator;

grant execute on function
  public.policy_register_ruleset(text, integer, text, text, text, text, text, text),
  public.policy_approve_ruleset(text, integer, text, text, text),
  public.policy_activate_ruleset(text, integer, text, text, text, text),
  public.policy_retire_ruleset(text, integer, text, text),
  public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)
  to service_role;

revoke usage on schema public from policy_operator;
revoke policy_operator from postgres;
drop role policy_operator;
