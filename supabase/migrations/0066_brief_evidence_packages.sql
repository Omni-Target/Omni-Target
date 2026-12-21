-- 0066: product identity and the immutable evidence package (Phase 6, task 4; AI-02, F1-F4, F10; D1, D2, D10, I1).
--
-- A brief is generated from an evidence package the server builds from the Shopify mirror for one product of the
-- signed-in workspace (src/modules/briefs/evidence-package). The package is stored once, as canonical JSON keyed by its
-- SHA-256, and every brief version made from it names it.
--
--  - brief_evidence_packages: append-only. A trigger rejects UPDATE, TRUNCATE and DELETE. The one exception is
--    compliance deletion (shop/redact, and the workspace deletion it starts): erase_brief_evidence_packages, which no
--    application role may call, deletes one workspace's or one shop's packages while such a deletion is open, and only
--    those rows. There is no other way to remove or change a package.
--  - campaign_brief_versions.evidence_package_sha256: the package a version was generated from. Null for briefs made
--    before this task (legacy briefs stay readable and regenerate by name). Once set it never changes, except that
--    compliance deletion of the package clears it.
--  - brief_evidence_source: resolves the browser's Shopify product ID on the server, inside the actor's own active
--    workspace and its bound shop, and returns the mirror rows the package is built from. An unknown product, or one
--    from another workspace or shop, gives null (the route answers product_not_found before any model call).
--  - commit_brief_generation: gains p_evidence (default null). It stores the package and links the version in the same
--    transaction as the debit; a regeneration keeps the original brief's product and its kind (package or legacy).
--  - Compliance deletion covers the new table: delete_shop_synced_data and shop_synced_row_count (as 0064, plus the
--    packages) and process_workspace_deletion (as 0024, plus the packages and their verification).
--
-- Account deletion is unchanged: delete_user_data (0016) still deletes the user's campaigns and versions. A package
-- holds no user ID and no text the user typed (the merchant's own description is recorded by fingerprint only), so
-- nothing of the deleted account remains in it; it is the shop's catalogue evidence and goes with the shop's data.
--
-- Additive: one new table and one nullable column; existing rows are untouched.

-- ── Packages ─────────────────────────────────────────────────────────────────

create table public.brief_evidence_packages (
  sha256              text primary key check (sha256 ~ '^[0-9a-f]{64}$'),
  workspace_id        uuid not null references public.workspaces (id),
  shop_key            integer not null references public.shops (shop_key),
  product_shopify_id  bigint not null check (product_shopify_id > 0),
  schema_version      smallint not null check (schema_version > 0),
  captured_at         timestamptz not null,
  canonical           text not null check (octet_length(canonical) <= 4194304),
  created_at          timestamptz not null default now(),
  -- The key is the hash of the stored text, so a stored package cannot differ from the one that was hashed.
  constraint brief_evidence_packages_hash check (sha256 = encode(sha256(convert_to(canonical, 'UTF8')), 'hex')),
  -- The columns repeat the package's own identity; they cannot disagree with it.
  constraint brief_evidence_packages_identity check (
    jsonb_typeof(canonical::jsonb) = 'object'
    and (canonical::jsonb ->> 'schema_version')::smallint = schema_version
    and canonical::jsonb #>> '{workspace,id}' = workspace_id::text
    and (canonical::jsonb #>> '{shop,shop_key}')::integer = shop_key
    and (canonical::jsonb #>> '{product,shopify_id}')::bigint = product_shopify_id)
);
create index brief_evidence_packages_workspace_idx on public.brief_evidence_packages (workspace_id, captured_at);
create index brief_evidence_packages_shop_idx on public.brief_evidence_packages (shop_key, product_shopify_id);

alter table public.brief_evidence_packages enable row level security;
revoke all on table public.brief_evidence_packages from public, anon, authenticated, service_role;
-- Read for re-validation and regeneration. Written only by commit_brief_generation and, since 0070, store_evidence_package.
grant select on table public.brief_evidence_packages to service_role;

comment on table public.brief_evidence_packages is
  'Immutable evidence packages (Phase 6, task 4): canonical JSON keyed by its SHA-256. Deleted only by compliance deletion.';

-- UPDATE is never allowed. DELETE only inside erase_brief_evidence_packages, for the scope it names.
create or replace function public.guard_brief_evidence_package()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  v_scope text := coalesce(current_setting('omnitarget.evidence_package_erasure', true), '');
begin
  if tg_op = 'DELETE' and (v_scope = 'workspace:' || old.workspace_id::text or v_scope = 'shop:' || old.shop_key::text) then
    return old;
  end if;
  raise exception 'append_only_table: %', tg_table_name;
end;
$$;
create trigger brief_evidence_packages_append_only before update or delete on public.brief_evidence_packages
  for each row execute function public.guard_brief_evidence_package();
create trigger brief_evidence_packages_no_truncate before truncate on public.brief_evidence_packages
  for each statement execute function public.reject_row_mutation();

-- Compliance deletion of packages: one workspace's (a workspace deletion in progress) or one shop's (an open
-- shop/redact request, or a deletion in progress of the workspace bound to it). Internal: no application role may call it.
create or replace function public.erase_brief_evidence_packages(p_workspace uuid, p_shop_key integer)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_scope text;
  v_count integer;
begin
  if (p_workspace is null) = (p_shop_key is null) then raise exception 'evidence_erasure_scope'; end if;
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

-- ── Brief versions name their package ────────────────────────────────────────

alter table public.campaign_brief_versions
  add column evidence_package_sha256 text references public.brief_evidence_packages (sha256) on delete set null;
create index campaign_brief_versions_evidence_idx on public.campaign_brief_versions (evidence_package_sha256)
  where evidence_package_sha256 is not null;
comment on column public.campaign_brief_versions.evidence_package_sha256 is
  'The evidence package this version was generated from (Phase 6, task 4). Null for legacy briefs.';

-- A version's package is fixed when the version is written. Only compliance deletion of the package clears it.
create or replace function public.guard_version_evidence_link()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.evidence_package_sha256 is not distinct from old.evidence_package_sha256 then return new; end if;
  if new.evidence_package_sha256 is null and coalesce(current_setting('omnitarget.evidence_package_erasure', true), '') <> '' then
    return new;
  end if;
  raise exception 'evidence_package_link_immutable';
end;
$$;
create trigger campaign_brief_versions_evidence_link before update on public.campaign_brief_versions
  for each row execute function public.guard_version_evidence_link();

-- ── Server-side product resolution ───────────────────────────────────────────

-- The mirror rows one brief's package is built from: the actor's own active workspace, its bound shop, and that shop's
-- product. Null when any of them is missing, so another workspace's or shop's product is indistinguishable from an
-- unknown one. Values only; the package builder sorts, bounds and classifies them.
create or replace function public.brief_evidence_source(p_workspace uuid, p_actor text, p_product bigint)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_shop public.shops%rowtype;
  v_product jsonb;
  v_variants bigint[];
begin
  if p_workspace is null or p_actor is null or p_product is null or p_product <= 0 then return null; end if;
  select s.* into v_shop
    from public.workspaces w
    join public.shop_bindings b on b.workspace_id = w.id and b.released_at is null
    join public.shops s on s.id = b.shop_id
   where w.id = p_workspace and w.owner_clerk_user_id = p_actor and w.status = 'active';
  if not found then return null; end if;

  select jsonb_build_object(
      'shopify_id', p.shopify_id, 'title', p.title, 'handle', p.handle, 'status', p.status, 'product_type', p.product_type,
      'vendor', p.vendor, 'category', p.category, 'category_id', p.category_id, 'tags', to_jsonb(p.tags),
      'description_excerpt', p.description_excerpt, 'description_truncated', p.description_truncated, 'is_gift_card', p.is_gift_card,
      'published_at', p.published_at, 'shopify_created_at', p.shopify_created_at, 'shopify_updated_at', p.shopify_updated_at,
      'synced_at', p.synced_at, 'fields_version', p.fields_version, 'online_store_url', p.online_store_url)
    into v_product
    from public.products p
   where p.shop_key = v_shop.shop_key and p.shopify_id = p_product;
  if v_product is null then return null; end if;

  select coalesce(array_agg(v.shopify_id), '{}') into v_variants
    from public.product_variants v where v.shop_key = v_shop.shop_key and v.product_shopify_id = p_product;

  return jsonb_build_object(
    'workspace_id', p_workspace,
    'shop', jsonb_build_object('shop_key', v_shop.shop_key, 'shopify_shop_id', v_shop.shopify_shop_id, 'myshopify_domain', v_shop.myshopify_domain),
    'product', v_product,
    -- No stock counts or costs: copy may not state stock, and economics reaches the brief only through its recorded run.
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
          'shopify_id', v.shopify_id, 'title', v.title, 'position', v.position, 'selected_options', v.selected_options,
          'price', v.price::text, 'compare_at_price', v.compare_at_price::text, 'available_for_sale', v.available_for_sale,
          'country_of_origin', v.country_of_origin, 'province_of_origin', v.province_of_origin,
          'shopify_updated_at', v.shopify_updated_at, 'synced_at', v.synced_at) order by v.shopify_id)
        from public.product_variants v where v.shop_key = v_shop.shop_key and v.product_shopify_id = p_product), '[]'::jsonb),
    'metafields', coalesce((
      select jsonb_agg(jsonb_build_object(
          'owner_type', m.owner_type, 'owner_shopify_id', m.owner_shopify_id, 'namespace', m.namespace, 'key', m.key, 'type', m.type,
          'value', m.value_excerpt, 'value_truncated', m.value_truncated, 'shopify_updated_at', m.shopify_updated_at, 'synced_at', m.synced_at)
          order by m.owner_type, m.owner_shopify_id, m.namespace, m.key)
        from public.metafields m
       where m.shop_key = v_shop.shop_key
         and ((m.owner_type = 'product' and m.owner_shopify_id = p_product) or (m.owner_type = 'variant' and m.owner_shopify_id = any (v_variants)))), '[]'::jsonb),
    'metaobjects', coalesce((
      select jsonb_agg(jsonb_build_object(
          'shopify_id', o.shopify_id, 'type', o.type, 'display_name', o.display_name, 'fields', o.fields,
          'shopify_updated_at', o.shopify_updated_at, 'synced_at', o.synced_at) order by o.shopify_id)
        from public.metaobjects o
       where o.shop_key = v_shop.shop_key
         and o.shopify_id in (
           select (regexp_matches(m.value_excerpt, 'gid://shopify/Metaobject/([0-9]{1,18})', 'g'))[1]::bigint
             from public.metafields m
            where m.shop_key = v_shop.shop_key and m.value_excerpt is not null
              and ((m.owner_type = 'product' and m.owner_shopify_id = p_product) or (m.owner_type = 'variant' and m.owner_shopify_id = any (v_variants))))), '[]'::jsonb),
    'settings', (
      select jsonb_build_object('country_code', st.country_code, 'currency', st.currency, 'policies', st.policies,
          'shopify_updated_at', st.shopify_updated_at, 'synced_at', st.synced_at)
        from public.shop_settings st where st.shop_key = v_shop.shop_key),
    'context', (
      select jsonb_build_object('fields_version', c.fields_version, 'discounts', c.discounts, 'marketing', c.marketing, 'synced_at', c.synced_at)
        from public.shop_context c where c.shop_key = v_shop.shop_key),
    -- Code-only: the other products' titles, for the exclusion checks. 5,001 marks a list cut at 5,000.
    'sibling_titles', coalesce((
      select jsonb_agg(t.title order by t.title)
        from (select distinct x.title from public.products x
               where x.shop_key = v_shop.shop_key and x.shopify_id <> p_product
               order by x.title limit 5001) t), '[]'::jsonb));
