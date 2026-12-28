-- 0075_recommendations_every_stage: Omnitarget is useful from a merchant's first day (product owner, 2026-12-28).
--  - product_assessments: a product whose costs are not all known (INSUFFICIENT_DATA), or that is expected to lose money
--    (DO_NOT_LAUNCH), may now be ready to advertise, and may be given guidance. Missing costs stop the profit calculation,
--    not the advert; an expected loss is a warning, and the merchant decides. BLOCKED stays NOT_READY without guidance, and
--    the budget is still held exactly when the product is NOT_READY. Which gaps still stop a product (no price, no currency)
--    is decided by the rules (src/lib/advertising-allowed.ts).
--  - economics_input_keys: the tax rate inside the merchant's prices. Until now it was read only from past orders, so a new
--    store with tax-inclusive prices could enter every cost and still have none of them used. Optional; orders replace it.
-- No row changes, and no function changes.

alter table public.product_assessments drop constraint product_assessments_check1;
alter table public.product_assessments drop constraint product_assessments_check2;
alter table public.product_assessments add constraint product_assessments_verdict_readiness
  check (verdict <> 'BLOCKED' or readiness = 'NOT_READY');
alter table public.product_assessments add constraint product_assessments_verdict_guidance
  check (not guidance_given or verdict <> 'BLOCKED');

insert into public.economics_input_keys (key, kind, shop_scope, product_scope, variant_scope, states, max_value, description) values
  ('price_tax_rate', 'rate', true, true, false, '{merchant_entered,confirmed_none}', 1,
   'The tax rate included in prices (VAT, GST), used only until an order shows the tax');
