-- Reverts 0067_policy_tables.sql. The six policy tables and everything stored in them are discarded: rulesets, freshness
-- reviews, evidence extensions, assessments, owner answers and authorisation records. delete_shop_synced_data and
-- shop_synced_row_count are restored as 0066 defined them.

-- 0066's shop deletion helpers.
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

drop function if exists public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text);
drop function if exists public.policy_retire_ruleset(text, integer, text, text);
drop function if exists public.policy_activate_ruleset(text, integer, text, text, text, text);
drop function if exists public.policy_approve_ruleset(text, integer, text, text, text);
drop function if exists public.policy_ruleset_for_operation(text, integer, text);
drop function if exists public.policy_register_ruleset(text, integer, text, text, text, text, text, text);
drop function if exists public.policy_ruleset_oldest_source_review(bigint);
drop function if exists public.policy_record_authorisation(uuid, text, jsonb, uuid);
drop function if exists public.policy_revoke_answer(uuid, text, bigint, text);
drop function if exists public.policy_record_answer(uuid, text, bigint, text, integer, text[], text, text, jsonb, timestamptz);
drop function if exists public.policy_record_assessment(uuid, text, bigint, jsonb);
drop function if exists public.policy_record_evidence_extension(uuid, text, bigint, jsonb);
drop function if exists public.policy_check_package(uuid, integer, bigint, text);
drop function if exists public.policy_owner_shop(uuid, text);
drop function if exists public.erase_policy_shop_records(integer);

-- Assessments name extensions; reviews name rulesets; extensions and assessments name rulesets.
drop table if exists public.product_policy_assessments;
drop table if exists public.policy_evidence_extensions;
drop table if exists public.policy_review_answers;
drop table if exists public.policy_authorisation_records;
drop table if exists public.policy_ruleset_reviews;
drop table if exists public.policy_rulesets;
drop function if exists public.guard_policy_shop_record();
drop function if exists public.guard_policy_ruleset();

-- 0066's access.
revoke all on function public.delete_shop_synced_data(text), public.shop_synced_row_count(text)
  from public, anon, authenticated, service_role;
