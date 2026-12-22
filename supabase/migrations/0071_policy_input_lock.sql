-- 0071: the policy-input lock (OT-ONEOFF-01, PR E; approval RA-8, protocol n2).
--
-- A brief rests on a policy assessment, and an assessment on the shop's catalogue, answers and authorisations and on the
-- active Meta ruleset. commit_brief_generation can now check that they have not changed, and none of them can change
-- until it ends.
--
--   The lock      One advisory lock per shop: class 1347374921 ('POLI'), key shop_key. The commit takes it alone. Every
--                 function that writes or erases an input takes it shared, so writers never wait for each other for it.
--   The commit    Credit account, workspace FOR KEY SHARE, policy inputs, active Meta ruleset FOR SHARE, then as before.
--                 A request that was already saved returns its receipt before any of these but the first.
--   The writers   Workspace FOR SHARE, then policy inputs, then their rows. A redaction or a workspace deletion takes the
--                 shop and the workspace, then the policy inputs, before it deletes anything.
--   Reconnect     An install and a shop update lock the shops row FOR NO KEY UPDATE, not FOR UPDATE, so they no longer
--                 stop the foreign-key checks of a commit or a page. A domain change keeps that mode only while no full
--                 unique index covers the column. So the domain's unique constraint becomes a unique index whose
--                 predicate is always true: domains stay unique. policy-input-lock.db.test.mjs pins both facts.
--
-- Timeout: each lock wait in the commit ends after 2 s (each wait, not their sum) with policy_gate_busy, SQLSTATE 55P03.
-- Nothing is written or charged. Writers have no timeout.
--
-- The check (policy_gate_check) runs when the caller sends p_policy. No caller does yet: 0072 (PR F) sends it and makes
-- it mandatory. Until then the commit takes the locks and compares nothing, so a new brief that was generated before the
-- redaction of a shop with no recorded workspace can still be saved after it, as today.
--
-- Bodies are the latest definitions (the migration named above each) with only the lines this header describes changed.
-- Grants are unchanged; commit_brief_generation has a new parameter, so it is dropped, created and granted again.

-- ── The lock and the check ───────────────────────────────────────────────────

-- The shops' policy inputs, shared, in ascending order. Held to the end of the transaction.
create function public.lock_policy_inputs(p_shop_keys integer[])
returns void language plpgsql set search_path = public, pg_temp as $$
declare
  v_key integer;
begin
  for v_key in select distinct k from unnest(p_shop_keys) k where k is not null order by k loop
    perform pg_advisory_xact_lock_shared(1347374921, v_key);
  end loop;
end;
$$;

-- An owner's answer or authorisation: the workspace, as an ingestion page takes it, then the shop's policy inputs. The
-- caller read the shop before any lock, so it is read again.
create function public.lock_policy_writer(p_workspace uuid, p_actor text, p_shop_key integer)
returns void language plpgsql set search_path = public, pg_temp as $$
begin
  perform 1 from public.workspaces where id = p_workspace and status = 'active' for share;
  if public.policy_owner_shop(p_workspace, p_actor) is distinct from p_shop_key then raise exception 'workspace_access_denied'; end if;
  perform public.lock_policy_inputs(array[p_shop_key]);
end;
$$;

