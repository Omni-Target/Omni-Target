-- Reverts 0075_recommendations_every_stage.sql: 0064's two rules return for new assessments (not valid: assessments recorded
-- meanwhile are kept as they are), and the tax rate, with any value entered for it, goes.

alter table public.product_assessments drop constraint product_assessments_verdict_readiness;
alter table public.product_assessments drop constraint product_assessments_verdict_guidance;
alter table public.product_assessments add constraint product_assessments_check1
  check (verdict in ('GO', 'PILOT') or readiness = 'NOT_READY') not valid;
alter table public.product_assessments add constraint product_assessments_check2
  check (not guidance_given or verdict in ('GO', 'PILOT')) not valid;

delete from public.merchant_economics_inputs where key = 'price_tax_rate';
delete from public.economics_input_keys where key = 'price_tax_rate';
