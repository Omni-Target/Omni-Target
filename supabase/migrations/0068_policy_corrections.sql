-- 0068: corrections to 0067 after its independent review (Phase 6.5, task 6.5-3). 0067 is already applied to the
-- staging database, so it is corrected forward here and is not edited. Nothing else in 0067 changes.
--
-- 1. Operator function permissions. 0067 left the ruleset lifecycle and freshness-review functions executable by no
--    application role. The approved specification (Revision 3.2, Permissions) revokes function EXECUTE from public,
--    anon and authenticated and grants it only to the service role. These five are now executable by service_role,
--    and still by no other role. They remain an operator command's (task 6.5-6), never an app route's, and nothing in
--    the application calls them. The internal helpers (policy_owner_shop, policy_check_package,
--    policy_ruleset_for_operation) and erase_policy_shop_records stay unexecutable by every application role.
--
-- 2. Assessment idempotency. 0067 answered a repeated assessment_key with the stored assessment when only the product,
--    channel, decision and primary reason agreed, so a changed result under a reused key could be returned as the
--    earlier one. A repeated key is now a genuine retry only when every recorded input and result agrees:
--    - the product, channel and channel mode;
--    - every material input hash of the service contract (evidence package, policy evidence extension, ruleset,
--      channel registry, taxonomy, answer snapshot, authorisation snapshot), the engine version and the time state
--      (ruleset_freshness and time_state);
--    - the coverage, areas, requirements, constraints, decision, primary reason, reasons, inputs and output.
--    The assessment time is the one exception. The first insert's assessed_at is kept (service contract), and the
--    assessed_at member of inputs and output, which the engine's request and result both carry, is not compared,
--    because a concurrent first request computes with its own clock. Anything else that differs raises
--    policy_assessment_key_conflict. How the key is composed stays task 6.5-4's.

-- ── 1. The ruleset lifecycle and freshness review: service_role only ─────────

revoke all on function public.policy_register_ruleset(text, integer, text, text, text, text, text, text),
  public.policy_approve_ruleset(text, integer, text, text, text),
  public.policy_activate_ruleset(text, integer, text, text, text, text),
  public.policy_retire_ruleset(text, integer, text, text),
  public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.policy_register_ruleset(text, integer, text, text, text, text, text, text),
  public.policy_approve_ruleset(text, integer, text, text, text),
  public.policy_activate_ruleset(text, integer, text, text, text, text),
  public.policy_retire_ruleset(text, integer, text, text),
  public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)
  to service_role;

-- ── 2. A repeated assessment key is a retry only when inputs and result agree ─