end;
$$;

-- ── The commit stores the package and links the version ──────────────────────

drop function if exists public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb);

-- As 0021, plus p_evidence ({sha256, canonical}, or null for a legacy regeneration). The package must be the workspace's,
-- of its bound shop; it is stored (once per hash) and the version names it. A regeneration keeps the original brief's
-- kind: a brief made from a package regenerates only from a package of the same product, a legacy brief only by name.
create function public.commit_brief_generation(
  p_workspace uuid, p_user_id text, p_request_id uuid, p_request_hash text, p_campaign_id uuid,
  p_campaign jsonb, p_copy jsonb, p_context jsonb, p_response jsonb, p_evidence jsonb default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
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

  if p_evidence is not null then
    v_sha := p_evidence ->> 'sha256';
    v_canonical := p_evidence ->> 'canonical';
    if v_sha is null or v_canonical is null then raise exception 'evidence_package_invalid'; end if;
    v_package := v_canonical::jsonb;
    select s.shop_key into v_shop_key from public.shops s where s.id = public.current_shop_of(p_workspace);
    if v_package #>> '{workspace,id}' is distinct from p_workspace::text
       or v_shop_key is null or (v_package #>> '{shop,shop_key}')::integer is distinct from v_shop_key then
      raise exception 'evidence_package_scope';
    end if;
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
end;
$$;

-- ── Compliance deletion covers the packages ──────────────────────────────────

-- As 0064, with the shop's packages (compliance-only erasure) before its products.
create or replace function public.delete_shop_synced_data(p_domain text)
returns void language plpgsql set search_path = public, pg_temp as $$
declare
  v_domain text := public.normalize_shop_host(p_domain);
  v_key integer;
begin
  if v_domain is null then return; end if;
  select shop_key into v_key from public.shops where myshopify_domain = v_domain;
  delete from public.webhook_events where shop_domain = v_domain or (v_key is not null and shop_key = v_key);
  if v_key is null then return; end if;
  perform public.erase_brief_evidence_packages(null, v_key);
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

-- As 0064, counting the shop's packages too.
create or replace function public.shop_synced_row_count(p_domain text)
returns bigint language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_domain text := public.normalize_shop_host(p_domain);
  v_key integer;
  v_inbox bigint;
begin
  if v_domain is null then return 0; end if;
  select shop_key into v_key from public.shops where myshopify_domain = v_domain;
  select count(*) into v_inbox from public.webhook_events where shop_domain = v_domain or (v_key is not null and shop_key = v_key);
  if v_key is null then return v_inbox; end if;
  return v_inbox
       + (select count(*) from public.product_monthly_metrics where shop_key = v_key)
       + (select count(*) from public.store_monthly_metrics where shop_key = v_key)
       + (select count(*) from public.cohort_monthly_outcomes where shop_key = v_key)
       + (select count(*) from public.product_monthly_adjustments where shop_key = v_key)
       + (select count(*) from public.store_monthly_adjustments where shop_key = v_key)
       + (select count(*) from public.history_arrivals where shop_key = v_key)
       + (select count(*) from public.shop_insights where shop_key = v_key)
       + (select count(*) from public.summary_dirty_months where shop_key = v_key)
       + (select count(*) from public.product_metrics where shop_key = v_key)
       + (select count(*) from public.store_metrics where shop_key = v_key)
       + (select count(*) from public.sync_checkpoints where shop_key = v_key)
       + (select count(*) from public.sync_runs where shop_key = v_key)
       + (select count(*) from public.products where shop_key = v_key)
       + (select count(*) from public.product_variants where shop_key = v_key)
       + (select count(*) from public.inventory_locations where shop_key = v_key)
       + (select count(*) from public.inventory_levels where shop_key = v_key)
       + (select count(*) from public.customers where shop_key = v_key)
       + (select count(*) from public.orders where shop_key = v_key)
       + (select count(*) from public.order_line_items where shop_key = v_key)
       + (select count(*) from public.refunds where shop_key = v_key)
       + (select count(*) from public.refund_line_items where shop_key = v_key)
       + (select count(*) from public.returns where shop_key = v_key)
       + (select count(*) from public.return_line_items where shop_key = v_key)
       + (select count(*) from public.metafields where shop_key = v_key)
       + (select count(*) from public.metafield_definitions where shop_key = v_key)
       + (select count(*) from public.metaobject_definitions where shop_key = v_key)
       + (select count(*) from public.metaobjects where shop_key = v_key)
       + (select count(*) from public.shop_settings where shop_key = v_key)
       + (select count(*) from public.shop_context where shop_key = v_key)
       + (select count(*) from public.shop_access where shop_key = v_key)
       + (select count(*) from public.merchant_economics_inputs where shop_key = v_key)
       + (select count(*) from public.economics_runs where shop_key = v_key)
       + (select count(*) from public.product_recommendations where shop_key = v_key)
       + (select count(*) from public.ad_campaigns where shop_key = v_key)
       + (select count(*) from public.ad_campaign_results where shop_key = v_key)
       + (select count(*) from public.ad_campaign_reviews where shop_key = v_key)
       + (select count(*) from public.ad_campaign_evaluations where shop_key = v_key)
       + (select count(*) from public.product_interest_research where shop_key = v_key)
       + (select count(*) from public.product_interests where shop_key = v_key)
       + (select count(*) from public.product_assessments where shop_key = v_key)
       + (select count(*) from public.brief_evidence_packages where shop_key = v_key);
end;
$$;

-- As 0024, with the workspace's own packages erased after its versions, and counted in the verification.
create or replace function public.process_workspace_deletion(p_deletion uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_deletion public.workspace_deletions%rowtype;
  v_ws public.workspaces%rowtype;
  v_shop uuid;
  v_domain text;
  v_remaining jsonb;
begin
  select * into v_deletion from public.workspace_deletions where id = p_deletion for update;
  if not found then raise exception 'deletion_not_found'; end if;
  if v_deletion.status = 'completed' then return jsonb_build_object('outcome', 'completed', 'workspace_id', v_deletion.workspace_id); end if;
  update public.workspace_deletions set attempts = attempts + 1, started_at = coalesce(started_at, now()) where id = p_deletion;

  select * into v_ws from public.workspaces where id = v_deletion.workspace_id for update;
  select s.id, s.myshopify_domain into v_shop, v_domain from public.shop_bindings b join public.shops s on s.id = b.shop_id
   where b.workspace_id = v_ws.id and b.released_at is null;

  begin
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

-- ── Access ───────────────────────────────────────────────────────────────────

revoke all on function public.guard_brief_evidence_package(), public.guard_version_evidence_link(),
  public.erase_brief_evidence_packages(uuid, integer), public.brief_evidence_source(uuid, text, bigint),
  public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb),
  public.delete_shop_synced_data(text), public.shop_synced_row_count(text)
  from public, anon, authenticated, service_role;
grant execute on function public.brief_evidence_source(uuid, text, bigint),
  public.commit_brief_generation(uuid, text, uuid, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb)
  to service_role;
