-- 0063_product_interest_research: Meta interest research per product (Phase 5, task 7; architecture/phase-5-intelligence.md,
-- "Meta interests"). Omnitarget publishes nothing and spends nothing: interest search is read only.
--  - product_interest_evidence: what a product's interest seeds come from, all read from Shopify: its title, product type,
--    Shopify category path, product metafields (with referenced metaobjects resolved to their display names) and its lowest
--    variant price, plus the shop's median product price (the price tier is said only when both exist).
--  - product_interest_research: each research run for a product, with its rules version, the Meta API version, which token
--    was used (the merchant's connected Meta token or the app token), the inputs, Meta's answers as received, and the
--    output. A recomputation reads the stored answers and never calls Meta.
--  - product_interests: one row per term of a run: a verified interest (Meta's ID, name, path, topic, audience bounds,
--    disambiguation, the seed that found it, the API version and when Meta confirmed it), a term not found in Meta's
--    targeting options, a match rejected by a relevance guard, or a term that could not be checked.
-- Both tables are written only by record_product_interest_research, read by the service role, and deleted with the shop.

create or replace function public.product_interest_evidence(p_shop_key integer, p_product_ids bigint[])
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with wanted as (
    select p.shopify_id, p.title, p.product_type, p.vendor, p.category, p.status, p.is_gift_card
      from unnest((coalesce(p_product_ids, '{}'))[1:200]) as x(id)
      join public.products p on p.shop_key = p_shop_key and p.shopify_id = x.id
  ),
  lowest as (
    select v.product_shopify_id, min(v.price) as price
      from public.product_variants v
     where v.shop_key = p_shop_key and v.price > 0
     group by v.product_shopify_id
  ),
  store as (
    select percentile_cont(0.5) within group (order by l.price) as median
      from lowest l
      join public.products p on p.shop_key = p_shop_key and p.shopify_id = l.product_shopify_id
     where p.status = 'active' and not coalesce(p.is_gift_card, false)
  ),
  fields as (
    select m.*, d.name as definition_name,
           row_number() over (partition by m.owner_shopify_id order by m.namespace, m.key) as n
      from public.metafields m
      left join public.metafield_definitions d on d.shop_key = m.shop_key and d.owner_type = m.owner_type
           and d.namespace = m.namespace and d.key = m.key
     where m.shop_key = p_shop_key and m.owner_type = 'product' and not m.value_truncated
       and m.owner_shopify_id in (select shopify_id from wanted)
  ),
  specs as (
    select f.owner_shopify_id as product_id,
           jsonb_agg(jsonb_build_object(
             'namespace', f.namespace, 'key', f.key, 'type', f.type, 'name', f.definition_name,
             'value', case when f.type like '%metaobject_reference' then null else f.value_excerpt end,
             'references', case when f.type like '%metaobject_reference' then (
                 select coalesce(jsonb_agg(o.display_name order by r.ord) filter (where o.display_name is not null), '[]'::jsonb)
                   from regexp_matches(f.value_excerpt, 'gid://shopify/Metaobject/([0-9]+)', 'g') with ordinality as r(ref, ord)
                   left join public.metaobjects o on o.shop_key = f.shop_key and o.shopify_id = (r.ref[1])::bigint)
               else '[]'::jsonb end)
             order by f.namespace, f.key) as specifications
      from fields f
     where f.n <= 30
     group by f.owner_shopify_id
  )
  select jsonb_build_object(
    'store_median_price', (select median from store),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
        'product_id', w.shopify_id, 'title', w.title, 'product_type', w.product_type, 'vendor', w.vendor,
        'category', w.category, 'status', w.status, 'is_gift_card', coalesce(w.is_gift_card, false),
        'price', (select l.price from lowest l where l.product_shopify_id = w.shopify_id),
        'specifications', coalesce((select s.specifications from specs s where s.product_id = w.shopify_id), '[]'::jsonb))
      order by w.shopify_id) from wanted w), '[]'::jsonb));
$$;

create table public.product_interest_research (
  id                  uuid primary key default gen_random_uuid(),
  shop_key            integer not null references public.shops (shop_key),
  product_shopify_id  bigint not null,
  rules_version       integer not null check (rules_version between 1 and 1000),
  api_version         text not null check (api_version ~ '^v[0-9]{1,3}\.[0-9]{1,2}$'),
  token_kind          text not null check (token_kind in ('merchant', 'app')),
  status              text not null check (status in ('complete', 'partial')),
  researched_at       timestamptz not null,
  inputs              jsonb not null check (jsonb_typeof(inputs) = 'object' and pg_column_size(inputs) <= 65536),
  answers             jsonb not null check (jsonb_typeof(answers) = 'array' and pg_column_size(answers) <= 524288),
  output              jsonb not null check (jsonb_typeof(output) = 'object' and pg_column_size(output) <= 131072),
  requested_by        text check (char_length(requested_by) <= 128),
  created_at          timestamptz not null default now()
);
create index product_interest_research_product_idx on public.product_interest_research (shop_key, product_shopify_id, researched_at desc);