-- Records an assessment once per shop and assessment_key. A genuine repeat (a retry, or a concurrent request) returns
-- the first row, so one key gives one row, one ID and one assessed_at; a repeat that records anything different is
-- refused. p_assessment carries the row's fields.
create or replace function public.policy_record_assessment(p_workspace uuid, p_actor text, p_product bigint, p_assessment jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  a jsonb := p_assessment;
  v_mode text := p_assessment ->> 'channel_mode';
  v_ext public.policy_evidence_extensions%rowtype;
  v_ruleset public.policy_rulesets%rowtype;
  v_id uuid;
  v_assessed_at timestamptz;
  v_existing public.product_policy_assessments%rowtype;
begin
  if p_product is null or not exists (select 1 from public.products where shop_key = v_shop and shopify_id = p_product) then
    raise exception 'policy_product_not_found';
  end if;
  if jsonb_typeof(a) is distinct from 'object' then raise exception 'policy_assessment_invalid'; end if;
  if (a ->> 'assessed_at')::timestamptz > now() + interval '5 minutes' then raise exception 'policy_assessed_at_in_future'; end if;
  if a ->> 'evidence_package_sha256' is not null then
    perform public.policy_check_package(p_workspace, v_shop, p_product, a ->> 'evidence_package_sha256');
  end if;
  if v_mode = 'required' then
    select * into v_ext from public.policy_evidence_extensions
     where sha256 = a ->> 'extension_sha256' and shop_key = v_shop and product_shopify_id = p_product;
    if not found then raise exception 'policy_extension_not_found'; end if;
    if v_ext.evidence_package_sha256 is distinct from a ->> 'evidence_package_sha256'
       or v_ext.ruleset_sha256 is distinct from a ->> 'ruleset_sha256' then
      raise exception 'policy_extension_mismatch';
    end if;
    select * into v_ruleset from public.policy_rulesets where content_sha256 = a ->> 'ruleset_sha256';
    if not found or v_ruleset.status <> 'active' or v_ruleset.channel <> a ->> 'channel' then
      raise exception 'policy_ruleset_not_active';
    end if;
    if v_ruleset.taxonomy_sha256 is distinct from a ->> 'taxonomy_sha256' then raise exception 'policy_taxonomy_mismatch'; end if;
  end if;

  insert into public.product_policy_assessments (shop_key, product_shopify_id, channel, channel_mode, assessment_key,
      evidence_package_sha256, extension_sha256, ruleset_sha256, registry_sha256, taxonomy_sha256, answers_sha256,
      authorisations_sha256, engine_version, ruleset_freshness, time_state, coverage, areas, requirements, constraints,
      decision, primary_reason, reasons, inputs, output, assessed_at)
  values (v_shop, p_product, a ->> 'channel', v_mode, a ->> 'assessment_key',
      a ->> 'evidence_package_sha256', a ->> 'extension_sha256', a ->> 'ruleset_sha256', a ->> 'registry_sha256',
      a ->> 'taxonomy_sha256', a ->> 'answers_sha256', a ->> 'authorisations_sha256', (a ->> 'engine_version')::integer,
      a ->> 'ruleset_freshness', a -> 'time_state', a ->> 'coverage', a -> 'areas', a -> 'requirements', a -> 'constraints',
      a ->> 'decision', a ->> 'primary_reason', a -> 'reasons', a -> 'inputs', a -> 'output', (a ->> 'assessed_at')::timestamptz)
  on conflict (shop_key, assessment_key) do nothing
  returning id, assessed_at into v_id, v_assessed_at;
  if v_id is not null then
    return jsonb_build_object('id', v_id, 'assessment_key', a ->> 'assessment_key', 'assessed_at', v_assessed_at, 'created', true);
  end if;

  -- A stored row for this key is a genuine retry only if it records the same inputs and the same result. The assessment
  -- time is the one exception: the first insert's assessed_at stays, and the assessed_at member of inputs and output
  -- (the engine's request and result both carry it) is not compared, because a concurrent first request computed with
  -- its own clock. Anything else that differs is a changed result under a reused key.
  select * into v_existing from public.product_policy_assessments where shop_key = v_shop and assessment_key = a ->> 'assessment_key';
  if not found
     or v_existing.product_shopify_id is distinct from p_product
     or v_existing.channel is distinct from a ->> 'channel'
     or v_existing.channel_mode is distinct from v_mode
     or v_existing.evidence_package_sha256 is distinct from a ->> 'evidence_package_sha256'
     or v_existing.extension_sha256 is distinct from a ->> 'extension_sha256'
     or v_existing.ruleset_sha256 is distinct from a ->> 'ruleset_sha256'
     or v_existing.registry_sha256 is distinct from a ->> 'registry_sha256'
     or v_existing.taxonomy_sha256 is distinct from a ->> 'taxonomy_sha256'
     or v_existing.answers_sha256 is distinct from a ->> 'answers_sha256'
     or v_existing.authorisations_sha256 is distinct from a ->> 'authorisations_sha256'
     or v_existing.engine_version is distinct from (a ->> 'engine_version')::integer
     or v_existing.ruleset_freshness is distinct from a ->> 'ruleset_freshness'
     or v_existing.time_state is distinct from a -> 'time_state'
     or v_existing.coverage is distinct from a ->> 'coverage'
     or v_existing.areas is distinct from a -> 'areas'
     or v_existing.requirements is distinct from a -> 'requirements'
     or v_existing.constraints is distinct from a -> 'constraints'
     or v_existing.decision is distinct from a ->> 'decision'
     or v_existing.primary_reason is distinct from a ->> 'primary_reason'
     or v_existing.reasons is distinct from a -> 'reasons'
     or (v_existing.inputs - 'assessed_at') is distinct from ((a -> 'inputs') - 'assessed_at')
     or (v_existing.output - 'assessed_at') is distinct from ((a -> 'output') - 'assessed_at') then
    raise exception 'policy_assessment_key_conflict';
  end if;
  return jsonb_build_object('id', v_existing.id, 'assessment_key', v_existing.assessment_key, 'assessed_at', v_existing.assessed_at, 'created', false);
end;
$$;

-- create or replace keeps a function's owner and grants; they are stated again for the replaced function.
revoke all on function public.policy_record_assessment(uuid, text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.policy_record_assessment(uuid, text, bigint, jsonb) to service_role;
