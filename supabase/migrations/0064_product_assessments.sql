-- 0064_product_assessments: one recorded product assessment (Phase 5, task 8; architecture/phase-5-intelligence.md,
-- "Recording and reproducibility"). For a brief's product: market serviceability and the economics verdict (quoted from
-- the recorded economics run), readiness, and, for GO and PILOT products only, geography, channel fit and Meta interests.
-- Each assessment keeps its rule versions, its complete inputs (the evidence, the recorded recommendation and Meta's
-- interest research it used) and its output, so it recomputes exactly from what is stored.
--  - The table enforces the order of authority: guidance only with a GO or PILOT verdict; any other verdict is NOT_READY;
--    the budget is held exactly when the product is NOT_READY.
--  - record_product_assessment requires the verdict to be the one the economics engine recorded for that run and product,
--    and the interest research, when given, to be the product's own.
-- Written only by record_product_assessment, read by the service role, and deleted with the shop.

create table public.product_assessments (
  id                    uuid primary key default gen_random_uuid(),
  shop_key              integer not null references public.shops (shop_key),
  product_shopify_id    bigint not null,
  economics_run_id      uuid not null references public.economics_runs (id) on delete cascade,
  interest_research_id  uuid references public.product_interest_research (id) on delete set null,
  version               integer not null check (version between 1 and 1000),
  rules                 jsonb not null check (jsonb_typeof(rules) = 'object' and pg_column_size(rules) <= 2048),
  assessed_at           timestamptz not null,
  verdict               text not null check (verdict in ('GO', 'PILOT', 'DO_NOT_LAUNCH', 'INSUFFICIENT_DATA', 'BLOCKED')),
  readiness             text not null check (readiness in ('READY', 'NEEDS_ATTENTION', 'NOT_READY')),
  holds_budget          boolean not null,
  guidance_given        boolean not null,
  inputs                jsonb not null check (jsonb_typeof(inputs) = 'object' and pg_column_size(inputs) <= 524288),
  output                jsonb not null check (jsonb_typeof(output) = 'object' and pg_column_size(output) <= 131072),
  requested_by          text check (char_length(requested_by) <= 128),
  created_at            timestamptz not null default now(),
  check (holds_budget = (readiness = 'NOT_READY')),
  check (verdict in ('GO', 'PILOT') or readiness = 'NOT_READY'),
  check (not guidance_given or verdict in ('GO', 'PILOT'))
);
create index product_assessments_product_idx on public.product_assessments (shop_key, product_shopify_id, assessed_at desc);

alter table public.product_assessments enable row level security;
revoke all on table public.product_assessments from public, anon, authenticated, service_role;
grant select on table public.product_assessments to service_role;

-- Records one assessment. p_assessment: {product_id, economics_run_id, interest_research_id, version, rules, assessed_at,
-- verdict, readiness, holds_budget, guidance_given, inputs, output}.
create or replace function public.record_product_assessment(p_shop_key integer, p_assessment jsonb, p_by text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_product bigint;
  v_run uuid;
  v_research uuid;
  v_recorded text;
begin
  if jsonb_typeof(p_assessment) is distinct from 'object' then
    raise exception 'product_assessment_invalid: assessment must be an object' using errcode = 'P0001';
  end if;
  v_product := (p_assessment->>'product_id')::bigint;
  v_run := (p_assessment->>'economics_run_id')::uuid;
  v_research := nullif(p_assessment->>'interest_research_id', '')::uuid;
  select r.verdict into v_recorded from public.product_recommendations r
   where r.run_id = v_run and r.shop_key = p_shop_key and r.product_shopify_id = v_product;
  if v_recorded is null then
    raise exception 'product_assessment_invalid: no recorded recommendation for the product in that run' using errcode = 'P0001';
  end if;
  if v_recorded is distinct from p_assessment->>'verdict' then
    raise exception 'product_assessment_invalid: the verdict must be the one the economics engine recorded' using errcode = 'P0001';
  end if;
  if v_research is not null and not exists (select 1 from public.product_interest_research i
       where i.id = v_research and i.shop_key = p_shop_key and i.product_shopify_id = v_product) then
    raise exception 'product_assessment_invalid: the interest research is not the product''s' using errcode = 'P0001';
  end if;
  insert into public.product_assessments (shop_key, product_shopify_id, economics_run_id, interest_research_id, version, rules,
                                          assessed_at, verdict, readiness, holds_budget, guidance_given, inputs, output, requested_by)
  values (p_shop_key, v_product, v_run, v_research, (p_assessment->>'version')::integer, p_assessment->'rules',
          (p_assessment->>'assessed_at')::timestamptz, p_assessment->>'verdict', p_assessment->>'readiness',
          (p_assessment->>'holds_budget')::boolean, (p_assessment->>'guidance_given')::boolean,
          p_assessment->'inputs', p_assessment->'output', p_by)
  returning id into v_id;
  return v_id;
end;
$$;

-- One assessment with its inputs (audit and recomputation).
create or replace function public.product_assessment(p_shop_key integer, p_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(a) - 'shop_key' from public.product_assessments a where a.shop_key = p_shop_key and a.id = p_id;
$$;

-- Each of at most 200 products' latest assessment (output only).
create or replace function public.latest_product_assessments(p_shop_key integer, p_product_ids bigint[])
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'product_id', l.product_shopify_id, 'economics_run_id', l.economics_run_id,
           'interest_research_id', l.interest_research_id, 'assessed_at', l.assessed_at, 'verdict', l.verdict, 'readiness', l.readiness,
           'holds_budget', l.holds_budget, 'output', l.output) order by l.product_shopify_id), '[]'::jsonb)
    from (select distinct on (a.product_shopify_id) a.*
            from public.product_assessments a
           where a.shop_key = p_shop_key and a.product_shopify_id = any ((coalesce(p_product_ids, '{}'))[1:200])
           order by a.product_shopify_id, a.assessed_at desc, a.created_at desc) l;
$$;

revoke all on function public.record_product_assessment(integer, jsonb, text), public.product_assessment(integer, uuid),
  public.latest_product_assessments(integer, bigint[]) from public, anon, authenticated;
grant execute on function public.record_product_assessment(integer, jsonb, text), public.product_assessment(integer, uuid),
  public.latest_product_assessments(integer, bigint[]) to service_role;

-- Shop deletion and redaction cover the new table (as 0063, with it added before the runs and research it references).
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
       + (select count(*) from public.product_assessments where shop_key = v_key);
end;
$$;
revoke all on function public.delete_shop_synced_data(text), public.shop_synced_row_count(text)
  from public, anon, authenticated, service_role;
