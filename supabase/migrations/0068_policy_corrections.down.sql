-- Reverts 0068_policy_corrections.sql: the five ruleset lifecycle and freshness-review functions are again executable by
-- no application role, and policy_record_assessment is restored as 0067 defined it.

revoke execute on function public.policy_register_ruleset(text, integer, text, text, text, text, text, text),
  public.policy_approve_ruleset(text, integer, text, text, text),
  public.policy_activate_ruleset(text, integer, text, text, text, text),
  public.policy_retire_ruleset(text, integer, text, text),
  public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)
  from service_role;

-- 0067's policy_record_assessment.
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

  -- The key names the inputs, so a stored row for it must be the same product, channel and decision.
  select * into v_existing from public.product_policy_assessments where shop_key = v_shop and assessment_key = a ->> 'assessment_key';
  if v_existing.product_shopify_id <> p_product or v_existing.channel <> a ->> 'channel'
     or v_existing.decision <> a ->> 'decision' or v_existing.primary_reason is distinct from a ->> 'primary_reason' then
    raise exception 'policy_assessment_key_conflict';
  end if;
  return jsonb_build_object('id', v_existing.id, 'assessment_key', v_existing.assessment_key, 'assessed_at', v_existing.assessed_at, 'created', false);
end;
$$;

-- create or replace keeps a function's owner and grants; they are stated again for the replaced function.
revoke all on function public.policy_record_assessment(uuid, text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.policy_record_assessment(uuid, text, bigint, jsonb) to service_role;