-- Whether the assessment a brief was generated under still holds. Returns the first check that fails, or null. Only
-- meaningful under the commit's locks: the shop's policy inputs, and the ruleset row that p_ruleset_sha256 was read from.
--
-- p_policy is what the assessment service returned: assessment_id, assessment_key, constraints, and the row IDs it read,
-- answer_ids and authorisation_ids, each sorted. Anything missing or malformed fails its check. The rest is compared with
-- what the assessment itself recorded. Instants are compared to the millisecond, as the extension records them.
create function public.policy_gate_check(p_shop_key integer, p_package jsonb, p_ruleset_sha256 text, p_policy jsonb)
returns text language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_product bigint := (p_package #>> '{product,shopify_id}')::bigint;
  a public.product_policy_assessments%rowtype;
  v_assessed jsonb;
  e jsonb;
begin
  -- C1. The assessment: this shop's, this product's, for Meta, positive, with the constraints that were applied.
  select * into a from public.product_policy_assessments where shop_key = p_shop_key and assessment_key = p_policy ->> 'assessment_key';
  if not found or a.id::text is distinct from p_policy ->> 'assessment_id' or a.product_shopify_id is distinct from v_product
     or a.channel <> 'meta' or a.decision not in ('allow', 'allow_with_constraints')
     or a.constraints is distinct from p_policy -> 'constraints' then
    return 'c1_assessment';
  end if;

  -- C2. The ruleset: still the active one, before its hard limit. A later source review only moves the limit out.
  if a.ruleset_sha256 is distinct from p_ruleset_sha256
     or not coalesce(clock_timestamp() < (a.time_state #>> '{ruleset,hard_limit_at}')::timestamptz, false) then
    return 'c2_ruleset';
  end if;

  -- C3. The package: the assessed one, apart from the two runs that sealing adds.
  select canonical::jsonb into v_assessed from public.brief_evidence_packages where sha256 = a.evidence_package_sha256;
  if v_assessed is null
     or (v_assessed #- '{calculated,economics}' #- '{calculated,assessment}')
        is distinct from (p_package #- '{calculated,economics}' #- '{calculated,assessment}') then
    return 'c3_package';
  end if;

  -- C4. The catalogue rows the assessment read: the same product and variants, every recorded metafield and metaobject
  -- unchanged, and every recorded gap still a gap.
  select canonical::jsonb into e from public.policy_evidence_extensions where sha256 = a.extension_sha256;
  if e is null
     or not exists (
       select 1 from public.products p
        where p.shop_key = p_shop_key and p.shopify_id = v_product
          and date_trunc('milliseconds', p.synced_at) = (e #>> '{product,synced_at}')::timestamptz
          and date_trunc('milliseconds', p.shopify_updated_at) is not distinct from (e #>> '{product,shopify_updated_at}')::timestamptz)
     or (select jsonb_agg(jsonb_build_array(v.shopify_id, date_trunc('milliseconds', v.shopify_updated_at),
                  date_trunc('milliseconds', v.synced_at)) order by v.shopify_id)
           from public.product_variants v where v.shop_key = p_shop_key and v.product_shopify_id = v_product)
        is distinct from
        (select jsonb_agg(jsonb_build_array((x ->> 'shopify_id')::bigint, (x ->> 'shopify_updated_at')::timestamptz,
                  (x ->> 'synced_at')::timestamptz) order by (x ->> 'shopify_id')::bigint)
           from jsonb_array_elements(e -> 'variants') x)
     or exists (
       select 1 from jsonb_array_elements(e -> 'metafields') x where not exists (
         select 1 from public.metafields m
          where m.shop_key = p_shop_key and m.owner_type = x ->> 'owner_type' and m.owner_shopify_id = (x ->> 'owner_id')::bigint
            and m.namespace = x ->> 'namespace' and m.key = x ->> 'key'
            and date_trunc('milliseconds', m.synced_at) = (x ->> 'synced_at')::timestamptz))
     or exists (
       select 1 from jsonb_array_elements(e -> 'metaobjects') x where not exists (
         select 1 from public.metaobjects o
          where o.shop_key = p_shop_key and o.shopify_id = (x ->> 'metaobject_id')::bigint
            and date_trunc('milliseconds', o.synced_at) = (x ->> 'synced_at')::timestamptz))
     or exists (
       select 1 from jsonb_array_elements(e #> '{completeness,gaps}') g
         join public.metafields m on m.shop_key = p_shop_key and m.owner_type = g ->> 'owner_type'
          and m.owner_shopify_id = (g ->> 'owner_id')::bigint and m.namespace = g ->> 'namespace' and m.key = g ->> 'key'
        where g ->> 'kind' = 'metafield_missing')
     or exists (
       select 1 from jsonb_array_elements(e #> '{completeness,gaps}') g
         join public.metaobjects o on o.shop_key = p_shop_key and o.shopify_id = (g ->> 'metaobject_id')::bigint
        where g ->> 'kind' = 'metaobject_missing') then
    return 'c4_evidence';
  end if;

  -- C5. The product's answers. The table is append-only and a revocation is a row, so the same IDs mean the same answers.
  -- Each one the assessment counted must also still be in date.
  if (select coalesce(jsonb_agg(r.id order by r.id), '[]') from public.policy_review_answers r
       where r.shop_key = p_shop_key and r.product_shopify_id = v_product) is distinct from p_policy -> 'answer_ids'
     or exists (
       select 1 from jsonb_array_elements(a.inputs -> 'answers') x
        where x ->> 'status' = 'active' and nullif(x ->> 'valid_until', '')::timestamptz <= clock_timestamp()
          and a.time_state -> 'answers' @> jsonb_build_array(jsonb_build_object('question_id', x -> 'question_id', 'valid', true))) then
    return 'c5_answers';
  end if;

  -- C6. The shop's authorisations, the same way. One that had already expired when it was assessed was not counted.
  if (select coalesce(jsonb_agg(r.id order by r.id), '[]') from public.policy_authorisation_records r
       where r.shop_key = p_shop_key) is distinct from p_policy -> 'authorisation_ids'
     or exists (
       select 1 from jsonb_array_elements(a.inputs -> 'authorisations') x
        where x ->> 'state' = 'attested' and (x ->> 'valid_until')::timestamptz > a.assessed_at
          and (x ->> 'valid_until')::timestamptz <= clock_timestamp()) then
    return 'c6_authorisations';
  end if;
  return null;
end;
$$;

revoke all on function public.lock_policy_inputs(integer[]), public.lock_policy_writer(uuid, text, integer),
  public.policy_gate_check(integer, jsonb, text, jsonb)
  from public, anon, authenticated, service_role;

-- ── The commit ────────────────────────────────────────────────────────────────

drop function public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb);

-- from 0066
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

-- ── Catalogue pages and deletions of single records ───────────────────────────

-- from 0070a
create or replace function public.ingest_catalog(p_shop_key integer, p_products jsonb, p_variants jsonb, p_metafields jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_written bigint[];
  v_removed_variants bigint[];
  v_variants integer := 0;
  v_metafields integer := 0;
  v_metafields_removed integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  perform public.lock_policy_inputs(array[p_shop_key]); -- (0071)
  if public.ingest_batch_size(p_products, p_variants, p_metafields) > 2000 then raise exception 'ingest_batch_too_large'; end if;

  with incoming as (
    select * from jsonb_to_recordset(coalesce(p_products, '[]')) as x(
      shopify_id bigint, title text, handle text, status text, product_type text, vendor text, category text, tags text[],
      description_excerpt text, is_gift_card boolean, published_at timestamptz, shopify_created_at timestamptz, shopify_updated_at timestamptz,
      fields_version smallint, description_truncated boolean, category_id text, option_names text[], has_only_default_variant boolean,
      requires_selling_plan boolean, is_bundle boolean, combined_listing_role text, featured_image_url text, featured_image_alt text,
      featured_image_width integer, featured_image_height integer, media_count integer, online_store_url text)
  ), written as (
    insert into public.products as p (shop_key, shopify_id, title, handle, status, product_type, vendor, category, tags,
      description_excerpt, is_gift_card, published_at, shopify_created_at, shopify_updated_at, synced_at,
      fields_version, description_truncated, category_id, option_names, has_only_default_variant, requires_selling_plan, is_bundle,
      combined_listing_role, featured_image_url, featured_image_alt, featured_image_width, featured_image_height, media_count, online_store_url)
    select p_shop_key, shopify_id, title, handle, status, product_type, vendor, category, coalesce(tags, '{}'),
           description_excerpt, coalesce(is_gift_card, false), published_at, shopify_created_at, shopify_updated_at, now(),
           fields_version, description_truncated, category_id, option_names, has_only_default_variant, requires_selling_plan, is_bundle,
           combined_listing_role, featured_image_url, featured_image_alt, featured_image_width, featured_image_height, media_count, online_store_url
      from incoming
     order by shopify_id
    on conflict (shop_key, shopify_id) do update set
      title = excluded.title, handle = excluded.handle, status = excluded.status, product_type = excluded.product_type,
      vendor = excluded.vendor, category = excluded.category, tags = excluded.tags, description_excerpt = excluded.description_excerpt,
      is_gift_card = excluded.is_gift_card, published_at = excluded.published_at, shopify_created_at = excluded.shopify_created_at,
      shopify_updated_at = excluded.shopify_updated_at, synced_at = now(),
      fields_version = excluded.fields_version, description_truncated = excluded.description_truncated, category_id = excluded.category_id,
      option_names = excluded.option_names, has_only_default_variant = excluded.has_only_default_variant,
      requires_selling_plan = excluded.requires_selling_plan, is_bundle = excluded.is_bundle, combined_listing_role = excluded.combined_listing_role,
      featured_image_url = excluded.featured_image_url, featured_image_alt = excluded.featured_image_alt,
      featured_image_width = excluded.featured_image_width, featured_image_height = excluded.featured_image_height,
      media_count = excluded.media_count, online_store_url = excluded.online_store_url
     where p.shopify_updated_at is null or excluded.shopify_updated_at is null or excluded.shopify_updated_at >= p.shopify_updated_at
    returning p.shopify_id
  )
  select coalesce(array_agg(shopify_id), '{}') into v_written from written;

  insert into public.product_variants as v (shop_key, shopify_id, product_shopify_id, title, sku, position, selected_options, price,
    compare_at_price, taxable, inventory_item_id, tracked, inventory_policy, inventory_quantity, requires_shipping, weight, weight_unit,
    unit_cost, unit_cost_currency, country_of_origin, shopify_created_at, shopify_updated_at, synced_at,
    barcode, available_for_sale, requires_components, unit_price_measurement, harmonized_system_code, province_of_origin)
  select p_shop_key, x.shopify_id, x.product_shopify_id, x.title, x.sku, x.position, coalesce(x.selected_options, '[]'), x.price,
         x.compare_at_price, x.taxable, x.inventory_item_id, x.tracked, x.inventory_policy, x.inventory_quantity, x.requires_shipping,
         x.weight, x.weight_unit, x.unit_cost, x.unit_cost_currency, x.country_of_origin, x.shopify_created_at, x.shopify_updated_at, now(),
         x.barcode, x.available_for_sale, x.requires_components, x.unit_price_measurement, x.harmonized_system_code, x.province_of_origin
    from jsonb_to_recordset(coalesce(p_variants, '[]')) as x(
      shopify_id bigint, product_shopify_id bigint, title text, sku text, position integer, selected_options jsonb, price numeric,
      compare_at_price numeric, taxable boolean, inventory_item_id bigint, tracked boolean, inventory_policy text, inventory_quantity integer,
      requires_shipping boolean, weight numeric, weight_unit text, unit_cost numeric, unit_cost_currency text, country_of_origin text,
      shopify_created_at timestamptz, shopify_updated_at timestamptz, barcode text, available_for_sale boolean, requires_components boolean,
      unit_price_measurement jsonb, harmonized_system_code text, province_of_origin text)
   where x.product_shopify_id = any (v_written)
   order by x.shopify_id
  on conflict (shop_key, shopify_id) do update set
    product_shopify_id = excluded.product_shopify_id, title = excluded.title, sku = excluded.sku, position = excluded.position,
    selected_options = excluded.selected_options, price = excluded.price, compare_at_price = excluded.compare_at_price,
    taxable = excluded.taxable, inventory_item_id = excluded.inventory_item_id, tracked = excluded.tracked,
    inventory_policy = excluded.inventory_policy, inventory_quantity = excluded.inventory_quantity,
    requires_shipping = excluded.requires_shipping, weight = excluded.weight, weight_unit = excluded.weight_unit,
    unit_cost = excluded.unit_cost, unit_cost_currency = excluded.unit_cost_currency, country_of_origin = excluded.country_of_origin,
    shopify_created_at = excluded.shopify_created_at, shopify_updated_at = excluded.shopify_updated_at, synced_at = now(),
    barcode = excluded.barcode, available_for_sale = excluded.available_for_sale, requires_components = excluded.requires_components,
    unit_price_measurement = excluded.unit_price_measurement, harmonized_system_code = excluded.harmonized_system_code,
    province_of_origin = excluded.province_of_origin
   where v.shopify_updated_at is null or excluded.shopify_updated_at is null or excluded.shopify_updated_at >= v.shopify_updated_at;
  get diagnostics v_variants = row_count;

  with removed as (
    delete from public.product_variants v
     where v.shop_key = p_shop_key and v.product_shopify_id = any (v_written)
       and not exists (select 1 from jsonb_to_recordset(coalesce(p_variants, '[]')) as x(shopify_id bigint) where x.shopify_id = v.shopify_id)
    returning v.shopify_id
  )
  select coalesce(array_agg(shopify_id), '{}') into v_removed_variants from removed;

  -- A written product's metafields, and its variants', are exactly those in the batch.
  delete from public.metafields m
   where m.shop_key = p_shop_key
     and ((m.owner_type = 'product' and m.owner_shopify_id = any (v_written))
          or (m.owner_type = 'variant' and (m.owner_shopify_id = any (v_removed_variants)
              or m.owner_shopify_id in (select x.shopify_id from jsonb_to_recordset(coalesce(p_variants, '[]')) as x(shopify_id bigint, product_shopify_id bigint)
                                         where x.product_shopify_id = any (v_written)))))
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_metafields, '[]')) as x(owner_type text, owner_shopify_id bigint, product_shopify_id bigint, namespace text, key text)
                      where coalesce(x.owner_type, 'product') = m.owner_type and x.owner_shopify_id = m.owner_shopify_id
                        and x.namespace = m.namespace and x.key = m.key
                        and coalesce(x.product_shopify_id, case when coalesce(x.owner_type, 'product') = 'product' then x.owner_shopify_id end) = any (v_written));
  get diagnostics v_metafields_removed = row_count;

  insert into public.metafields as m (shop_key, owner_type, owner_shopify_id, namespace, key, type, value_excerpt, value_truncated, shopify_updated_at, synced_at)
  select p_shop_key, coalesce(x.owner_type, 'product'), x.owner_shopify_id, x.namespace, x.key, x.type, x.value_excerpt,
         coalesce(x.value_truncated, false), x.shopify_updated_at, now()
    from jsonb_to_recordset(coalesce(p_metafields, '[]')) as x(owner_type text, owner_shopify_id bigint, product_shopify_id bigint, namespace text,
         key text, type text, value_excerpt text, value_truncated boolean, shopify_updated_at timestamptz)
   where coalesce(x.product_shopify_id, case when coalesce(x.owner_type, 'product') = 'product' then x.owner_shopify_id end) = any (v_written)
   order by 2, 3, 4, 5
  on conflict (shop_key, owner_type, owner_shopify_id, namespace, key) do update set
    type = excluded.type, value_excerpt = excluded.value_excerpt, value_truncated = excluded.value_truncated,
    shopify_updated_at = excluded.shopify_updated_at, synced_at = now();
  get diagnostics v_metafields = row_count;

  return jsonb_build_object('products', cardinality(v_written),
    'stale', jsonb_array_length(coalesce(p_products, '[]')) - cardinality(v_written),
    'variants', v_variants, 'variants_removed', cardinality(v_removed_variants),
    'metafields', v_metafields, 'metafields_removed', v_metafields_removed);
end;
$$;

-- from 0070a
create or replace function public.ingest_metaobjects(p_shop_key integer, p_metaobjects jsonb, p_deleted bigint[])
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_written integer;
  v_deleted integer;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  perform public.lock_policy_inputs(array[p_shop_key]); -- (0071)
  if public.ingest_batch_size(p_metaobjects) + coalesce(cardinality(p_deleted), 0) > 2000 then raise exception 'ingest_batch_too_large'; end if;
  -- Every metaobject this batch writes or deletes, by ID (0070a).
  perform 1 from public.metaobjects
    where shop_key = p_shop_key and shopify_id = any (public.batch_row_ids(p_metaobjects, 'shopify_id') || p_deleted)
    order by shopify_id for update;
  insert into public.metaobjects as o (shop_key, shopify_id, type, handle, display_name, fields, fields_truncated, shopify_updated_at, synced_at)
  select p_shop_key, x.shopify_id, x.type, x.handle, x.display_name, coalesce(x.fields, '{}'), coalesce(x.fields_truncated, false),
         x.shopify_updated_at, now()
    from jsonb_to_recordset(coalesce(p_metaobjects, '[]')) as x(shopify_id bigint, type text, handle text, display_name text, fields jsonb,
         fields_truncated boolean, shopify_updated_at timestamptz)
   order by x.shopify_id
  on conflict (shop_key, shopify_id) do update set
    type = excluded.type, handle = excluded.handle, display_name = excluded.display_name, fields = excluded.fields,
    fields_truncated = excluded.fields_truncated, shopify_updated_at = excluded.shopify_updated_at, synced_at = now()
   where o.shopify_updated_at is null or excluded.shopify_updated_at is null or excluded.shopify_updated_at >= o.shopify_updated_at;
  get diagnostics v_written = row_count;
  delete from public.metaobjects where shop_key = p_shop_key and shopify_id = any (coalesce(p_deleted, '{}'));
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('metaobjects', v_written, 'metaobjects_deleted', v_deleted);
end;
$$;

-- from 0070a
create or replace function public.delete_synced_records(p_shop_key integer, p_kind text, p_ids bigint[])
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ids bigint[] := coalesce(p_ids, '{}');
  v_deleted integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  perform public.lock_policy_inputs(array[p_shop_key]); -- (0071)
  if cardinality(v_ids) > 2000 then raise exception 'ingest_batch_too_large'; end if;
  if p_kind = 'order' then
    -- Orders, returns, summary months, refunds: the order ingest_orders and ingest_returns use (0070a).
    perform 1 from public.orders where shop_key = p_shop_key and shopify_id = any (v_ids) order by shopify_id for update;
    perform 1 from public.returns where shop_key = p_shop_key and order_shopify_id = any (v_ids) order by shopify_id for update;
    perform public.mark_summary_months(p_shop_key,
      array(select processed_at from public.orders where shop_key = p_shop_key and shopify_id = any (v_ids))
      || public.return_batch_months(p_shop_key,
           array(select shopify_id from public.returns where shop_key = p_shop_key and order_shopify_id = any (v_ids)), null));
    perform 1 from public.refunds where shop_key = p_shop_key and order_shopify_id = any (v_ids) order by shopify_id for update;
    delete from public.return_line_items rl using public.returns r
     where rl.shop_key = p_shop_key and r.shop_key = p_shop_key and rl.return_shopify_id = r.shopify_id and r.order_shopify_id = any(v_ids);
    delete from public.returns where shop_key = p_shop_key and order_shopify_id = any(v_ids);
    delete from public.orders where shop_key = p_shop_key and shopify_id = any(v_ids);
    get diagnostics v_deleted = row_count;
  elsif p_kind = 'product' then
    -- Products before their variants, metafields and levels, as ingest_catalog and ingest_inventory do (0070a).
    perform 1 from public.products where shop_key = p_shop_key and shopify_id = any (v_ids) order by shopify_id for update;
    perform 1 from public.inventory_levels
      where shop_key = p_shop_key and inventory_item_id in (
        select inventory_item_id from public.product_variants where shop_key = p_shop_key and product_shopify_id = any (v_ids))
      order by inventory_item_id, location_shopify_id for update;
    delete from public.inventory_levels l using public.product_variants v
     where l.shop_key = p_shop_key and v.shop_key = p_shop_key and l.inventory_item_id = v.inventory_item_id and v.product_shopify_id = any(v_ids);
    delete from public.metafields where shop_key = p_shop_key and owner_type = 'product' and owner_shopify_id = any(v_ids);
    -- And its variants' metafields (0044 stores them; variants themselves go with the product).
    delete from public.metafields m using public.product_variants v
     where m.shop_key = p_shop_key and m.owner_type = 'variant' and v.shop_key = p_shop_key and v.shopify_id = m.owner_shopify_id
       and v.product_shopify_id = any(v_ids);
    delete from public.products where shop_key = p_shop_key and shopify_id = any(v_ids);
    get diagnostics v_deleted = row_count;
  elsif p_kind = 'customer' then
    perform 1 from public.customers where shop_key = p_shop_key and shopify_id = any (v_ids) order by shopify_id for update; -- (0070a)
    delete from public.customers where shop_key = p_shop_key and shopify_id = any(v_ids);
    get diagnostics v_deleted = row_count;
  else
    raise exception 'record_kind_invalid';
  end if;
  return jsonb_build_object('deleted', v_deleted);
end;
$$;

-- ── Answers and authorisations ────────────────────────────────────────────────

-- from 0067
create or replace function public.policy_record_answer(
  p_workspace uuid, p_actor text, p_product bigint, p_question_id text, p_question_version integer, p_fact_keys text[],
  p_fact_fingerprint text, p_evidence_package_sha256 text, p_answer jsonb, p_valid_until timestamptz
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  v_head uuid;
  v_id uuid;
begin
  perform public.lock_policy_writer(p_workspace, p_actor, v_shop); -- (0071)
  if p_product is null or not exists (select 1 from public.products where shop_key = v_shop and shopify_id = p_product) then
    raise exception 'policy_product_not_found';
  end if;
  perform public.policy_check_package(p_workspace, v_shop, p_product, p_evidence_package_sha256);
  perform pg_advisory_xact_lock(hashtextextended(format('policy_answer:%s:%s:%s', v_shop, p_product, p_question_id), 0));
  select a.id into v_head from public.policy_review_answers a
   where a.shop_key = v_shop and a.product_shopify_id = p_product and a.question_id = p_question_id
     and not exists (select 1 from public.policy_review_answers n where n.supersedes = a.id);
  insert into public.policy_review_answers (shop_key, product_shopify_id, question_id, question_version, action, supersedes,
      fact_keys, fact_fingerprint, evidence_package_sha256, answer, answered_by, valid_until)
  values (v_shop, p_product, p_question_id, p_question_version, 'answer', v_head,
      p_fact_keys, p_fact_fingerprint, p_evidence_package_sha256, p_answer, p_actor, p_valid_until)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'supersedes', v_head);
end;
$$;

-- from 0067
create or replace function public.policy_revoke_answer(p_workspace uuid, p_actor text, p_product bigint, p_question_id text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  v_head public.policy_review_answers%rowtype;
  v_id uuid;
begin
  perform public.lock_policy_writer(p_workspace, p_actor, v_shop); -- (0071)
  perform pg_advisory_xact_lock(hashtextextended(format('policy_answer:%s:%s:%s', v_shop, p_product, p_question_id), 0));
  select a.* into v_head from public.policy_review_answers a
   where a.shop_key = v_shop and a.product_shopify_id = p_product and a.question_id = p_question_id
     and not exists (select 1 from public.policy_review_answers n where n.supersedes = a.id);
  if not found then raise exception 'policy_answer_not_found'; end if;
  if v_head.action = 'revocation' then raise exception 'policy_answer_already_revoked'; end if;
  insert into public.policy_review_answers (shop_key, product_shopify_id, question_id, question_version, action, supersedes, answered_by)
  values (v_shop, p_product, p_question_id, v_head.question_version, 'revocation', v_head.id, p_actor)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'supersedes', v_head.id);
end;
$$;

-- from 0067
create or replace function public.policy_record_authorisation(p_workspace uuid, p_actor text, p_record jsonb, p_supersedes uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  r jsonb := p_record;
  v_products text[];
  v_id uuid;
begin
  perform public.lock_policy_writer(p_workspace, p_actor, v_shop); -- (0071)
  if jsonb_typeof(r) is distinct from 'object' then raise exception 'policy_authorisation_invalid'; end if;
  if r ->> 'state' = 'verified' then raise exception 'policy_authorisation_verified_not_accepted_v1'; end if;
  if p_supersedes is not null then
    perform pg_advisory_xact_lock(hashtextextended(format('policy_authorisation:%s', p_supersedes), 0));
    if not exists (select 1 from public.policy_authorisation_records where id = p_supersedes and shop_key = v_shop) then
      raise exception 'policy_authorisation_not_found';
    end if;
    -- A correction, renewal or revocation stays with the requirement it records.
    if not exists (select 1 from public.policy_authorisation_records
                    where id = p_supersedes and requirement_type is not distinct from r ->> 'requirement_type') then
      raise exception 'policy_authorisation_mismatch';
    end if;
    if exists (select 1 from public.policy_authorisation_records where supersedes = p_supersedes) then
      raise exception 'policy_authorisation_already_superseded';
    end if;
  end if;
  v_products := coalesce(array(select jsonb_array_elements_text(r -> 'product_scope')), '{}');
  if exists (select 1 from unnest(v_products) p
              where p ~ '^[0-9]{1,19}$' and not exists (select 1 from public.products where shop_key = v_shop and shopify_id = p::bigint)) then
    raise exception 'policy_product_not_found';
  end if;
  if r ->> 'holder_type' = 'product' and not (coalesce(r ->> 'holder_reference', '') ~ '^[0-9]{1,19}$'
       and exists (select 1 from public.products where shop_key = v_shop and shopify_id = (r ->> 'holder_reference')::bigint)) then
    raise exception 'policy_product_not_found';
  end if;

  insert into public.policy_authorisation_records (shop_key, supersedes, requirement_type, issuer, holder_type, holder_reference,
      activity_scope, product_scope, jurisdiction_scope, campaign_scope, reference, valid_from, valid_until, state, recorded_by)
  values (v_shop, p_supersedes, r ->> 'requirement_type', r ->> 'issuer', r ->> 'holder_type', r ->> 'holder_reference',
      coalesce(array(select jsonb_array_elements_text(r -> 'activity_scope')), '{}'), v_products,
      coalesce(array(select jsonb_array_elements_text(r -> 'jurisdiction_scope')), '{}'),
      case when jsonb_typeof(r -> 'campaign_scope') in ('null') or r -> 'campaign_scope' is null then null else r -> 'campaign_scope' end,
      r ->> 'reference', (r ->> 'valid_from')::timestamptz, (r ->> 'valid_until')::timestamptz, r ->> 'state', p_actor)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'supersedes', p_supersedes);
end;
$$;

-- ── Erasures ──────────────────────────────────────────────────────────────────

-- from 0067
create or replace function public.erase_policy_shop_records(p_shop_key integer)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_count integer := 0;
  v_rows integer;
begin
  if p_shop_key is null then raise exception 'policy_erasure_scope'; end if;
  perform public.lock_policy_inputs(array[p_shop_key]); -- (0071)
  if not exists (select 1 from public.product_policy_assessments where shop_key = p_shop_key)
     and not exists (select 1 from public.policy_evidence_extensions where shop_key = p_shop_key)
     and not exists (select 1 from public.policy_review_answers where shop_key = p_shop_key)
     and not exists (select 1 from public.policy_authorisation_records where shop_key = p_shop_key) then
    return 0;
  end if;
  if not exists (
       select 1 from public.compliance_requests r join public.shops s on s.myshopify_domain = public.normalize_shop_host(r.shop_domain)
        where s.shop_key = p_shop_key and r.topic = 'shop/redact' and r.status <> 'completed')
     and not exists (
       select 1 from public.workspace_deletions d
         join public.shop_bindings b on b.workspace_id = d.workspace_id and b.released_at is null
         join public.shops s on s.id = b.shop_id
        where s.shop_key = p_shop_key and d.status <> 'completed') then
    raise exception 'policy_erasure_without_compliance_deletion';
  end if;

  perform set_config('omnitarget.evidence_package_erasure', 'shop:' || p_shop_key::text, true);
  -- Assessments name extensions, so they go first.
  delete from public.product_policy_assessments where shop_key = p_shop_key;
  get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  delete from public.policy_evidence_extensions where shop_key = p_shop_key;
  get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  delete from public.policy_review_answers where shop_key = p_shop_key;
  get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  delete from public.policy_authorisation_records where shop_key = p_shop_key;
  get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  perform set_config('omnitarget.evidence_package_erasure', '', true);
  return v_count;
end;
$$;

-- from 0070a
create or replace function public.erase_brief_evidence_packages(p_workspace uuid, p_shop_key integer)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_scope text;
  v_count integer;
begin
  if (p_workspace is null) = (p_shop_key is null) then raise exception 'evidence_erasure_scope'; end if;
  -- Every shop whose packages this erases (0071).
  perform public.lock_policy_inputs(
    array(select shop_key from public.brief_evidence_packages where workspace_id = p_workspace or shop_key = p_shop_key) || p_shop_key);
  if p_workspace is not null then
    if not exists (select 1 from public.brief_evidence_packages where workspace_id = p_workspace) then return 0; end if;
    if not exists (select 1 from public.workspace_deletions where workspace_id = p_workspace and status <> 'completed') then
      raise exception 'evidence_erasure_without_compliance_deletion';
    end if;
    v_scope := 'workspace:' || p_workspace::text;
  else
    if not exists (select 1 from public.brief_evidence_packages where shop_key = p_shop_key) then return 0; end if;
    if not exists (
         select 1 from public.compliance_requests r join public.shops s on s.myshopify_domain = public.normalize_shop_host(r.shop_domain)
          where s.shop_key = p_shop_key and r.topic = 'shop/redact' and r.status <> 'completed')
       and not exists (
         select 1 from public.workspace_deletions d
           join public.shop_bindings b on b.workspace_id = d.workspace_id and b.released_at is null
           join public.shops s on s.id = b.shop_id
          where s.shop_key = p_shop_key and d.status <> 'completed') then
      raise exception 'evidence_erasure_without_compliance_deletion';
    end if;
    v_scope := 'shop:' || p_shop_key::text;
  end if;

  perform set_config('omnitarget.evidence_package_erasure', v_scope, true);
  -- By their key: a workspace's erasure and a shop's can name the same packages (0070a).
  perform 1 from public.brief_evidence_packages
    where workspace_id = p_workspace or shop_key = p_shop_key order by sha256 for update;
  if p_workspace is not null then
    delete from public.brief_evidence_packages where workspace_id = p_workspace;
  else
    delete from public.brief_evidence_packages where shop_key = p_shop_key;
  end if;
  get diagnostics v_count = row_count;
  perform set_config('omnitarget.evidence_package_erasure', '', true);
  return v_count;
end;
$$;

-- from 0070a
create or replace function public.delete_shop_synced_data(p_domain text)
returns void language plpgsql set search_path = public, pg_temp as $$
declare
  v_domain text := public.normalize_shop_host(p_domain);
  v_key integer;
begin
  if v_domain is null then return; end if;
  select shop_key into v_key from public.shops where myshopify_domain = v_domain;
  -- The shop's sync events by ID, as finish_sync_events takes them (0070a).
  perform 1 from public.webhook_events
    where shop_domain = v_domain or (v_key is not null and shop_key = v_key) order by id for update;
  delete from public.webhook_events where shop_domain = v_domain or (v_key is not null and shop_key = v_key);
  if v_key is null then return; end if;
  perform public.lock_policy_inputs(array[v_key]); -- (0071)
  perform public.erase_brief_evidence_packages(null, v_key);
  perform public.erase_policy_shop_records(v_key);
  delete from public.product_monthly_metrics where shop_key = v_key;
  delete from public.store_monthly_metrics where shop_key = v_key;
  delete from public.cohort_monthly_outcomes where shop_key = v_key;
  delete from public.product_monthly_adjustments where shop_key = v_key;
  delete from public.store_monthly_adjustments where shop_key = v_key;
  delete from public.history_arrivals where shop_key = v_key;
  delete from public.shop_insights where shop_key = v_key;
  delete from public.product_metrics where shop_key = v_key;
  delete from public.store_metrics where shop_key = v_key;
  delete from public.sync_checkpoints where shop_key = v_key;
  delete from public.sync_runs where shop_key = v_key;
  delete from public.return_line_items where shop_key = v_key;
  delete from public.returns where shop_key = v_key;
  delete from public.refund_line_items where shop_key = v_key;
  delete from public.refunds where shop_key = v_key;
  delete from public.order_line_items where shop_key = v_key;
  delete from public.orders where shop_key = v_key;
  delete from public.customers where shop_key = v_key;
  delete from public.inventory_levels where shop_key = v_key;
  delete from public.inventory_locations where shop_key = v_key;
  delete from public.product_variants where shop_key = v_key;
  delete from public.products where shop_key = v_key;
  delete from public.metafields where shop_key = v_key;
  delete from public.metafield_definitions where shop_key = v_key;
  delete from public.metaobjects where shop_key = v_key;
  delete from public.metaobject_definitions where shop_key = v_key;
  delete from public.shop_settings where shop_key = v_key;
  delete from public.shop_context where shop_key = v_key;
  delete from public.shop_access where shop_key = v_key;
  delete from public.product_assessments where shop_key = v_key;
  delete from public.ad_campaign_evaluations where shop_key = v_key;
  delete from public.ad_campaign_reviews where shop_key = v_key;
  delete from public.ad_campaign_results where shop_key = v_key;
  delete from public.ad_campaigns where shop_key = v_key;
  delete from public.product_recommendations where shop_key = v_key;
  delete from public.economics_runs where shop_key = v_key;
  delete from public.merchant_economics_inputs where shop_key = v_key;
  delete from public.product_interests where shop_key = v_key;
  delete from public.product_interest_research where shop_key = v_key;
  -- Last: deleting orders and return lines above marks their months again.
  delete from public.summary_dirty_months where shop_key = v_key;
end;
$$;

-- from 0024
create or replace function public.process_unbound_shop_redact(p_request uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_request public.compliance_requests%rowtype;
  v_remaining integer;
  v_shop public.shops%rowtype;
begin
  select * into v_request from public.compliance_requests where id = p_request and topic = 'shop/redact' for update;
  if not found then raise exception 'compliance_request_not_found'; end if;
  if v_request.status = 'completed' then return jsonb_build_object('outcome', 'completed'); end if;
  if v_request.workspace_id is not null then return jsonb_build_object('outcome', 'has_workspace'); end if;
  -- The request names no workspace, but the shop can have one by now. The shop, its workspace, then its policy inputs, as
  -- the workspace's deletion takes them, before any row is deleted (0071).
  select * into v_shop from public.shops where myshopify_domain = public.normalize_shop_host(v_request.shop_domain) for no key update;
  if found then
    perform 1 from public.workspaces
      where id = (select workspace_id from public.shop_bindings where shop_id = v_shop.id and released_at is null) for update;
    perform public.lock_policy_inputs(array[v_shop.shop_key]);
  end if;
  perform public.redact_shop_data(v_request.shop_domain);
  perform public.delete_shop_synced_data(v_request.shop_domain);
  select count(*) + public.shop_synced_row_count(v_request.shop_domain) into v_remaining from public.user_integrations
   where v_request.shop_domain in (public.normalize_shop_host(shop_domain), public.normalize_shop_host(shopify_store_url));
  if v_remaining > 0 then
    update public.compliance_requests set status = 'processing' where id = p_request;
    return jsonb_build_object('outcome', 'failed', 'remaining', v_remaining);
  end if;
  update public.compliance_requests set status = 'completed', completed_at = now(), resolution = 'legacy_shop_data_deleted' where id = p_request;
  return jsonb_build_object('outcome', 'completed');
end;
$$;

-- from 0070a
create or replace function public.process_workspace_deletion(p_deletion uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_deletion public.workspace_deletions%rowtype;
  v_ws public.workspaces%rowtype;
  v_shop uuid;
  v_domain text;
  v_remaining jsonb;
  v_locked_shop uuid;
begin
  select * into v_deletion from public.workspace_deletions where id = p_deletion for update;
  if not found then raise exception 'deletion_not_found'; end if;
  if v_deletion.status = 'completed' then return jsonb_build_object('outcome', 'completed', 'workspace_id', v_deletion.workspace_id); end if;
  update public.workspace_deletions set attempts = attempts + 1, started_at = coalesce(started_at, now()) where id = p_deletion;

  -- The shop before the workspace, as an install takes them (0071).
  v_locked_shop := public.current_shop_of(v_deletion.workspace_id);
  perform 1 from public.shops where id = v_locked_shop for no key update;
  select * into v_ws from public.workspaces where id = v_deletion.workspace_id for update;
  select s.id, s.myshopify_domain into v_shop, v_domain from public.shop_bindings b join public.shops s on s.id = b.shop_id
   where b.workspace_id = v_ws.id and b.released_at is null;
  if v_shop is distinct from v_locked_shop then raise exception 'workspace_binding_changed'; end if; -- retried by the deletion job

  begin
    -- The policy inputs of every shop this erases, before any row is deleted (0071).
    perform public.lock_policy_inputs(
      array(select shop_key from public.brief_evidence_packages where workspace_id = v_ws.id)
      || (select shop_key from public.shops where id = v_shop));
    -- The workspace's packages and the shop's together: the two erasures below each take a part of them (0070a).
    perform 1 from public.brief_evidence_packages
      where workspace_id = v_ws.id or shop_key = (select shop_key from public.shops where id = v_shop) order by sha256 for update;
    if v_domain is not null then
      perform public.redact_shop_data(v_domain);
      perform public.delete_shop_synced_data(v_domain);
    end if;
    delete from public.campaign_brief_versions where campaign_id in (select id from public.campaigns where workspace_id = v_ws.id);
    delete from public.campaigns where workspace_id = v_ws.id;
    perform public.erase_brief_evidence_packages(v_ws.id, null);

    v_remaining := jsonb_build_object(
      'integration_rows_naming_shop', (select count(*) from public.user_integrations
         where v_domain is not null and v_domain in (public.normalize_shop_host(shop_domain), public.normalize_shop_host(shopify_store_url))),
      'workspace_campaigns', (select count(*) from public.campaigns where workspace_id = v_ws.id),
      'evidence_packages', (select count(*) from public.brief_evidence_packages where workspace_id = v_ws.id),
      'capi_events', (select count(*) from public.capi_events where v_domain is not null and shop_domain = v_domain),
      'webhook_deliveries', (select count(*) from public.webhook_deliveries where v_domain is not null and shop_domain = v_domain),
      'shop_synced_rows', public.shop_synced_row_count(v_domain));
    if exists (select 1 from jsonb_each_text(v_remaining) where value::int > 0) then
      raise exception 'deletion_verification_failed';
    end if;
  exception when others then
    update public.workspace_deletions set status = 'failed', last_error = sqlerrm, verification = v_remaining where id = p_deletion;
    return jsonb_build_object('outcome', 'failed', 'error', sqlerrm, 'workspace_id', v_ws.id);
  end;

  update public.shop_bindings set released_at = now(), release_reason = 'deletion_completed'
   where workspace_id = v_ws.id and released_at is null;
  update public.workspaces set status = 'deleted', status_changed_at = now(), deleted_at = now() where id = v_ws.id;
  update public.workspace_deletions set status = 'completed', completed_at = now(), verification = v_remaining, last_error = null where id = p_deletion;
  update public.compliance_requests set status = 'completed', completed_at = now(), resolution = 'shop_data_deleted'
   where workspace_id = v_ws.id and status <> 'completed';
  perform public.log_workspace_event(v_ws.id, v_shop, 'deletion_verified', null, 'system', null, v_remaining);
  perform public.log_workspace_event(v_ws.id, v_shop, 'deleted', null, 'system', null, '{}'::jsonb);
  return jsonb_build_object('outcome', 'completed', 'workspace_id', v_ws.id, 'verification', v_remaining);
end;
$$;

-- ── Reconnect and shop update ─────────────────────────────────────────────────

-- from 0018
create or replace function public.bind_shop_for_install(
  p_shopify_shop_id bigint, p_domain text, p_actor text, p_selected_workspace uuid default null, p_shop_name text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_domain text := public.myshopify_domain_or_null(p_domain);
  v_shop public.shops%rowtype;
  v_binding public.shop_bindings%rowtype;
  v_ws public.workspaces%rowtype;
  v_claim public.legacy_shop_claims%rowtype;
  v_claims integer;
  v_target uuid;
  v_created boolean := false;
begin
  if p_shopify_shop_id is null or p_shopify_shop_id <= 0 or v_domain is null or coalesce(btrim(p_actor), '') = '' then
    return jsonb_build_object('outcome', 'rejected_invalid_identity');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('omnitarget:shop:' || p_shopify_shop_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('omnitarget:domain:' || v_domain, 0));

  if exists (select 1 from public.shops where myshopify_domain = v_domain and shopify_shop_id <> p_shopify_shop_id) then
    perform public.log_workspace_event(null, null, 'connect_rejected', p_actor, 'oauth', null,
      jsonb_build_object('reason', 'domain_belongs_to_another_shop', 'domain', v_domain));
    return jsonb_build_object('outcome', 'rejected_identity_conflict');
  end if;

  select * into v_shop from public.shops where shopify_shop_id = p_shopify_shop_id for no key update; -- (0071)
  if not found then
    insert into public.shops (shopify_shop_id, myshopify_domain, name) values (p_shopify_shop_id, v_domain, p_shop_name)
    returning * into v_shop;
  elsif v_shop.myshopify_domain <> v_domain then
    update public.shops set myshopify_domain = v_domain, domain_changed_at = now(), updated_at = now()
     where id = v_shop.id returning * into v_shop;
  end if;

  if public.shop_has_open_redaction(p_shopify_shop_id, v_domain) then
    perform public.log_workspace_event(null, v_shop.id, 'connect_rejected', p_actor, 'oauth', null,
      jsonb_build_object('reason', 'redaction_in_progress'));
    return jsonb_build_object('outcome', 'rejected_deletion_in_progress', 'shop_id', v_shop.id);
  end if;

  select * into v_binding from public.shop_bindings where shop_id = v_shop.id and released_at is null for update;
  if found then
    select * into v_ws from public.workspaces where id = v_binding.workspace_id for update;
    if v_ws.owner_clerk_user_id <> p_actor then
      perform public.log_workspace_event(v_ws.id, v_shop.id, 'connect_rejected', p_actor, 'oauth', null,
        jsonb_build_object('reason', 'bound_to_another_workspace'));
      return jsonb_build_object('outcome', 'rejected_other_owner', 'shop_id', v_shop.id);
    end if;
    if v_ws.status = 'deletion_processing' then
      return jsonb_build_object('outcome', 'rejected_deletion_in_progress', 'shop_id', v_shop.id);
    end if;
    if v_ws.status = 'active' then
      update public.workspaces set last_connected_at = now() where id = v_ws.id;
      return jsonb_build_object('outcome', 'already_bound', 'workspace_id', v_ws.id, 'shop_id', v_shop.id);
    end if;
    update public.workspaces
       set status = 'active', status_changed_at = now(), last_connected_at = now(),
           deletion_requested_at = null, recovery_ends_at = null
     where id = v_ws.id;
    perform public.log_workspace_event(v_ws.id, v_shop.id, case when v_ws.status = 'pending_deletion' then 'restored' else 'reconnected' end,
      p_actor, 'oauth', null, jsonb_build_object('previous_status', v_ws.status));
    return jsonb_build_object('outcome', case when v_ws.status = 'pending_deletion' then 'restored' else 'reconnected' end,
      'workspace_id', v_ws.id, 'shop_id', v_shop.id);
  end if;

  -- No current binding. A pending legacy claim decides who may bind.
  select count(*) into v_claims from public.legacy_shop_claims where claimed_domain = v_domain and status in ('provisional', 'contested');
  if v_claims > 0 then
    if v_claims > 1 or exists (select 1 from public.legacy_shop_claims where claimed_domain = v_domain and status = 'contested') then
      perform public.log_workspace_event(null, v_shop.id, 'connect_rejected', p_actor, 'oauth', null,
        jsonb_build_object('reason', 'legacy_claim_under_review'));
      return jsonb_build_object('outcome', 'rejected_legacy_claim_under_review', 'shop_id', v_shop.id);
    end if;
    select * into v_claim from public.legacy_shop_claims where claimed_domain = v_domain and status = 'provisional' for update;
    if v_claim.clerk_user_id <> p_actor then
      perform public.log_workspace_event(null, v_shop.id, 'connect_rejected', p_actor, 'oauth', null,
        jsonb_build_object('reason', 'legacy_claim_by_another_account'));
      return jsonb_build_object('outcome', 'rejected_legacy_claim', 'shop_id', v_shop.id);
    end if;
    v_target := v_claim.workspace_id;
  end if;

  -- An explicitly chosen workspace must be the actor's, active and unbound.
  if v_target is null and p_selected_workspace is not null then
    select * into v_ws from public.workspaces where id = p_selected_workspace for update;
    if not found or v_ws.owner_clerk_user_id <> p_actor or v_ws.status <> 'active'
       or exists (select 1 from public.shop_bindings where workspace_id = v_ws.id and released_at is null) then
      return jsonb_build_object('outcome', 'rejected_workspace_ineligible', 'shop_id', v_shop.id);
    end if;
    v_target := v_ws.id;
  end if;

  if v_target is null then
    insert into public.workspaces (owner_clerk_user_id, last_connected_at) values (p_actor, now()) returning id into v_target;
    v_created := true;
    perform public.log_workspace_event(v_target, v_shop.id, 'provisioned', p_actor, 'oauth', null, '{}'::jsonb);
  end if;

  insert into public.shop_bindings (shop_id, workspace_id, bound_by_clerk_user_id) values (v_shop.id, v_target, p_actor);
  update public.workspaces set status = 'active', status_changed_at = now(), last_connected_at = now() where id = v_target;
  if v_claim.id is not null then
    update public.legacy_shop_claims set status = 'confirmed', shop_id = v_shop.id, confirmed_at = now() where id = v_claim.id;
    perform public.log_workspace_event(v_target, v_shop.id, 'legacy_claim_confirmed', p_actor, 'oauth', null,
      jsonb_build_object('claim_id', v_claim.id));
  end if;
  perform public.log_workspace_event(v_target, v_shop.id, 'connected', p_actor, 'oauth', null, '{}'::jsonb);
  return jsonb_build_object('outcome', case when v_created then 'bound_new_workspace' else 'bound_existing_workspace' end,
    'workspace_id', v_target, 'shop_id', v_shop.id);
end;
$$;

-- from 0019
create or replace function public.record_shop_update(p_shopify_shop_id bigint, p_domain text, p_name text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_domain text := public.myshopify_domain_or_null(p_domain);
  v_shop public.shops%rowtype;
  v_workspace uuid;
begin
  if p_shopify_shop_id is null or p_shopify_shop_id <= 0 or v_domain is null then
    return jsonb_build_object('outcome', 'ignored');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('omnitarget:shop:' || p_shopify_shop_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('omnitarget:domain:' || v_domain, 0));
  select * into v_shop from public.shops where shopify_shop_id = p_shopify_shop_id for no key update; -- (0071)
  if not found then return jsonb_build_object('outcome', 'unknown_shop'); end if;
  select workspace_id into v_workspace from public.shop_bindings where shop_id = v_shop.id and released_at is null;

  if v_shop.myshopify_domain = v_domain then
    if p_name is not null and p_name is distinct from v_shop.name then
      update public.shops set name = p_name, updated_at = now() where id = v_shop.id;
    end if;
    return jsonb_build_object('outcome', 'unchanged');
  end if;
  if exists (select 1 from public.shops where myshopify_domain = v_domain and id <> v_shop.id) then
    perform public.log_workspace_event(v_workspace, v_shop.id, 'shop_domain_conflict', null, 'webhook', null,
      jsonb_build_object('domain', v_domain));
    return jsonb_build_object('outcome', 'conflict');
  end if;
  update public.shops
     set myshopify_domain = v_domain, domain_changed_at = now(), updated_at = now(), name = coalesce(p_name, name)
   where id = v_shop.id;
  perform public.log_workspace_event(v_workspace, v_shop.id, 'shop_domain_changed', null, 'webhook', null,
    jsonb_build_object('from', v_shop.myshopify_domain, 'to', v_domain));
  return jsonb_build_object('outcome', 'domain_updated');
end;
$$;

-- The same name, so an error on it reads the same.
alter table public.shops drop constraint shops_myshopify_domain_key;
create unique index shops_myshopify_domain_key on public.shops (myshopify_domain) where myshopify_domain is not null;
