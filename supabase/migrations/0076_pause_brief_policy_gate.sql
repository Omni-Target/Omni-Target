-- 0076: temporarily pause the Meta policy gate on brief commits and recovered hooks (META_POLICY_GATE_PAUSED).
--
-- While brief generation is being tested end-to-end without the Meta policy gate, the application sends an explicit
-- {"paused": true} sentinel for p_policy. Passing null or an assessment object still runs 0072's full policy_gate_check,
-- keeping accidental omissions and existing assessment validation intact. Versions saved with {"paused": true} leave
-- policy_assessment_id, policy_assessment_key, policy_decision and policy_acknowledgement null (valid under
-- campaign_brief_versions_policy_record), while still storing and linking brief_evidence_packages.
--
-- Revert with 0076_pause_brief_policy_gate.down.sql (or a follow-up migration restoring 0072's strict functions) once the
-- Meta policy gate is re-enabled in the application.

create or replace function public.commit_brief_generation(
  p_workspace uuid, p_user_id text, p_request_id uuid, p_request_hash text, p_campaign_id uuid,
  p_campaign jsonb, p_copy jsonb, p_context jsonb, p_response jsonb, p_evidence jsonb, p_policy jsonb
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
  v_policy_id uuid;
  v_policy_key text;
  v_decision text;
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

  v_sha := p_evidence ->> 'sha256';
  v_canonical := p_evidence ->> 'canonical';
  if v_sha is null or v_canonical is null then raise exception 'evidence_package_invalid'; end if;
  v_package := v_canonical::jsonb;
  if v_package #>> '{workspace,id}' is distinct from p_workspace::text
     or v_shop_key is null or (v_package #>> '{shop,shop_key}')::integer is distinct from v_shop_key then
    raise exception 'evidence_package_scope';
  end if;

  -- META_POLICY_GATE_PAUSED (0076): explicit {"paused": true} skips policy_gate_check and records null policy columns.
  if coalesce(p_policy = '{"paused":true}'::jsonb, false) then
    v_policy_id := null;
    v_policy_key := null;
    v_decision := null;
  else
    -- Every brief rests on a positive assessment that still holds (0072). No p_policy fails the first check.
    v_changed := public.policy_gate_check(v_shop_key, v_package, v_ruleset_sha, p_policy);
    if v_changed is not null then raise exception 'policy_gate_changed' using detail = v_changed; end if;
    v_policy_id := (p_policy ->> 'assessment_id')::uuid;
    v_policy_key := p_policy ->> 'assessment_key';
    select decision into v_decision from public.product_policy_assessments where id = v_policy_id;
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
    if not coalesce(v_original_has_package, false)
       or (v_package #>> '{product,shopify_id}')::bigint is distinct from v_original_product then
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

  -- The table's checks verify the hash and that the columns match the package.
  insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
  values (v_sha, p_workspace, v_shop_key, (v_package #>> '{product,shopify_id}')::bigint, (v_package ->> 'schema_version')::smallint,
          (v_package ->> 'captured_at')::timestamptz, v_canonical)
  on conflict (sha256) do nothing;

  insert into public.campaign_brief_versions (
    campaign_id, clerk_user_id, attempt_number, is_selected,
    headline, primary_text, description, cta, copywriter_note, brief_data, evidence_package_sha256,
    policy_assessment_id, policy_assessment_key, policy_decision
  ) values (
    v_campaign_id, p_user_id, v_attempt, v_attempt = 1,
    p_copy->>'headline', p_copy->>'primary_text', p_copy->>'description',
    p_copy->>'cta', p_copy->>'copywriter_note', p_context, v_sha,
    v_policy_id, v_policy_key, v_decision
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

create or replace function public.save_recovered_hooks(
  p_workspace uuid, p_user_id text, p_campaign_id uuid, p_version_id uuid, p_hooks jsonb, p_evidence jsonb, p_policy jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '2s' as $$
declare
  v_ws jsonb := public.workspace_for_actor(p_workspace, p_user_id);
  v public.campaign_brief_versions%rowtype;
  v_shop_key integer;
  v_ruleset_sha text;
  v_package jsonb;
  v_changed text;
begin
  if jsonb_typeof(p_hooks) is distinct from 'array' or jsonb_typeof(p_evidence) is distinct from 'object' then
    raise exception 'hooks_invalid';
  end if;
  if v_ws ->> 'status' <> 'active' then raise exception 'workspace_inactive'; end if;

  -- The commit's locks, in its order (0071). Nothing is charged, so not the credit account.
  perform 1 from public.workspaces where id = p_workspace and status = 'active' for key share;
  if not found then raise exception 'workspace_inactive'; end if;
  select s.shop_key into v_shop_key from public.shops s where s.id = public.current_shop_of(p_workspace);
  if v_shop_key is null then raise exception 'evidence_package_scope'; end if;
  perform pg_advisory_xact_lock(1347374921, v_shop_key);
  if v_shop_key is distinct from (select s.shop_key from public.shops s where s.id = public.current_shop_of(p_workspace)) then
    raise exception 'evidence_package_scope';
  end if;
  select content_sha256 into v_ruleset_sha from public.policy_rulesets where channel = 'meta' and status = 'active' for share;

  perform 1 from public.campaigns where id = p_campaign_id and clerk_user_id = p_user_id and workspace_id = p_workspace for update;
  if not found then raise exception 'version_not_found'; end if;
  select * into v from public.campaign_brief_versions where id = p_version_id and campaign_id = p_campaign_id and clerk_user_id = p_user_id for update;
  if not found then raise exception 'version_not_found'; end if;

  -- META_POLICY_GATE_PAUSED (0076): explicit {"paused": true} skips policy_gate_check while still checking package scope.
  if coalesce(p_policy = '{"paused":true}'::jsonb, false) then
    select canonical::jsonb into v_package from public.brief_evidence_packages
     where sha256 = v.evidence_package_sha256 and workspace_id = p_workspace and shop_key = v_shop_key;
    if not found then raise exception 'evidence_package_scope'; end if;
  else
    if v.policy_assessment_key is null then raise exception 'policy_brief_predates_checks'; end if;
    select canonical::jsonb into v_package from public.brief_evidence_packages
     where sha256 = v.evidence_package_sha256 and workspace_id = p_workspace and shop_key = v_shop_key;
    if not found then raise exception 'evidence_package_scope'; end if;
    v_changed := public.policy_gate_check(v_shop_key, v_package, v_ruleset_sha, p_policy);
    if v_changed is not null then raise exception 'policy_gate_changed' using detail = v_changed; end if;
  end if;

  update public.campaign_brief_versions
     set brief_data = coalesce(brief_data, '{}'::jsonb)
           || jsonb_build_object('recovered_creative_hooks', p_hooks, 'recovered_hooks_evidence', p_evidence),
         -- What was confirmed did not include these hooks.
         policy_acknowledgement = case when brief_data -> 'recovered_creative_hooks' is distinct from p_hooks then null else policy_acknowledgement end
   where id = v.id;
exception
  when lock_not_available then raise exception 'policy_gate_busy' using errcode = 'lock_not_available';
end;
$$;

revoke all on function
  public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb),
  public.save_recovered_hooks(uuid, text, uuid, uuid, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function
  public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb),
  public.save_recovered_hooks(uuid, text, uuid, uuid, jsonb, jsonb, jsonb)
  to service_role;
