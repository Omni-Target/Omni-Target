-- Reverts 0072_brief_policy_gate.sql: the commit as 0071 left it, then the hooks and confirmation functions and the record
-- are dropped. Revert the application first: it calls both functions. Refused once a version records an assessment,
-- because dropping the columns would lose it.

do $$
begin
  if exists (select 1 from public.campaign_brief_versions where policy_assessment_key is not null) then
    raise exception '0072 cannot be reverted: briefs already record their policy assessment';
  end if;
end;
$$;

drop function public.acknowledge_brief_rules(uuid, text, uuid, uuid);
drop function public.save_recovered_hooks(uuid, text, uuid, uuid, jsonb, jsonb, jsonb);
drop function public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb);

-- from 0071
create function public.commit_brief_generation(
  p_workspace uuid, p_user_id text, p_request_id uuid, p_request_hash text, p_campaign_id uuid,
  p_campaign jsonb, p_copy jsonb, p_context jsonb, p_response jsonb, p_evidence jsonb default null, p_policy jsonb default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '2s' as $$
declare
  v_ws jsonb := public.workspace_for_actor(p_workspace, p_user_id);
  c public.campaigns%rowtype;
  prior public.brief_generation_receipts%rowtype;
  v_balance integer;
  v_unlimited boolean;
  v_campaign_id uuid;
  v_version_id uuid;
  v_attempt integer;
  v_result jsonb;
  v_sha text;
  v_canonical text;
  v_package jsonb;
  v_shop_key integer;
  v_original_product bigint;
  v_original_has_package boolean;
  v_ruleset_sha text;
  v_changed text;
begin
  -- Serialise this workspace's generations on its credit account.
  select balance into v_balance from public.credit_accounts where workspace_id = p_workspace for update;

  select * into prior from public.brief_generation_receipts where clerk_user_id = p_user_id and request_id = p_request_id;
  if found then
    if prior.request_hash <> p_request_hash then raise exception 'idempotency_conflict'; end if;
    return prior.response;
  end if;

  if v_ws ->> 'status' <> 'active' then raise exception 'workspace_inactive'; end if;
  v_unlimited := public.workspace_unlimited_until(p_workspace) is not null;

  -- What this brief rests on cannot change from here to the end of the transaction (0071). The workspace first: a deletion
  -- takes it FOR UPDATE. Then the bound shop's policy inputs, alone, and the active Meta ruleset.
  perform 1 from public.workspaces where id = p_workspace and status = 'active' for key share;
  if not found then raise exception 'workspace_inactive'; end if;
  select s.shop_key into v_shop_key from public.shops s where s.id = public.current_shop_of(p_workspace);
  if v_shop_key is not null then
    perform pg_advisory_xact_lock(1347374921, v_shop_key); -- the lock of lock_policy_inputs, exclusive
    -- The shop can have moved to another workspace while this waited.
    if v_shop_key is distinct from (select s.shop_key from public.shops s where s.id = public.current_shop_of(p_workspace)) then
      raise exception 'evidence_package_scope';
    end if;
  end if;
  select content_sha256 into v_ruleset_sha from public.policy_rulesets where channel = 'meta' and status = 'active' for share;

  if p_evidence is not null then
    v_sha := p_evidence ->> 'sha256';
    v_canonical := p_evidence ->> 'canonical';
    if v_sha is null or v_canonical is null then raise exception 'evidence_package_invalid'; end if;
    v_package := v_canonical::jsonb;
    if v_package #>> '{workspace,id}' is distinct from p_workspace::text
       or v_shop_key is null or (v_package #>> '{shop,shop_key}')::integer is distinct from v_shop_key then
      raise exception 'evidence_package_scope';
    end if;
  end if;

  if p_policy is not null then
    v_changed := public.policy_gate_check(v_shop_key, v_package, v_ruleset_sha, p_policy);
    if v_changed is not null then raise exception 'policy_gate_changed' using detail = v_changed; end if;
  end if;

  if p_campaign_id is not null then
    -- Campaigns stay creator-only, inside their workspace.
    select * into c from public.campaigns
     where id = p_campaign_id and clerk_user_id = p_user_id and workspace_id = p_workspace for update;
    if not found then raise exception 'invalid_regeneration'; end if;
    if c.product_name is distinct from p_campaign->>'product_name'
       or c.product_description is distinct from p_campaign->>'product_description'
       or c.campaign_goal is distinct from p_campaign->>'campaign_goal'
       or c.product_price is distinct from p_campaign->>'product_price' then
      raise exception 'regeneration_product_changed';
    end if;
    select bool_or(cbv.evidence_package_sha256 is not null), max(pk.product_shopify_id)
      into v_original_has_package, v_original_product
      from public.campaign_brief_versions cbv
      left join public.brief_evidence_packages pk on pk.sha256 = cbv.evidence_package_sha256
     where cbv.campaign_id = c.id and cbv.clerk_user_id = p_user_id;
    if coalesce(v_original_has_package, false) <> (p_evidence is not null)
       or (p_evidence is not null and (v_package #>> '{product,shopify_id}')::bigint is distinct from v_original_product) then
      raise exception 'regeneration_product_changed';
    end if;
    select count(*) + 1 into v_attempt from public.campaign_brief_versions cbv where cbv.campaign_id = c.id and cbv.clerk_user_id = p_user_id;
    if v_attempt < 2 or v_attempt > 4 then raise exception 'regeneration_limit'; end if;
    v_campaign_id := c.id;
  else
    if not v_unlimited and v_balance < 1 then raise exception 'no_credits'; end if;

    insert into public.campaigns (
      clerk_user_id, workspace_id, status, brand_name, product_name, product_description, target_audience,
      campaign_goal, tone_preference, platform, media_url, product_price, headline, primary_text,
      description, cta, copywriter_note, brief_data
    ) values (
      p_user_id, p_workspace, 'draft', p_campaign->>'brand_name', p_campaign->>'product_name', p_campaign->>'product_description',
      p_campaign->>'target_audience', p_campaign->>'campaign_goal', p_campaign->>'tone_preference', p_campaign->>'platform',
      p_campaign->>'media_url', p_campaign->>'product_price', p_copy->>'headline', p_copy->>'primary_text',
      p_copy->>'description', p_copy->>'cta', p_copy->>'copywriter_note', p_context
    ) returning id into v_campaign_id;
    v_attempt := 1;

    if not v_unlimited then
      v_balance := (public.apply_credit_mutation(p_workspace, 'consumption', -1, 'brief:' || p_request_id::text, p_user_id,
        public.current_shop_of(p_workspace), null, null, 'brief_generated',
        jsonb_build_object('campaign_id', v_campaign_id)) ->> 'balance')::integer;
    end if;
  end if;

  if p_evidence is not null then
    -- The table's checks verify the hash and that the columns match the package.
    insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
    values (v_sha, p_workspace, v_shop_key, (v_package #>> '{product,shopify_id}')::bigint, (v_package ->> 'schema_version')::smallint,
            (v_package ->> 'captured_at')::timestamptz, v_canonical)
    on conflict (sha256) do nothing;
  end if;

  insert into public.campaign_brief_versions (
    campaign_id, clerk_user_id, attempt_number, is_selected,
    headline, primary_text, description, cta, copywriter_note, brief_data, evidence_package_sha256
  ) values (
    v_campaign_id, p_user_id, v_attempt, v_attempt = 1,
    p_copy->>'headline', p_copy->>'primary_text', p_copy->>'description',
    p_copy->>'cta', p_copy->>'copywriter_note', p_context, v_sha
  ) returning id into v_version_id;

  v_result := p_response || jsonb_build_object(
    'campaignId', v_campaign_id, 'versionId', v_version_id, 'attemptNumber', v_attempt,
    'credits_balance', v_balance, 'is_unlimited', v_unlimited);

  insert into public.brief_generation_receipts (clerk_user_id, request_id, request_hash, response)
  values (p_user_id, p_request_id, p_request_hash, v_result);
  return v_result;
exception
  -- A wait for any lock passed 2 s. Everything above is rolled back. A deadlock (40P01) is not caught: it is not a wait.
  when lock_not_available then raise exception 'policy_gate_busy' using errcode = 'lock_not_available';
end;
$$;

revoke all on function public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;

drop trigger campaign_brief_versions_policy_record on public.campaign_brief_versions;
drop function public.guard_version_policy_record();
alter table public.campaign_brief_versions
  drop constraint campaign_brief_versions_policy_record,
  drop column policy_assessment_id,
  drop column policy_assessment_key,
  drop column policy_decision,
  drop column policy_acknowledgement;