create table public.product_interests (
  research_id         uuid not null references public.product_interest_research (id) on delete cascade,
  shop_key            integer not null references public.shops (shop_key),
  product_shopify_id  bigint not null,
  position            smallint not null check (position between 1 and 64),
  outcome             text not null check (outcome in ('verified', 'not_found', 'rejected', 'unchecked')),
  term                text not null check (char_length(term) between 1 and 200),
  seed_term           text not null check (char_length(seed_term) between 1 and 600),
  seed_source         text not null check (seed_source in ('category', 'product_type', 'specification', 'title', 'hypothesis', 'meta_suggestion')),
  found_by            text check (found_by in ('search', 'suggestion')),
  meta_id             text check (meta_id ~ '^[0-9]{1,24}$'),
  name                text check (char_length(name) <= 200),
  path                text[],
  topic               text,
  disambiguation      text,
  audience_lower      bigint check (audience_lower >= 0),
  audience_upper      bigint check (audience_upper >= 0),
  api_version         text not null check (api_version ~ '^v[0-9]{1,3}\.[0-9]{1,2}$'),
  verified_at         timestamptz,
  reason              text check (char_length(reason) <= 400),
  primary key (research_id, position),
  -- A verified interest always carries Meta's ID, its name, how it was found, its audience and when Meta confirmed it.
  check (outcome <> 'verified' or (meta_id is not null and name is not null and found_by is not null
                                   and audience_lower is not null and verified_at is not null)),
  -- Every term Meta answered for carries the time of that answer; only a term never checked has none.
  check (outcome = 'unchecked' or verified_at is not null)
);
create index product_interests_product_idx on public.product_interests (shop_key, product_shopify_id);

alter table public.product_interest_research enable row level security;
alter table public.product_interests enable row level security;
revoke all on table public.product_interest_research, public.product_interests from public, anon, authenticated, service_role;
grant select on table public.product_interest_research, public.product_interests to service_role;

-- Records one research run and its terms, all or none. p_research: {product_id, rules_version, api_version, token_kind,
-- status, researched_at, inputs, answers, output: {terms: [{outcome, term, seed: {term, source}, found_by, interest,
-- api_version, verified_at, reason}]}}.
create or replace function public.record_product_interest_research(p_shop_key integer, p_research jsonb, p_by text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_product bigint;
begin
  if jsonb_typeof(p_research) is distinct from 'object' then
    raise exception 'interest_research_invalid: research must be an object' using errcode = 'P0001';
  end if;
  v_product := (p_research->>'product_id')::bigint;
  if not exists (select 1 from public.products where shop_key = p_shop_key and shopify_id = v_product) then
    raise exception 'interest_research_invalid: the product is not the shop''s' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_research->'output'->'terms') is distinct from 'array' or jsonb_array_length(p_research->'output'->'terms') > 64 then
    raise exception 'interest_research_invalid: output.terms must be an array of at most 64' using errcode = 'P0001';
  end if;
  insert into public.product_interest_research (shop_key, product_shopify_id, rules_version, api_version, token_kind, status,
                                                researched_at, inputs, answers, output, requested_by)
  values (p_shop_key, v_product, (p_research->>'rules_version')::integer, p_research->>'api_version', p_research->>'token_kind',
          p_research->>'status', (p_research->>'researched_at')::timestamptz, p_research->'inputs', p_research->'answers',
          p_research->'output', p_by)
  returning id into v_id;
  insert into public.product_interests (research_id, shop_key, product_shopify_id, position, outcome, term, seed_term, seed_source,
                                        found_by, meta_id, name, path, topic, disambiguation, audience_lower, audience_upper,
                                        api_version, verified_at, reason)
  select v_id, p_shop_key, v_product, t.ord::smallint, t.x->>'outcome', t.x->>'term', t.x->'seed'->>'term', t.x->'seed'->>'source',
         t.x->>'found_by', t.x->'interest'->>'id', t.x->'interest'->>'name',
         case when jsonb_typeof(t.x->'interest'->'path') = 'array'
              then array(select jsonb_array_elements_text(t.x->'interest'->'path')) end,
         t.x->'interest'->>'topic', t.x->'interest'->>'disambiguation_category',
         (t.x->'interest'->>'audience_size_lower_bound')::bigint, (t.x->'interest'->>'audience_size_upper_bound')::bigint,
         t.x->>'api_version', (t.x->>'verified_at')::timestamptz, t.x->>'reason'
    from jsonb_array_elements(p_research->'output'->'terms') with ordinality as t(x, ord);
  return v_id;
end;
$$;

-- The latest research run of each of at most 200 products; Meta's answers only when asked for (recomputation).
create or replace function public.latest_product_interest_research(p_shop_key integer, p_product_ids bigint[], p_with_answers boolean default false)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'product_id', r.product_shopify_id, 'rules_version', r.rules_version, 'api_version', r.api_version,
           'token_kind', r.token_kind, 'status', r.status, 'researched_at', r.researched_at, 'inputs', r.inputs, 'output', r.output,
           'answers', case when p_with_answers then r.answers end)
         order by r.product_shopify_id), '[]'::jsonb)
    from (select distinct on (x.product_shopify_id) x.*
            from public.product_interest_research x
           where x.shop_key = p_shop_key and x.product_shopify_id = any ((coalesce(p_product_ids, '{}'))[1:200])
           order by x.product_shopify_id, x.researched_at desc, x.created_at desc) r;
$$;

revoke all on function public.product_interest_evidence(integer, bigint[]), public.record_product_interest_research(integer, jsonb, text),
  public.latest_product_interest_research(integer, bigint[], boolean) from public, anon, authenticated;
grant execute on function public.product_interest_evidence(integer, bigint[]), public.record_product_interest_research(integer, jsonb, text),
  public.latest_product_interest_research(integer, bigint[], boolean) to service_role;

-- Shop deletion and redaction cover the new tables (as 0058, with them added).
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
       + (select count(*) from public.product_interests where shop_key = v_key);
end;
$$;
revoke all on function public.delete_shop_synced_data(text), public.shop_synced_row_count(text)
  from public, anon, authenticated, service_role;
