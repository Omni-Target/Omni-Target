-- 0070a: one row-lock order for the functions that write the same shop's rows (OT-ONEOFF-01, prerequisite of PR E).
--
-- An import, the sync worker, the summary job, a customer's redaction and an erasure can all run for one shop at once.
-- They took rows of the same tables in the order of their input or of the heap, and some took a workspace or shop lock
-- after other rows, so two of them could each hold a row the other needed: PostgreSQL ended one with 40P01.
--
-- The 29 functions below now lock the existing rows they share in one order. Nothing else in them changes: the same rows
-- are written, the results are the same, and each is still one transaction.
--
--   workspace, then products, then variants and metafields, then inventory levels
--   customers, then orders, then returns, then summary months, then refunds, then their lines
--   each table by its key, ascending; a multi-row insert in the same order
--   shop, then workspace, before a credential or an ownership transfer; the workspace before Meta rows and campaigns
--   a purchase before its credit account; refresh locks before legacy integration rows; events and packages by key
--
-- Numbered 0070a because 0071 is reserved for PR E, which redefines some of these functions and must come later. It does
-- not depend on 0070. Each body is its latest definition (the migration named above it) with only the lines marked 0070a,
-- and the "order by" of its inserts, added. Grants are unchanged: "create or replace" keeps them.

-- ── Helpers ──────────────────────────────────────────────────────────────────

-- The distinct bigint values of one key across a batch's records.
create or replace function public.batch_row_ids(p_rows jsonb, p_key text)
returns bigint[] language sql immutable set search_path = public, pg_temp as $$
  select array(select distinct (x ->> p_key)::bigint from jsonb_array_elements(coalesce(p_rows, '[]')) x where x ->> p_key is not null)
$$;

-- Marks months for a summary refresh in date order, and keeps each mark locked. The triggers on orders and return lines
-- (0036) mark the same months again later in the transaction, in no particular order; by then there is nothing to wait for.
create or replace function public.mark_summary_months(p_shop_key integer, p_at timestamptz[])
returns void language plpgsql set search_path = public, pg_temp as $$
declare
  v_month date;
begin
  for v_month in select distinct date_trunc('month', x)::date from unnest(p_at) x where x is not null order by 1 loop
    loop
      insert into public.summary_dirty_months (shop_key, month) values (p_shop_key, v_month) on conflict do nothing;
      perform 1 from public.summary_dirty_months where shop_key = p_shop_key and month = v_month for key share;
      exit when found; -- otherwise a refresh cleared the mark between the two statements: mark it again
    end loop;
  end loop;
end;
$$;

-- The dates whose months the order triggers will mark for a batch: new orders, and the old and new dates of changed ones.
create or replace function public.order_batch_months(p_shop_key integer, p_orders jsonb, p_cutoff timestamptz)
returns timestamptz[] language sql stable set search_path = public, pg_temp as $$
  select array(
    select unnest(array[x.processed_at, o.processed_at])
      from jsonb_to_recordset(coalesce(p_orders, '[]')) as x(shopify_id bigint, processed_at timestamptz, cancelled_at timestamptz,
           is_test boolean, currency text, subtotal numeric, total_discounts numeric, total_tax numeric, total_shipping numeric,
           total_price numeric, total_refunded numeric, shopify_updated_at timestamptz)
      left join public.orders o on o.shop_key = p_shop_key and o.shopify_id = x.shopify_id
     where x.processed_at >= p_cutoff
       and (o.shopify_id is null
         or ((o.shopify_updated_at is null or x.shopify_updated_at is null or x.shopify_updated_at >= o.shopify_updated_at)
           and (o.processed_at, o.cancelled_at, o.is_test, o.currency, o.subtotal, o.total_discounts, o.total_tax, o.total_shipping,
                o.total_price, o.total_refunded, o.shopify_updated_at)
               is distinct from
               (x.processed_at, x.cancelled_at, coalesce(x.is_test, false), x.currency, coalesce(x.subtotal, 0),
                coalesce(x.total_discounts, 0), coalesce(x.total_tax, 0), coalesce(x.total_shipping, 0), x.total_price,
                coalesce(x.total_refunded, 0), x.shopify_updated_at))))
$$;

-- The dates whose months the return triggers will mark: those of the orders whose lines these returns name, now or before.
create or replace function public.return_batch_months(p_shop_key integer, p_returns bigint[], p_lines jsonb)
returns timestamptz[] language sql stable set search_path = public, pg_temp as $$
  select array(
    select distinct o.processed_at
      from public.order_line_items li join public.orders o on o.shop_key = li.shop_key and o.shopify_id = li.order_shopify_id
     where li.shop_key = p_shop_key
       and li.shopify_id in (
         select line_item_shopify_id from public.return_line_items where shop_key = p_shop_key and return_shopify_id = any (p_returns)
         union
         select (x ->> 'line_item_shopify_id')::bigint from jsonb_array_elements(coalesce(p_lines, '[]')) x))
$$;

-- The shop, then the workspace, both FOR KEY SHARE: the locks that recording the workspace event takes anyway, but early.
create or replace function public.lock_shop_then_workspace(p_shop uuid, p_workspace uuid)
returns void language plpgsql set search_path = public, pg_temp as $$
begin
  perform 1 from public.shops where id = p_shop for key share;
  perform 1 from public.workspaces where id = p_workspace for key share;
end;
$$;

-- A campaign's workspace, FOR KEY SHARE. Security definer because finalize_brief_version runs as its caller, and the
-- service role may not lock workspaces rows itself. It returns nothing and names only the caller's own campaign.
create or replace function public.lock_campaign_workspace(p_user_id text, p_campaign_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from public.workspaces
    where id = (select workspace_id from public.campaigns where id = p_campaign_id and clerk_user_id = p_user_id) for key share;
end;
$$;

revoke all on function public.batch_row_ids(jsonb, text), public.mark_summary_months(integer, timestamptz[]),
  public.order_batch_months(integer, jsonb, timestamptz), public.return_batch_months(integer, bigint[], jsonb),
  public.lock_shop_then_workspace(uuid, uuid), public.lock_campaign_workspace(text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.lock_campaign_workspace(text, uuid) to service_role;

-- ── Catalogue ─────────────────────────────────────────────────────────────────

-- from 0044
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

-- from 0044
create or replace function public.ingest_metaobjects(p_shop_key integer, p_metaobjects jsonb, p_deleted bigint[])
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_written integer;
  v_deleted integer;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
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

-- from 0046
create or replace function public.ingest_inventory(p_shop_key integer, p_locations jsonb, p_levels jsonb, p_complete_items bigint[] default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_locations integer := 0;
  v_levels integer := 0;
  v_removed integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  if public.ingest_batch_size(p_locations, p_levels) + coalesce(cardinality(p_complete_items), 0) > 2000 then raise exception 'ingest_batch_too_large'; end if;

  insert into public.inventory_locations as l (shop_key, shopify_id, name, country_code, province_code, is_active, fulfills_online_orders,
    is_fulfillment_service, synced_at, fields_version, ships_inventory, has_active_inventory, deactivated_at, fulfillment_service_handle,
    fulfillment_service_name, fulfillment_service_type, fulfillment_service_inventory)
  select p_shop_key, x.shopify_id, x.name, x.country_code, x.province_code, coalesce(x.is_active, true), x.fulfills_online_orders,
         coalesce(x.is_fulfillment_service, false), now(), x.fields_version, x.ships_inventory, x.has_active_inventory, x.deactivated_at,
         x.fulfillment_service_handle, x.fulfillment_service_name, x.fulfillment_service_type, x.fulfillment_service_inventory
    from jsonb_to_recordset(coalesce(p_locations, '[]')) as x(shopify_id bigint, name text, country_code text, province_code text,
         is_active boolean, fulfills_online_orders boolean, is_fulfillment_service boolean, fields_version smallint, ships_inventory boolean,
         has_active_inventory boolean, deactivated_at timestamptz, fulfillment_service_handle text, fulfillment_service_name text,
         fulfillment_service_type text, fulfillment_service_inventory boolean)
   order by x.shopify_id
  on conflict (shop_key, shopify_id) do update set
    name = excluded.name, country_code = excluded.country_code, province_code = excluded.province_code, is_active = excluded.is_active,
    fulfills_online_orders = excluded.fulfills_online_orders, is_fulfillment_service = excluded.is_fulfillment_service, synced_at = now(),
    fields_version = excluded.fields_version, ships_inventory = excluded.ships_inventory, has_active_inventory = excluded.has_active_inventory,
    deactivated_at = excluded.deactivated_at, fulfillment_service_handle = excluded.fulfillment_service_handle,
    fulfillment_service_name = excluded.fulfillment_service_name, fulfillment_service_type = excluded.fulfillment_service_type,
    fulfillment_service_inventory = excluded.fulfillment_service_inventory;
  get diagnostics v_locations = row_count;

  -- Every level this batch writes or removes, by item and location (0070a).
  perform 1 from public.inventory_levels
    where shop_key = p_shop_key and inventory_item_id = any (public.batch_row_ids(p_levels, 'inventory_item_id') || p_complete_items)
    order by inventory_item_id, location_shopify_id for update;
  insert into public.inventory_levels as l (shop_key, inventory_item_id, location_shopify_id, available, on_hand, shopify_updated_at, synced_at,
    committed, incoming, reserved, damaged, safety_stock, quality_control, is_active)
  select p_shop_key, x.inventory_item_id, x.location_shopify_id, x.available, x.on_hand, x.shopify_updated_at, now(),
         x.committed, x.incoming, x.reserved, x.damaged, x.safety_stock, x.quality_control, x.is_active
    from jsonb_to_recordset(coalesce(p_levels, '[]')) as x(inventory_item_id bigint, location_shopify_id bigint, available integer,
         on_hand integer, shopify_updated_at timestamptz, committed integer, incoming integer, reserved integer, damaged integer,
         safety_stock integer, quality_control integer, is_active boolean)
   order by x.inventory_item_id, x.location_shopify_id
  on conflict (shop_key, inventory_item_id, location_shopify_id) do update set
    available = excluded.available, on_hand = excluded.on_hand, shopify_updated_at = excluded.shopify_updated_at, synced_at = now(),
    committed = excluded.committed, incoming = excluded.incoming, reserved = excluded.reserved, damaged = excluded.damaged,
    safety_stock = excluded.safety_stock, quality_control = excluded.quality_control, is_active = excluded.is_active
   where l.shopify_updated_at is null or excluded.shopify_updated_at is null or excluded.shopify_updated_at >= l.shopify_updated_at;
  get diagnostics v_levels = row_count;

  -- A complete item's levels are exactly those in the batch.
  delete from public.inventory_levels l
   where l.shop_key = p_shop_key and l.inventory_item_id = any (coalesce(p_complete_items, '{}'))
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_levels, '[]')) as x(inventory_item_id bigint, location_shopify_id bigint)
                      where x.inventory_item_id = l.inventory_item_id and x.location_shopify_id = l.location_shopify_id);
  get diagnostics v_removed = row_count;

  return jsonb_build_object('locations', v_locations, 'levels', v_levels, 'levels_removed', v_removed);
end;
$$;

-- from 0044
create or replace function public.replace_catalog_definitions(p_shop_key integer, p_metafield_definitions jsonb, p_metaobject_definitions jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_fields integer;
  v_objects integer;
  v_fields_removed integer;
  v_objects_removed integer;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  if public.ingest_batch_size(p_metafield_definitions, p_metaobject_definitions) > 2000 then raise exception 'ingest_batch_too_large'; end if;

  -- Both sets are replaced whole, so all of the shop's definitions are locked first, by key (0070a).
  perform 1 from public.metafield_definitions where shop_key = p_shop_key order by owner_type, namespace, key for update;
  perform 1 from public.metaobject_definitions where shop_key = p_shop_key order by shopify_id for update;

  delete from public.metafield_definitions d
   where d.shop_key = p_shop_key
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_metafield_definitions, '[]')) as x(owner_type text, namespace text, key text)
                      where x.owner_type = d.owner_type and x.namespace = d.namespace and x.key = d.key);
  get diagnostics v_fields_removed = row_count;
  insert into public.metafield_definitions as d (shop_key, owner_type, namespace, key, shopify_id, name, type, description, synced_at)
  select p_shop_key, x.owner_type, x.namespace, x.key, x.shopify_id, x.name, x.type, x.description, now()
    from jsonb_to_recordset(coalesce(p_metafield_definitions, '[]')) as x(owner_type text, namespace text, key text, shopify_id bigint,
         name text, type text, description text)
   order by 2, 3, 4
  on conflict (shop_key, owner_type, namespace, key) do update set
    shopify_id = excluded.shopify_id, name = excluded.name, type = excluded.type, description = excluded.description, synced_at = now();
  get diagnostics v_fields = row_count;

  delete from public.metaobject_definitions d
   where d.shop_key = p_shop_key
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_metaobject_definitions, '[]')) as x(shopify_id bigint) where x.shopify_id = d.shopify_id);
  get diagnostics v_objects_removed = row_count;
  insert into public.metaobject_definitions as d (shop_key, shopify_id, type, name, display_name_key, field_definitions, synced_at)
  select p_shop_key, x.shopify_id, x.type, x.name, x.display_name_key, coalesce(x.field_definitions, '[]'), now()
    from jsonb_to_recordset(coalesce(p_metaobject_definitions, '[]')) as x(shopify_id bigint, type text, name text, display_name_key text,
         field_definitions jsonb)
   order by 2
  on conflict (shop_key, shopify_id) do update set
    type = excluded.type, name = excluded.name, display_name_key = excluded.display_name_key,
    field_definitions = excluded.field_definitions, synced_at = now();
  get diagnostics v_objects = row_count;

  return jsonb_build_object('metafield_definitions', v_fields, 'metafield_definitions_removed', v_fields_removed,
    'metaobject_definitions', v_objects, 'metaobject_definitions_removed', v_objects_removed);
end;
$$;

-- from 0050
create or replace function public.summarise_detail_month(p_shop_key integer, p_month date, p_calc_version integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_final_before date := date_trunc('month', now() - interval '120 days')::date;
  v_cohort_final_before date := date_trunc('month', now() - interval '485 days')::date;
  v_final boolean;
  v_state text;
  v_products integer := 0;
  v_store integer := 0;
  v_cohorts integer := 0;
  v_product_adjustments integer := 0;
  v_store_adjustments integer := 0;
  v_dated integer := 0;
begin
  if p_shop_key is null or v_month is null or coalesce(p_calc_version, 0) < 1 then raise exception 'aggregate_range_invalid'; end if;
  -- One refresh of a shop's month at a time, so a final month's adjustments are recorded once.
  perform pg_advisory_xact_lock(hashtextextended('summary_month:' || p_shop_key || ':' || v_month || ':' || p_calc_version, 0));
  -- Cleared first: a change committed after this point marks the month again.
  delete from public.summary_dirty_months where shop_key = p_shop_key and month = v_month;

  select exists (select 1 from public.store_monthly_metrics where shop_key = p_shop_key and month = v_month and calc_version = p_calc_version
                  and finalized_at is not null) into v_final;

  if not v_final then
    delete from public.product_monthly_metrics
     where shop_key = p_shop_key and calc_version = p_calc_version and month = v_month and finalized_at is null;
    insert into public.product_monthly_metrics (shop_key, product_shopify_id, month, calc_version, currency, orders, units, gross_sales,
      discounts, refunded_units, returned_units, customers, first_time_customers, finalized_at)
    select p_shop_key, d.product_shopify_id, v_month, p_calc_version, d.currency, d.orders, d.units, d.gross_sales, d.discounts,
           d.refunded_units, d.returned_units, d.customers, d.first_time_customers, case when v_month < v_final_before then now() end
      from public.detail_product_month(p_shop_key, v_month) d
    on conflict (shop_key, product_shopify_id, month, calc_version) do nothing;
    get diagnostics v_products = row_count;

    delete from public.store_monthly_metrics
     where shop_key = p_shop_key and calc_version = p_calc_version and month = v_month and finalized_at is null;
    insert into public.store_monthly_metrics (shop_key, month, calc_version, currency, orders, units, subtotal, total_discounts,
      total_tax, total_shipping, total_price, total_refunded, customers, new_customers, finalized_at)
    select p_shop_key, v_month, p_calc_version, d.currency, d.orders, d.units, d.subtotal, d.total_discounts, d.total_tax,
           d.total_shipping, d.total_price, d.total_refunded, d.customers, d.new_customers, case when v_month < v_final_before then now() end
      from public.detail_store_month(p_shop_key, v_month) d
    on conflict (shop_key, month, calc_version) do nothing;
    get diagnostics v_store = row_count;
    v_state := case when v_store = 0 then 'empty' when v_month < v_final_before then 'finalised' else 'open' end;

  elsif v_month < public.shop_window_start(p_shop_key)
     or not exists (select 1 from public.orders where shop_key = p_shop_key and processed_at >= v_month and processed_at < v_month + interval '1 month') then
    -- History, or detail no longer held: the final summary stands as it is.
    v_state := 'frozen';

  else
    -- Final: record what changed since finalisation (final summary plus earlier adjustments) as adjustments.
    insert into public.product_monthly_adjustments (shop_key, product_shopify_id, month, calc_version, currency, reason, orders, units,
      gross_sales, discounts, refunded_units, returned_units, customers, first_time_customers)
    select p_shop_key, d.product_shopify_id, v_month, p_calc_version, d.currency,
           case when d.orders = 0 and d.units = 0 and d.gross_sales = 0 and d.discounts = 0 and (d.refunded_units <> 0 or d.returned_units <> 0) then
                  case when d.refunded_units <> 0 and d.returned_units <> 0 then 'refund_return'
                       when d.refunded_units <> 0 then 'refund' else 'return' end
                else 'correction' end,
           d.orders, d.units, d.gross_sales, d.discounts, d.refunded_units, d.returned_units, d.customers, d.first_time_customers
      from (select coalesce(c.product_shopify_id, p.product_shopify_id) as product_shopify_id, coalesce(c.currency, p.currency) as currency,
                   coalesce(c.orders, 0) - coalesce(p.orders, 0) as orders, coalesce(c.units, 0) - coalesce(p.units, 0) as units,
                   coalesce(c.gross_sales, 0) - coalesce(p.gross_sales, 0) as gross_sales, coalesce(c.discounts, 0) - coalesce(p.discounts, 0) as discounts,
                   coalesce(c.refunded_units, 0) - coalesce(p.refunded_units, 0) as refunded_units,
                   coalesce(c.returned_units, 0) - coalesce(p.returned_units, 0) as returned_units,
                   coalesce(c.customers, 0) - coalesce(p.customers, 0) as customers,
                   coalesce(c.first_time_customers, 0) - coalesce(p.first_time_customers, 0) as first_time_customers
              from public.detail_product_month(p_shop_key, v_month) c
              full join (select b.product_shopify_id, max(b.currency) as currency, sum(b.orders) as orders, sum(b.units) as units,
                                sum(b.gross_sales) as gross_sales, sum(b.discounts) as discounts, sum(b.refunded_units) as refunded_units,
                                sum(b.returned_units) as returned_units, sum(b.customers) as customers, sum(b.first_time_customers) as first_time_customers
                           from (select product_shopify_id, currency, orders, units, gross_sales, discounts, refunded_units, returned_units,
                                        customers, first_time_customers
                                   from public.product_monthly_metrics where shop_key = p_shop_key and month = v_month and calc_version = p_calc_version
                                 union all
                                 select product_shopify_id, currency, orders, units, gross_sales, discounts, refunded_units, returned_units,
                                        customers, first_time_customers
                                   from public.product_monthly_adjustments where shop_key = p_shop_key and month = v_month and calc_version = p_calc_version) b
                          group by b.product_shopify_id) p on p.product_shopify_id = c.product_shopify_id) d
     where d.orders <> 0 or d.units <> 0 or d.gross_sales <> 0 or d.discounts <> 0 or d.refunded_units <> 0 or d.returned_units <> 0
        or d.customers <> 0 or d.first_time_customers <> 0;
    get diagnostics v_product_adjustments = row_count;

    insert into public.store_monthly_adjustments (shop_key, month, calc_version, currency, reason, orders, units, subtotal, total_discounts,
      total_tax, total_shipping, total_price, total_refunded, customers, new_customers)
    select p_shop_key, v_month, p_calc_version, d.currency,
           case when d.orders = 0 and d.units = 0 and d.subtotal = 0 and d.total_discounts = 0 and d.total_tax = 0 and d.total_shipping = 0
                     and d.total_price = 0 and d.total_refunded <> 0 then 'refund' else 'correction' end,
           d.orders, d.units, d.subtotal, d.total_discounts, d.total_tax, d.total_shipping, d.total_price, d.total_refunded, d.customers, d.new_customers
      from (select coalesce(c.currency, p.currency) as currency,
                   coalesce(c.orders, 0) - coalesce(p.orders, 0) as orders, coalesce(c.units, 0) - coalesce(p.units, 0) as units,
                   coalesce(c.subtotal, 0) - coalesce(p.subtotal, 0) as subtotal,
                   coalesce(c.total_discounts, 0) - coalesce(p.total_discounts, 0) as total_discounts,
                   coalesce(c.total_tax, 0) - coalesce(p.total_tax, 0) as total_tax,
                   coalesce(c.total_shipping, 0) - coalesce(p.total_shipping, 0) as total_shipping,
                   coalesce(c.total_price, 0) - coalesce(p.total_price, 0) as total_price,
                   coalesce(c.total_refunded, 0) - coalesce(p.total_refunded, 0) as total_refunded,
                   coalesce(c.customers, 0) - coalesce(p.customers, 0) as customers,
                   coalesce(c.new_customers, 0) - coalesce(p.new_customers, 0) as new_customers
              from (select 1 as k, s.* from public.detail_store_month(p_shop_key, v_month) s) c
              full join (select 1 as k, max(b.currency) as currency, sum(b.orders) as orders, sum(b.units) as units, sum(b.subtotal) as subtotal,
                                sum(b.total_discounts) as total_discounts, sum(b.total_tax) as total_tax, sum(b.total_shipping) as total_shipping,
                                sum(b.total_price) as total_price, sum(b.total_refunded) as total_refunded, sum(b.customers) as customers,
                                sum(b.new_customers) as new_customers
                           from (select currency, orders, units, subtotal, total_discounts, total_tax, total_shipping, total_price, total_refunded,
                                        customers, new_customers
                                   from public.store_monthly_metrics where shop_key = p_shop_key and month = v_month and calc_version = p_calc_version
                                 union all
                                 select currency, orders, units, subtotal, total_discounts, total_tax, total_shipping, total_price, total_refunded,
                                        customers, new_customers
                                   from public.store_monthly_adjustments where shop_key = p_shop_key and month = v_month and calc_version = p_calc_version) b
                         having count(*) > 0) p on p.k = c.k) d
     where d.orders <> 0 or d.units <> 0 or d.subtotal <> 0 or d.total_discounts <> 0 or d.total_tax <> 0 or d.total_shipping <> 0
        or d.total_price <> 0 or d.total_refunded <> 0 or d.customers <> 0 or d.new_customers <> 0;
    get diagnostics v_store_adjustments = row_count;
    v_state := case when v_product_adjustments + v_store_adjustments > 0 then 'adjusted' else 'unchanged' end;
  end if;

  -- The cohort first ordering in this month (0030's calculation), until it is final.
  delete from public.cohort_monthly_outcomes
   where shop_key = p_shop_key and calc_version = p_calc_version and cohort_month = v_month and finalized_at is null;
  insert into public.cohort_monthly_outcomes (shop_key, cohort_month, calc_version, currency, first_time_customers, repeat_30d,
    repeat_60d, repeat_90d, repeat_180d, repeat_365d, first_order_revenue, revenue_60d, observed_through, finalized_at)
  select p_shop_key, v_month, p_calc_version, max(f.currency), count(*),
         count(*) filter (where nx.next_at <= c.first_order_at + interval '30 days'),
         count(*) filter (where nx.next_at <= c.first_order_at + interval '60 days'),
         count(*) filter (where nx.next_at <= c.first_order_at + interval '90 days'),
         count(*) filter (where nx.next_at <= c.first_order_at + interval '180 days'),
         count(*) filter (where nx.next_at <= c.first_order_at + interval '365 days'),
         coalesce(sum(f.total_price), 0), coalesce(sum(r60.revenue), 0), now(),
         case when v_month < v_cohort_final_before then now() end
    from public.customers c
    join public.orders f on f.shop_key = c.shop_key and f.shopify_id = c.first_order_shopify_id
    left join lateral (select min(o.processed_at) as next_at from public.orders o
                        where o.shop_key = c.shop_key and o.customer_shopify_id = c.shopify_id and o.processed_at > c.first_order_at
                          and not o.is_test and o.cancelled_at is null) nx on true
    left join lateral (select sum(o.total_price) as revenue from public.orders o
                        where o.shop_key = c.shop_key and o.customer_shopify_id = c.shopify_id
                          and o.processed_at >= c.first_order_at and o.processed_at <= c.first_order_at + interval '60 days'
                          and not o.is_test and o.cancelled_at is null) r60 on true
   where c.shop_key = p_shop_key and c.first_order_at >= v_month and c.first_order_at < v_month + interval '1 month'
  having count(*) > 0
  on conflict (shop_key, cohort_month, calc_version) do nothing;
  get diagnostics v_cohorts = row_count;

  -- Sale dates only ever widen (0030).
  -- The month's products are locked by ID first, as every product writer does (0070a).
  perform 1 from public.products
    where shop_key = p_shop_key and shopify_id in (
      select li.product_shopify_id
        from public.order_line_items li join public.orders o on o.shop_key = li.shop_key and o.shopify_id = li.order_shopify_id
       where li.shop_key = p_shop_key and li.product_shopify_id is not null
         and o.processed_at >= v_month and o.processed_at < v_month + interval '1 month')
    order by shopify_id for update;
  update public.products p
     set first_sold_at = least(p.first_sold_at, s.first_at), last_sold_at = greatest(p.last_sold_at, s.last_at)
    from (select li.product_shopify_id, min(o.processed_at) as first_at, max(o.processed_at) as last_at
            from public.order_line_items li join public.orders o on o.shop_key = li.shop_key and o.shopify_id = li.order_shopify_id
           where li.shop_key = p_shop_key and li.product_shopify_id is not null and not o.is_test and o.cancelled_at is null
             and o.processed_at >= v_month and o.processed_at < v_month + interval '1 month'
           group by 1) s
   where p.shop_key = p_shop_key and p.shopify_id = s.product_shopify_id
     and (p.first_sold_at is distinct from least(p.first_sold_at, s.first_at) or p.last_sold_at is distinct from greatest(p.last_sold_at, s.last_at));
  get diagnostics v_dated = row_count;

  return jsonb_build_object('month', v_month, 'state', v_state, 'product_months', v_products, 'store_months', v_store,
    'cohort_months', v_cohorts, 'products_dated', v_dated, 'product_adjustments', v_product_adjustments,
    'store_adjustments', v_store_adjustments);
end;
$$;

-- ── Deletions of single records ───────────────────────────────────────────────

-- from 0047
create or replace function public.delete_synced_records(p_shop_key integer, p_kind text, p_ids bigint[])
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ids bigint[] := coalesce(p_ids, '{}');
  v_deleted integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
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

-- ── Orders, returns, refunds and customers ────────────────────────────────────

-- from 0051
create or replace function public.ingest_orders(p_shop_key integer, p_orders jsonb, p_line_items jsonb, p_refunds jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shopify_shop bigint;
  v_cutoff timestamptz := public.shop_window_start(p_shop_key);
  v_written bigint[];
  v_beyond integer := 0;
  v_suppressed integer := 0;
  v_lines integer := 0;
  v_lines_removed integer := 0;
  v_refunds integer := 0;
  v_refunds_removed integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  if public.ingest_batch_size(p_orders, p_line_items, p_refunds) > 2000 then raise exception 'ingest_batch_too_large'; end if;
  select shopify_shop_id into v_shopify_shop from public.shops where shop_key = p_shop_key;

  select count(*) filter (where x.processed_at < v_cutoff),
         count(*) filter (where x.processed_at >= v_cutoff and (
           exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'customer'
                    and x.customer_digest is not null and s.subject_digest = decode(x.customer_digest, 'hex'))
           or exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'order'
                    and x.order_digest is not null and s.subject_digest = decode(x.order_digest, 'hex'))))
    into v_beyond, v_suppressed
    from jsonb_to_recordset(coalesce(p_orders, '[]')) as x(processed_at timestamptz, customer_digest text, order_digest text);

  -- Existing orders by ID, then the summary months the order triggers will mark, then existing refunds by ID (0070a).
  perform 1 from public.orders
    where shop_key = p_shop_key and shopify_id = any (public.batch_row_ids(p_orders, 'shopify_id')) order by shopify_id for update;
  perform public.mark_summary_months(p_shop_key, public.order_batch_months(p_shop_key, p_orders, v_cutoff));
  perform 1 from public.refunds
    where shop_key = p_shop_key and (shopify_id = any (public.batch_row_ids(p_refunds, 'shopify_id'))
      or order_shopify_id = any (public.batch_row_ids(p_orders, 'shopify_id')))
    order by shopify_id for update;

  with incoming as (
    select x.*,
           exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'customer'
                    and x.customer_digest is not null and s.subject_digest = decode(x.customer_digest, 'hex'))
        or exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'order'
                    and x.order_digest is not null and s.subject_digest = decode(x.order_digest, 'hex')) as suppressed
      from jsonb_to_recordset(coalesce(p_orders, '[]')) as x(
        shopify_id bigint, name text, shopify_created_at timestamptz, processed_at timestamptz, cancelled_at timestamptz,
        financial_status text, fulfillment_status text, currency text, presentment_currency text, subtotal numeric, total_discounts numeric,
        total_tax numeric, total_shipping numeric, total_price numeric, total_refunded numeric, customer_shopify_id bigint,
        ship_country_code text, ship_province_code text, ship_city text, ship_city_raw text, source_name text, is_test boolean,
        shopify_updated_at timestamptz, customer_digest text, order_digest text, product_network boolean, return_status text,
        visit_source text, visit_source_type text, referrer_host text, landing_path text, utm_source text, utm_medium text, utm_campaign text,
        first_visit_source text, first_visit_source_type text, days_to_conversion integer, customer_order_index integer, journey_ready boolean)
     where x.processed_at >= v_cutoff
  ), written as (
    insert into public.orders as o (shop_key, shopify_id, name, shopify_created_at, processed_at, cancelled_at, financial_status,
      fulfillment_status, currency, presentment_currency, subtotal, total_discounts, total_tax, total_shipping, total_price, total_refunded,
      customer_shopify_id, ship_country_code, ship_province_code, ship_city, ship_city_raw, source_name, is_test, shopify_updated_at, synced_at,
      product_network, return_status, visit_source, visit_source_type, referrer_host, landing_path, utm_source, utm_medium, utm_campaign, first_visit_source, first_visit_source_type, days_to_conversion, customer_order_index, journey_ready)
    select p_shop_key, shopify_id, name, shopify_created_at, processed_at, cancelled_at, financial_status, fulfillment_status, currency,
           presentment_currency, coalesce(subtotal, 0), coalesce(total_discounts, 0), coalesce(total_tax, 0), coalesce(total_shipping, 0),
           total_price, coalesce(total_refunded, 0),
           case when suppressed then null else customer_shopify_id end, ship_country_code,
           case when suppressed then null else ship_province_code end,
           case when suppressed then null else ship_city end,
           case when suppressed then null else ship_city_raw end,
           source_name, coalesce(is_test, false), shopify_updated_at, now(), product_network, return_status,
           visit_source, visit_source_type, referrer_host, landing_path, utm_source, utm_medium, utm_campaign, first_visit_source, first_visit_source_type, days_to_conversion, customer_order_index, journey_ready
      from incoming
     order by shopify_id
    on conflict (shop_key, shopify_id) do update set
      name = excluded.name, shopify_created_at = excluded.shopify_created_at, processed_at = excluded.processed_at,
      cancelled_at = excluded.cancelled_at, financial_status = excluded.financial_status, fulfillment_status = excluded.fulfillment_status,
      currency = excluded.currency, presentment_currency = excluded.presentment_currency, subtotal = excluded.subtotal,
      total_discounts = excluded.total_discounts, total_tax = excluded.total_tax, total_shipping = excluded.total_shipping,
      total_price = excluded.total_price, total_refunded = excluded.total_refunded, customer_shopify_id = excluded.customer_shopify_id,
      ship_country_code = excluded.ship_country_code, ship_province_code = excluded.ship_province_code, ship_city = excluded.ship_city,
      ship_city_raw = excluded.ship_city_raw, source_name = excluded.source_name, is_test = excluded.is_test,
      shopify_updated_at = excluded.shopify_updated_at, synced_at = now(), product_network = excluded.product_network,
      return_status = excluded.return_status, visit_source = excluded.visit_source, visit_source_type = excluded.visit_source_type,
      referrer_host = excluded.referrer_host, landing_path = excluded.landing_path, utm_source = excluded.utm_source,
      utm_medium = excluded.utm_medium, utm_campaign = excluded.utm_campaign, first_visit_source = excluded.first_visit_source,
      first_visit_source_type = excluded.first_visit_source_type, days_to_conversion = excluded.days_to_conversion,
      customer_order_index = excluded.customer_order_index, journey_ready = excluded.journey_ready
     where o.shopify_updated_at is null or excluded.shopify_updated_at is null or excluded.shopify_updated_at >= o.shopify_updated_at
    returning o.shopify_id
  )
  select coalesce(array_agg(shopify_id), '{}') into v_written from written;

  insert into public.order_line_items as li (shop_key, shopify_id, order_shopify_id, product_shopify_id, variant_shopify_id, title, sku,
    quantity, current_quantity, refunded_quantity, unit_price, total_discount, restockable, non_fulfillable_quantity, requires_shipping, is_gift_card)
  select p_shop_key, x.shopify_id, x.order_shopify_id, x.product_shopify_id, x.variant_shopify_id, x.title, x.sku, x.quantity,
         x.current_quantity, coalesce(x.refunded_quantity, 0), x.unit_price, coalesce(x.total_discount, 0),
         x.restockable, x.non_fulfillable_quantity, x.requires_shipping, x.is_gift_card
    from jsonb_to_recordset(coalesce(p_line_items, '[]')) as x(shopify_id bigint, order_shopify_id bigint, product_shopify_id bigint,
         variant_shopify_id bigint, title text, sku text, quantity integer, current_quantity integer, refunded_quantity integer,
         unit_price numeric, total_discount numeric, restockable boolean, non_fulfillable_quantity integer, requires_shipping boolean,
         is_gift_card boolean)
   where x.order_shopify_id = any (v_written)
  on conflict (shop_key, shopify_id) do update set
    order_shopify_id = excluded.order_shopify_id, product_shopify_id = excluded.product_shopify_id,
    variant_shopify_id = excluded.variant_shopify_id, title = excluded.title, sku = excluded.sku, quantity = excluded.quantity,
    current_quantity = excluded.current_quantity, refunded_quantity = excluded.refunded_quantity, unit_price = excluded.unit_price,
    total_discount = excluded.total_discount, restockable = excluded.restockable, non_fulfillable_quantity = excluded.non_fulfillable_quantity,
    requires_shipping = excluded.requires_shipping, is_gift_card = excluded.is_gift_card;
  get diagnostics v_lines = row_count;

  delete from public.order_line_items li
   where li.shop_key = p_shop_key and li.order_shopify_id = any (v_written)
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_line_items, '[]')) as x(shopify_id bigint) where x.shopify_id = li.shopify_id);
  get diagnostics v_lines_removed = row_count;

  insert into public.refunds as r (shop_key, shopify_id, order_shopify_id, shopify_created_at, processed_at, total_refunded, currency)
  select p_shop_key, x.shopify_id, x.order_shopify_id, x.shopify_created_at, coalesce(x.processed_at, x.shopify_created_at), x.total_refunded, x.currency
    from jsonb_to_recordset(coalesce(p_refunds, '[]')) as x(shopify_id bigint, order_shopify_id bigint, shopify_created_at timestamptz,
         processed_at timestamptz, total_refunded numeric, currency text)
   where x.order_shopify_id = any (v_written)
   order by x.shopify_id
  on conflict (shop_key, shopify_id) do update set
    order_shopify_id = excluded.order_shopify_id, shopify_created_at = excluded.shopify_created_at,
    processed_at = excluded.processed_at, total_refunded = excluded.total_refunded, currency = excluded.currency;
  get diagnostics v_refunds = row_count;

  delete from public.refunds r
   where r.shop_key = p_shop_key and r.order_shopify_id = any (v_written)
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_refunds, '[]')) as x(shopify_id bigint) where x.shopify_id = r.shopify_id);
  get diagnostics v_refunds_removed = row_count;

  return jsonb_build_object('orders', cardinality(v_written),
    'stale', jsonb_array_length(coalesce(p_orders, '[]')) - v_beyond - cardinality(v_written),
    'beyond_window', v_beyond, 'suppressed', v_suppressed,
    'line_items', v_lines, 'line_items_removed', v_lines_removed, 'refunds', v_refunds, 'refunds_removed', v_refunds_removed);
end;
$$;

-- from 0047
create or replace function public.ingest_returns(p_shop_key integer, p_returns jsonb, p_return_line_items jsonb, p_return_refunds jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_returns integer := 0;
  v_lines integer := 0;
  v_lines_removed integer := 0;
  v_refunds integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  if public.ingest_batch_size(p_returns, p_return_line_items, p_return_refunds) > 2000 then raise exception 'ingest_batch_too_large'; end if;

  -- Existing returns by ID, then the summary months the return triggers will mark, then the linked refunds by ID (0070a).
  perform 1 from public.returns
    where shop_key = p_shop_key and shopify_id = any (public.batch_row_ids(p_returns, 'shopify_id')) order by shopify_id for update;
  perform public.mark_summary_months(p_shop_key,
    public.return_batch_months(p_shop_key, public.batch_row_ids(p_returns, 'shopify_id'), p_return_line_items));
  perform 1 from public.refunds
    where shop_key = p_shop_key and shopify_id = any (public.batch_row_ids(p_return_refunds, 'refund_shopify_id'))
    order by shopify_id for update;

  insert into public.returns as r (shop_key, shopify_id, order_shopify_id, name, status, total_quantity, shopify_created_at, closed_at, synced_at,
    fields_version, decline_reason, request_approved_at)
  select p_shop_key, x.shopify_id, x.order_shopify_id, x.name, x.status, x.total_quantity, x.shopify_created_at, x.closed_at, now(),
         x.fields_version, x.decline_reason, x.request_approved_at
    from jsonb_to_recordset(coalesce(p_returns, '[]')) as x(shopify_id bigint, order_shopify_id bigint, name text, status text,
         total_quantity integer, shopify_created_at timestamptz, closed_at timestamptz, fields_version smallint, decline_reason text,
         request_approved_at timestamptz)
   order by x.shopify_id
  on conflict (shop_key, shopify_id) do update set
    order_shopify_id = excluded.order_shopify_id, name = excluded.name, status = excluded.status, total_quantity = excluded.total_quantity,
    shopify_created_at = excluded.shopify_created_at, closed_at = excluded.closed_at, synced_at = now(),
    fields_version = excluded.fields_version, decline_reason = excluded.decline_reason, request_approved_at = excluded.request_approved_at;
  get diagnostics v_returns = row_count;

  insert into public.return_line_items as rl (shop_key, shopify_id, return_shopify_id, line_item_shopify_id, quantity, return_reason,
    processed_quantity, refunded_quantity, unprocessed_quantity, return_reason_name, restocking_fee_amount, restocking_fee_percentage)
  select p_shop_key, x.shopify_id, x.return_shopify_id, x.line_item_shopify_id, x.quantity, x.return_reason,
         x.processed_quantity, x.refunded_quantity, x.unprocessed_quantity, x.return_reason_name, x.restocking_fee_amount, x.restocking_fee_percentage
    from jsonb_to_recordset(coalesce(p_return_line_items, '[]')) as x(shopify_id bigint, return_shopify_id bigint,
         line_item_shopify_id bigint, quantity integer, return_reason text, processed_quantity integer, refunded_quantity integer,
         unprocessed_quantity integer, return_reason_name text, restocking_fee_amount numeric, restocking_fee_percentage numeric)
   where exists (select 1 from jsonb_to_recordset(coalesce(p_returns, '[]')) as r(shopify_id bigint) where r.shopify_id = x.return_shopify_id)
  on conflict (shop_key, shopify_id) do update set
    return_shopify_id = excluded.return_shopify_id, line_item_shopify_id = excluded.line_item_shopify_id,
    quantity = excluded.quantity, return_reason = excluded.return_reason, processed_quantity = excluded.processed_quantity,
    refunded_quantity = excluded.refunded_quantity, unprocessed_quantity = excluded.unprocessed_quantity,
    return_reason_name = excluded.return_reason_name, restocking_fee_amount = excluded.restocking_fee_amount,
    restocking_fee_percentage = excluded.restocking_fee_percentage;
  get diagnostics v_lines = row_count;

  delete from public.return_line_items rl
   where rl.shop_key = p_shop_key
     and rl.return_shopify_id in (select r.shopify_id from jsonb_to_recordset(coalesce(p_returns, '[]')) as r(shopify_id bigint))
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_return_line_items, '[]')) as x(shopify_id bigint) where x.shopify_id = rl.shopify_id);
  get diagnostics v_lines_removed = row_count;

  -- The refunds that settle each return, from the return's side.
  update public.refunds f set return_shopify_id = x.return_shopify_id
    from jsonb_to_recordset(coalesce(p_return_refunds, '[]')) as x(return_shopify_id bigint, refund_shopify_id bigint)
   where f.shop_key = p_shop_key and f.shopify_id = x.refund_shopify_id and f.return_shopify_id is distinct from x.return_shopify_id;
  get diagnostics v_refunds = row_count;

  return jsonb_build_object('returns', v_returns, 'return_line_items', v_lines, 'return_line_items_removed', v_lines_removed, 'refunds_linked', v_refunds);
end;
$$;

-- from 0047
create or replace function public.ingest_refund_lines(p_shop_key integer, p_refunds jsonb, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_refunds bigint[];
  v_lines integer := 0;
  v_removed integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  if public.ingest_batch_size(p_refunds, p_lines) > 2000 then raise exception 'ingest_batch_too_large'; end if;

  perform 1 from public.refunds -- by ID (0070a)
    where shop_key = p_shop_key and shopify_id = any (public.batch_row_ids(p_refunds, 'shopify_id')) order by shopify_id for update;
  with marked as (
    update public.refunds r set return_shopify_id = x.return_shopify_id, lines_read = true
      from jsonb_to_recordset(coalesce(p_refunds, '[]')) as x(shopify_id bigint, return_shopify_id bigint)
     where r.shop_key = p_shop_key and r.shopify_id = x.shopify_id
    returning r.shopify_id
  )
  select coalesce(array_agg(shopify_id), '{}') into v_refunds from marked;

  delete from public.refund_line_items rl
   where rl.shop_key = p_shop_key and rl.refund_shopify_id = any (v_refunds)
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_lines, '[]')) as x(shopify_id bigint) where x.shopify_id = rl.shopify_id);
  get diagnostics v_removed = row_count;

  insert into public.refund_line_items as rl (shop_key, shopify_id, refund_shopify_id, line_item_shopify_id, quantity, restock_type, subtotal)
  select p_shop_key, x.shopify_id, x.refund_shopify_id, x.line_item_shopify_id, x.quantity, x.restock_type, x.subtotal
    from jsonb_to_recordset(coalesce(p_lines, '[]')) as x(shopify_id bigint, refund_shopify_id bigint, line_item_shopify_id bigint,
         quantity integer, restock_type text, subtotal numeric)
   where x.refund_shopify_id = any (v_refunds)
  on conflict (shop_key, shopify_id) do update set
    refund_shopify_id = excluded.refund_shopify_id, line_item_shopify_id = excluded.line_item_shopify_id, quantity = excluded.quantity,
    restock_type = excluded.restock_type, subtotal = excluded.subtotal;
  get diagnostics v_lines = row_count;

  return jsonb_build_object('refunds', cardinality(v_refunds), 'skipped', jsonb_array_length(coalesce(p_refunds, '[]')) - cardinality(v_refunds),
    'lines', v_lines, 'lines_removed', v_removed);
end;
$$;

-- from 0032
create or replace function public.ingest_customers(p_shop_key integer, p_customers jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shopify_shop bigint;
  v_written integer := 0;
  v_suppressed integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  if public.ingest_batch_size(p_customers) > 2000 then raise exception 'ingest_batch_too_large'; end if;
  select shopify_shop_id into v_shopify_shop from public.shops where shop_key = p_shop_key;

  select count(*) into v_suppressed
    from jsonb_to_recordset(coalesce(p_customers, '[]')) as x(digest text)
   where exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'customer'
                  and x.digest is not null and s.subject_digest = decode(x.digest, 'hex'));

  insert into public.customers as c (shop_key, shopify_id, orders_count, amount_spent, amount_spent_currency, shopify_created_at, shopify_updated_at, synced_at)
  select p_shop_key, x.shopify_id, x.orders_count, x.amount_spent, x.amount_spent_currency, x.shopify_created_at, x.shopify_updated_at, now()
    from jsonb_to_recordset(coalesce(p_customers, '[]')) as x(shopify_id bigint, orders_count integer, amount_spent numeric,
         amount_spent_currency text, shopify_created_at timestamptz, shopify_updated_at timestamptz, digest text)
   where not exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'customer'
                      and x.digest is not null and s.subject_digest = decode(x.digest, 'hex'))
   order by x.shopify_id
  on conflict (shop_key, shopify_id) do update set
    orders_count = excluded.orders_count, amount_spent = excluded.amount_spent, amount_spent_currency = excluded.amount_spent_currency,
    shopify_created_at = excluded.shopify_created_at, shopify_updated_at = excluded.shopify_updated_at, synced_at = now()
   where c.shopify_updated_at is null or excluded.shopify_updated_at is null or excluded.shopify_updated_at >= c.shopify_updated_at;
  get diagnostics v_written = row_count;

  return jsonb_build_object('customers', v_written, 'suppressed', v_suppressed);
end;
$$;

-- from 0035
create or replace function public.derive_customer_order_facts(p_shop_key integer, p_after bigint default 0, p_limit integer default 2000)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_updated integer := 0;
  v_last bigint;
  v_seen integer := 0;
begin
  perform public.lock_shop_for_ingestion(p_shop_key);
  if p_limit is null or p_limit < 1 or p_limit > 5000 then raise exception 'ingest_batch_too_large'; end if;

  select count(*), max(shopify_id) into v_seen, v_last
    from (select shopify_id from public.customers where shop_key = p_shop_key and shopify_id > coalesce(p_after, 0) order by shopify_id limit p_limit) b;

  perform 1 from public.customers -- by ID (0070a)
    where shop_key = p_shop_key and shopify_id > coalesce(p_after, 0) and shopify_id <= v_last order by shopify_id for no key update;
  with batch as (
    select shopify_id, history_first_order_at from public.customers
     where shop_key = p_shop_key and shopify_id > coalesce(p_after, 0) order by shopify_id limit p_limit
  ), detail as (
    select b.shopify_id, b.history_first_order_at, f.shopify_id as first_id, f.processed_at as first_at, l.processed_at as last_at,
           coalesce((select array_agg(distinct li.product_shopify_id) filter (where li.product_shopify_id is not null)
                       from public.order_line_items li where li.shop_key = p_shop_key and li.order_shopify_id = f.shopify_id), '{}') as products
      from batch b
      left join lateral (select o.shopify_id, o.processed_at from public.orders o
                          where o.shop_key = p_shop_key and o.customer_shopify_id = b.shopify_id and not o.is_test and o.cancelled_at is null
                          order by o.processed_at, o.shopify_id limit 1) f on true
      left join lateral (select o.processed_at from public.orders o
                          where o.shop_key = p_shop_key and o.customer_shopify_id = b.shopify_id and not o.is_test and o.cancelled_at is null
                          order by o.processed_at desc limit 1) l on true
  ), facts as (
    select d.shopify_id, d.last_at,
           case when d.history_first_order_at < coalesce(d.first_at, 'infinity') then null else d.first_id end as first_id,
           case when d.history_first_order_at < coalesce(d.first_at, 'infinity') then d.history_first_order_at else d.first_at end as first_at,
           case when d.history_first_order_at < coalesce(d.first_at, 'infinity') then '{}'::bigint[] else d.products end as products
      from detail d
  )
  update public.customers c
     set first_order_shopify_id = f.first_id, first_order_at = f.first_at, last_order_at = f.last_at,
         first_order_product_shopify_ids = f.products[1:100]
    from facts f
   where c.shop_key = p_shop_key and c.shopify_id = f.shopify_id
     and (c.first_order_shopify_id is distinct from f.first_id or c.first_order_at is distinct from f.first_at
          or c.last_order_at is distinct from f.last_at or c.first_order_product_shopify_ids is distinct from f.products[1:100]);
  get diagnostics v_updated = row_count;

  return jsonb_build_object('updated', v_updated, 'next_after', case when v_seen < p_limit then null else v_last end);
end;
$$;

-- from 0035
create or replace function public.stage_history_orders(p_import uuid, p_run_id text, p_orders jsonb, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop_key integer;
  v_shopify_shop bigint;
  v_start timestamptz;
  v_orders integer := 0;
  v_lines integer := 0;
  v_in_window integer := 0;
  v_suppressed integer := 0;
  v_customers integer := 0;
begin
  -- Key share holds off a takeover (claim locks the row for update) until this batch commits.
  select s.shop_key, s.shopify_shop_id, coalesce(i.window_start, public.retention_window_start()) into v_shop_key, v_shopify_shop, v_start
    from public.shop_imports i join public.shops s on s.id = i.shop_id
   where i.id = p_import and i.status = 'running' and i.trigger_run_id = p_run_id
     for key share of i;
  if v_shop_key is null then raise exception 'import_not_running'; end if;
  perform public.lock_shop_for_ingestion(v_shop_key);
  if public.ingest_batch_size(p_orders, p_lines) > 2000 then raise exception 'ingest_batch_too_large'; end if;

  select count(*) filter (where x.processed_at >= v_start),
         count(*) filter (where x.processed_at < v_start and (
           exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'customer'
                    and x.customer_digest is not null and s.subject_digest = decode(x.customer_digest, 'hex'))
           or exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'order'
                    and x.order_digest is not null and s.subject_digest = decode(x.order_digest, 'hex'))))
    into v_in_window, v_suppressed
    from jsonb_to_recordset(coalesce(p_orders, '[]')) as x(processed_at timestamptz, customer_digest text, order_digest text);

  insert into public.history_stage_orders (import_id, order_shopify_id, processed_at, currency, subtotal, total_discounts, total_tax,
    total_shipping, total_price, total_refunded, customer_digest, is_test, cancelled)
  select p_import, x.shopify_id, x.processed_at, x.currency, coalesce(x.subtotal, 0), coalesce(x.total_discounts, 0), coalesce(x.total_tax, 0),
         coalesce(x.total_shipping, 0), coalesce(x.total_price, 0), coalesce(x.total_refunded, 0),
         case when x.customer_digest is null
                or exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'customer'
                            and s.subject_digest = decode(x.customer_digest, 'hex'))
                or exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'order'
                            and x.order_digest is not null and s.subject_digest = decode(x.order_digest, 'hex'))
              then null else decode(x.customer_digest, 'hex') end,
         coalesce(x.is_test, false), x.cancelled_at is not null
    from jsonb_to_recordset(coalesce(p_orders, '[]')) as x(shopify_id bigint, processed_at timestamptz, currency text, subtotal numeric,
         total_discounts numeric, total_tax numeric, total_shipping numeric, total_price numeric, total_refunded numeric,
         customer_digest text, order_digest text, is_test boolean, cancelled_at timestamptz)
   where x.processed_at < v_start
  on conflict do nothing;
  get diagnostics v_orders = row_count;

  insert into public.history_stage_lines (import_id, line_shopify_id, order_shopify_id, product_shopify_id, quantity, gross, discount, refunded)
  select p_import, l.shopify_id, l.order_shopify_id, l.product_shopify_id, coalesce(l.quantity, 0), coalesce(l.unit_price, 0) * coalesce(l.quantity, 0),
         coalesce(l.total_discount, 0), coalesce(l.refunded_quantity, 0)
    from jsonb_to_recordset(coalesce(p_lines, '[]')) as l(shopify_id bigint, order_shopify_id bigint, product_shopify_id bigint, quantity integer,
         unit_price numeric, total_discount numeric, refunded_quantity integer)
   where exists (select 1 from public.history_stage_orders o where o.import_id = p_import and o.order_shopify_id = l.order_shopify_id)
  on conflict do nothing;
  get diagnostics v_lines = row_count;

  -- The customer's earliest valid history order, as one fact on a customer row that already exists. Suppressed
  -- customers and orders, and orders without a digest to check, are left out.
  perform 1 from public.customers -- by ID (0070a)
    where shop_key = v_shop_key and shopify_id = any (public.batch_row_ids(p_orders, 'customer_shopify_id')) order by shopify_id for update;
  update public.customers c set history_first_order_at = h.first_at
    from (select x.customer_shopify_id, min(x.processed_at) as first_at
            from jsonb_to_recordset(coalesce(p_orders, '[]')) as x(customer_shopify_id bigint, processed_at timestamptz, is_test boolean,
                 cancelled_at timestamptz, customer_digest text, order_digest text)
           where x.processed_at < v_start and x.customer_shopify_id is not null and x.customer_digest is not null
             and not coalesce(x.is_test, false) and x.cancelled_at is null
             and not exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'customer'
                              and s.subject_digest = decode(x.customer_digest, 'hex'))
             and not exists (select 1 from public.redaction_suppressions s where s.shopify_shop_id = v_shopify_shop and s.subject_type = 'order'
                              and x.order_digest is not null and s.subject_digest = decode(x.order_digest, 'hex'))
           group by 1) h
   where c.shop_key = v_shop_key and c.shopify_id = h.customer_shopify_id
     and (c.history_first_order_at is null or h.first_at < c.history_first_order_at);
  get diagnostics v_customers = row_count;

  return jsonb_build_object('orders', v_orders, 'lines', v_lines, 'in_window', v_in_window, 'suppressed', v_suppressed, 'customers', v_customers);
end;
$$;

-- ── A customer's redaction, and the event inbox ───────────────────────────────

-- from 0037
create or replace function public.record_customer_compliance(
  p_topic text, p_shopify_shop_id bigint, p_domain text, p_event_key text, p_triggered_at timestamptz,
  p_customer_shopify_id bigint default null, p_order_ids bigint[] default null,
  p_customer_digest bytea default null, p_order_digests bytea[] default null, p_key_version smallint default 1
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_domain text := lower(btrim(coalesce(p_domain, '')));
  v_orders_named bigint[] := coalesce(p_order_ids, '{}');
  v_event bigint;
  v_request uuid;
  v_key integer;
  v_shopify_shop bigint := p_shopify_shop_id;
  v_customers integer := 0;
  v_orders integer := 0;
  v_inbox integer := 0;
  v_suppressed integer := 0;
  v_held boolean := false;
  v_status text;
  v_resolution text;
  v_shop_id uuid;
  v_customer_orders bigint[] := '{}';
  v_meta integer := 0;
  v_withdrawn integer := 0;
begin
  if p_topic not in ('customers/redact', 'customers/data_request') then raise exception 'unsupported_compliance_topic'; end if;
  insert into public.shop_lifecycle_events (topic, event_key, shopify_shop_id, shop_domain, triggered_at)
  values (p_topic, p_event_key, p_shopify_shop_id, v_domain, p_triggered_at)
  on conflict (topic, event_key) do nothing returning id into v_event;
  if v_event is null then return jsonb_build_object('outcome', 'duplicate'); end if;

  select id, shop_key, shopify_shop_id into v_shop_id, v_key, v_shopify_shop from public.shops
   where (p_shopify_shop_id is not null and shopify_shop_id = p_shopify_shop_id) or myshopify_domain = public.myshopify_domain_or_null(v_domain)
   order by (shopify_shop_id = p_shopify_shop_id) desc nulls last limit 1;
  v_shopify_shop := coalesce(p_shopify_shop_id, v_shopify_shop);

  if p_topic = 'customers/redact' then
    -- The bound workspace first, as every import and sync page takes it (0070a).
    perform 1 from public.workspaces w join public.shop_bindings b on b.workspace_id = w.id and b.released_at is null
      where b.shop_id = v_shop_id for share of w;
    if v_key is not null then
      v_customer_orders := array(select shopify_id from public.orders where shop_key = v_key and customer_shopify_id = p_customer_shopify_id);
      delete from public.customers where shop_key = v_key and shopify_id = p_customer_shopify_id;
      get diagnostics v_customers = row_count;
      perform 1 from public.orders -- by ID (0070a)
        where shop_key = v_key and (customer_shopify_id = p_customer_shopify_id or shopify_id = any (v_orders_named))
        order by shopify_id for update;
      update public.orders
         set customer_shopify_id = null, ship_city = null, ship_city_raw = null, ship_province_code = null
       where shop_key = v_key and (customer_shopify_id = p_customer_shopify_id or shopify_id = any(v_orders_named))
         and (customer_shopify_id is not null or ship_city is not null or ship_city_raw is not null or ship_province_code is not null);
      get diagnostics v_orders = row_count;
    end if;
    -- Inbox payloads about the customer, or carrying one of the named orders, are dropped unprocessed.
    perform 1 from public.webhook_events -- the same events, by ID, as finish_sync_events takes them (0070a)
      where shop_domain = v_domain and payload is not null
        and ((p_customer_shopify_id is not null and (payload -> 'customer' ->> 'id' = p_customer_shopify_id::text
                                                     or (topic like 'customers/%' and payload ->> 'id' = p_customer_shopify_id::text)))
             or (topic like 'orders/%' and payload ->> 'id' = any (v_orders_named::text[])))
      order by id for update;
    update public.webhook_events
       set payload = null, status = 'ignored', processed_at = now(), last_error = 'customer_redacted'
     where shop_domain = v_domain and payload is not null
       and ((p_customer_shopify_id is not null and (payload -> 'customer' ->> 'id' = p_customer_shopify_id::text
                                                    or (topic like 'customers/%' and payload ->> 'id' = p_customer_shopify_id::text)))
            or (topic like 'orders/%' and payload ->> 'id' = any (v_orders_named::text[])));
    get diagnostics v_inbox = row_count;
    -- Meta send logs for the customer's orders, and any export of their data (0037): its file is deleted by the workflow.
    delete from public.capi_events where shop_domain = v_domain and shopify_order_id = any ((v_customer_orders || v_orders_named)::text[]);
    get diagnostics v_meta = row_count;
    update public.compliance_exports
       set status = 'withdrawn', close_reason = 'customer_redacted', closed_at = now(), customer_shopify_id = null, order_ids = '{}'
     where shop_domain = v_domain and status in ('pending', 'exporting', 'ready')
       and ((p_customer_shopify_id is not null and customer_shopify_id = p_customer_shopify_id) or order_ids && v_orders_named);
    get diagnostics v_withdrawn = row_count;
    v_status := 'completed';
    v_resolution := case when v_customers + v_orders + v_inbox + v_meta + v_withdrawn > 0 then 'customer_data_redacted' else 'no_customer_data_held' end;
  else
    v_held := v_key is not null and (
      exists (select 1 from public.customers where shop_key = v_key and shopify_id = p_customer_shopify_id)
      or exists (select 1 from public.orders where shop_key = v_key
                  and (customer_shopify_id = p_customer_shopify_id or (shopify_id = any(v_orders_named) and customer_shopify_id is not null))));
    v_status := case when v_held then 'open' else 'completed' end;
    v_resolution := case when v_held then null else 'no_customer_data_held' end;
  end if;

  update public.shop_lifecycle_events set outcome = coalesce(v_resolution, 'customer_data_held') where id = v_event;
  insert into public.compliance_requests (lifecycle_event_id, topic, shopify_shop_id, shop_domain, received_at, due_at, status, resolution, completed_at)
  values (v_event, p_topic, p_shopify_shop_id, v_domain, now(), now() + interval '30 days', v_status, v_resolution,
          case when v_status = 'completed' then now() end)
  returning id into v_request;

  -- Data held: the export the workflow fulfils, for the shop's current workspace (0037).
  if p_topic = 'customers/data_request' and v_held then
    insert into public.compliance_exports (request_id, shop_domain, workspace_id, customer_shopify_id, order_ids)
    values (v_request, v_domain,
            (select b.workspace_id from public.shop_bindings b where b.shop_id = v_shop_id and b.released_at is null order by b.bound_at desc limit 1),
            p_customer_shopify_id, v_orders_named[1:1000]);
  end if;

  -- Suppressions are recorded whether or not any data was held: a later import must not bring it in.
  if p_topic = 'customers/redact' and v_shopify_shop is not null then
    insert into public.redaction_suppressions (shopify_shop_id, subject_type, subject_digest, key_version, compliance_request_id)
    select v_shopify_shop, d.subject_type, d.digest, coalesce(p_key_version, 1), v_request
      from (select 'customer' as subject_type, p_customer_digest as digest
            union all select 'order', unnest(coalesce(p_order_digests, '{}'))) d
     where d.digest is not null
    on conflict do nothing;
    get diagnostics v_suppressed = row_count;
  end if;

  return jsonb_build_object('outcome', v_status, 'compliance_request_id', v_request, 'resolution', v_resolution,
    'redacted', jsonb_build_object('customers', v_customers, 'orders', v_orders, 'inbox', v_inbox, 'meta_events', v_meta, 'exports_withdrawn', v_withdrawn),
    'suppressed', v_suppressed);
end;
$$;

-- from 0040
create or replace function public.finish_sync_events(p_run_id text, p_processed uuid[], p_failed jsonb, p_max_attempts integer default 8)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_processed integer := 0;
  v_failed integer := 0;
  v_dead integer := 0;
begin
  -- Every event of the batch, processed or failed, by ID (0070a).
  perform 1 from public.webhook_events
    where id = any (p_processed || array(select (x ->> 'id')::uuid from jsonb_array_elements(coalesce(p_failed, '[]')) x))
    order by id for update;
  update public.webhook_events
     set status = 'processed', processed_at = now(), payload = null, last_error = null, claimed_by = null, claimed_at = null
   where id = any(coalesce(p_processed, '{}')) and status = 'processing' and claimed_by = p_run_id;
  get diagnostics v_processed = row_count;

  with failed as (
    select x.id, left(coalesce(x.error, 'unknown'), 2000) as error from jsonb_to_recordset(coalesce(p_failed, '[]')) as x(id uuid, error text)
  ), ended as (
    update public.webhook_events w
       set status = case when w.attempts >= p_max_attempts then 'dead' else 'failed' end,
           last_error = failed.error, claimed_by = null, claimed_at = null,
           next_attempt_at = now() + make_interval(secs => least(3600, 30 * power(2, greatest(w.attempts - 1, 0)))::integer)
      from failed
     where w.id = failed.id and w.status = 'processing' and w.claimed_by = p_run_id
    returning w.status
  )
  select count(*), count(*) filter (where status = 'dead') into v_failed, v_dead from ended;
  return jsonb_build_object('processed', v_processed, 'failed', v_failed - v_dead, 'dead', v_dead);
end;
$$;

-- ── Erasures ──────────────────────────────────────────────────────────────────

-- from 0067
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

-- from 0066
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

-- from 0066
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

-- from 0016
create or replace function public.disconnect_shop_installation(p_shop text)
returns integer language plpgsql set search_path = public as $$
declare
  shop text := public.normalize_shop_host(p_shop);
  users text[];
  assignments text;
begin
  select coalesce(array_agg(clerk_user_id), '{}') into users
    from public.user_integrations
   where shop in (public.normalize_shop_host(shopify_store_url), public.normalize_shop_host(shop_domain));
  if shop is null or cardinality(users) = 0 then return 0; end if;

  -- The refresh locks before the integration rows, as both erasures take them (0070a).
  perform 1 from public.shopify_refresh_locks where user_id = any (users) order by user_id for update;
  select string_agg(format('%I = null', column_name), ', ') into assignments
    from information_schema.columns
   where table_schema = 'public' and table_name = 'user_integrations'
     and column_name = any(array['shopify_access_token', 'access_token', 'shopify_refresh_token',
       'refresh_token', 'shopify_token_expires_at', 'token_expires_at', 'shopify_webhook_id']);
  execute format('update public.user_integrations set %s, shopify_uninstalled_at = now() where clerk_user_id = any($1)', assignments)
    using users;
  delete from public.shopify_refresh_locks where user_id = any(users);
  return cardinality(users);
end;
$$;

-- ── A workspace, shop or purchase lock that was taken after another row ───────

-- from 0013
create or replace function public.finalize_brief_version(
  p_user_id text, p_campaign_id uuid, p_version_id uuid, p_context jsonb, p_copy jsonb, p_status text
) returns void language plpgsql set search_path = public as $$
declare
  v public.campaign_brief_versions%rowtype;
  context jsonb;
begin
  perform public.lock_campaign_workspace(p_user_id, p_campaign_id); -- before the campaign (0070a)
  perform 1 from public.campaigns where id = p_campaign_id and clerk_user_id = p_user_id for update;
  if not found then raise exception 'campaign_not_found'; end if;
  select * into v from public.campaign_brief_versions where id = p_version_id and campaign_id = p_campaign_id and clerk_user_id = p_user_id;
  if not found then raise exception 'version_not_found'; end if;
  -- Keep immutable generation evidence; only user selections can be updated here.
  context := coalesce(v.brief_data, '{}'::jsonb) || coalesce(p_context, '{}'::jsonb);
  if v.brief_data is not null then
    context := context || (v.brief_data - 'selectedCta' - 'selectedDuration' - 'selectedStrategyIndex' - 'selectedIntlStrategyIndex' - 'budget_plan');
  end if;
  context := context || jsonb_build_object('generatedCopy', jsonb_build_object(
    'headline', v.headline, 'primaryText', v.primary_text, 'description', v.description, 'cta', v.cta, 'copywriterNote', v.copywriter_note));
  update public.campaign_brief_versions set is_selected = (id = p_version_id) where campaign_id = p_campaign_id and clerk_user_id = p_user_id;
  update public.campaign_brief_versions set brief_data = context where id = p_version_id;
  update public.campaigns set brief_data = context, headline = v.headline, primary_text = v.primary_text,
    description = v.description, cta = coalesce(context->>'selectedCta', v.cta), copywriter_note = v.copywriter_note,
    status = case when p_status = 'complete' then 'complete' else status end, updated_at = now()
    where id = p_campaign_id and clerk_user_id = p_user_id;
end;
$$;

-- from 0021
create or replace function public.reverse_credit_entry(p_entry bigint, p_idempotency_key text, p_actor text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_entry public.credit_ledger%rowtype;
  v_result jsonb;
begin
  if coalesce(btrim(p_reason), '') = '' or coalesce(btrim(p_actor), '') = '' then raise exception 'reversal_actor_and_reason_required'; end if;
  if coalesce(btrim(p_idempotency_key), '') = '' then raise exception 'idempotency_key_required'; end if;
  select * into v_entry from public.credit_ledger where id = p_entry;
  if not found then raise exception 'ledger_entry_not_found'; end if;
  if v_entry.entry_type in ('reversal', 'refund', 'opening_balance') then raise exception 'entry_not_reversible'; end if;
  perform 1 from public.provider_purchases where ledger_entry_id = p_entry for update; -- before the credit account (0070a)
  perform 1 from public.credit_accounts where workspace_id = v_entry.workspace_id for update;
  if exists (select 1 from public.credit_ledger where reverses_entry_id = p_entry and idempotency_key <> 'reverse:' || p_idempotency_key) then
    raise exception 'entry_already_reversed';
  end if;
  if v_entry.external_reference is not null and exists (
       select 1 from public.credit_ledger where entry_type = 'refund' and provider = v_entry.provider
          and metadata ->> 'refunds' = v_entry.external_reference) then
    raise exception 'entry_partially_refunded';
  end if;
  v_result := public.apply_credit_mutation(v_entry.workspace_id, 'reversal', -v_entry.quantity, 'reverse:' || p_idempotency_key,
    p_actor, v_entry.shop_id, v_entry.provider, v_entry.external_reference, p_reason,
    jsonb_build_object('reversed_type', v_entry.entry_type), p_entry);
  if v_entry.entry_type in ('purchase', 'subscription_grant') then
    update public.provider_purchases set review_status = 'reversed', updated_at = now() where ledger_entry_id = p_entry;
  end if;
  return v_result;
end;
$$;

-- from 0020
create or replace function public.store_refreshed_shop_credential(p_shop uuid, p_holder uuid, p_expected_version bigint, p_credential jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_access jsonb := public.sealed_part(p_credential, 'access');
  v_refresh jsonb := public.sealed_part(p_credential, 'refresh');
  v_version bigint;
  v_workspace uuid;
begin
  if v_access is null then raise exception 'credential_incomplete'; end if;
  if not public.hold_shop_lease('refresh:' || p_shop::text, p_holder) then
    return jsonb_build_object('outcome', 'lease_lost');
  end if;
  -- The shop and workspace before the credential (0070a).
  perform public.lock_shop_then_workspace(p_shop, (select workspace_id from public.shop_credentials where shop_id = p_shop));
  update public.shop_credentials set
    key_version = (p_credential ->> 'key_version')::int,
    access_ciphertext = decode(v_access ->> 'ciphertext', 'base64'), access_nonce = decode(v_access ->> 'nonce', 'base64'), access_tag = decode(v_access ->> 'tag', 'base64'),
    refresh_ciphertext = decode(v_refresh ->> 'ciphertext', 'base64'), refresh_nonce = decode(v_refresh ->> 'nonce', 'base64'), refresh_tag = decode(v_refresh ->> 'tag', 'base64'),
    access_expires_at = (p_credential ->> 'access_expires_at')::timestamptz, refresh_expires_at = (p_credential ->> 'refresh_expires_at')::timestamptz,
    scopes = coalesce(p_credential ->> 'scopes', scopes), status = 'active', version = version + 1,
    refreshed_at = now(), updated_at = now(), last_error = null
   where shop_id = p_shop and version = p_expected_version and public.workspace_can_operate(workspace_id)
  returning version, workspace_id into v_version, v_workspace;
  if not found then return jsonb_build_object('outcome', 'stale'); end if;
  perform public.log_workspace_event(v_workspace, p_shop, 'credential_refreshed', null, 'system', null,
    jsonb_build_object('version', v_version, 'key_version', (p_credential ->> 'key_version')::int));
  return jsonb_build_object('outcome', 'stored', 'version', v_version);
end;
$$;

-- from 0020
create or replace function public.record_shop_refresh_failure(p_shop uuid, p_expected_version bigint, p_dead boolean, p_error text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_workspace uuid;
begin
  -- The shop and workspace before the credential (0070a).
  perform public.lock_shop_then_workspace(p_shop, (select workspace_id from public.shop_credentials where shop_id = p_shop));
  update public.shop_credentials
     set status = case when p_dead then 'refresh_failed' else status end, last_error = left(p_error, 120), updated_at = now()
   where shop_id = p_shop and version = p_expected_version
  returning workspace_id into v_workspace;
  if not found then return false; end if;
  if p_dead then
    perform public.log_workspace_event(v_workspace, p_shop, 'credential_refresh_failed', null, 'system', null,
      jsonb_build_object('error', left(p_error, 120)));
  end if;
  return true;
end;
$$;

-- from 0018
create or replace function public.request_ownership_transfer(p_domain text, p_requester text, p_target_workspace uuid default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop uuid;
  v_from public.workspaces%rowtype;
  v_target public.workspaces%rowtype;
  v_id uuid;
begin
  if coalesce(btrim(p_requester), '') = '' then raise exception 'workspace_access_denied'; end if;
  select id into v_shop from public.shops where myshopify_domain = public.myshopify_domain_or_null(p_domain);
  select w.* into v_from from public.shop_bindings b join public.workspaces w on w.id = b.workspace_id
   where b.shop_id = v_shop and b.released_at is null;
  if not found then raise exception 'shop_not_bound'; end if;
  if v_from.owner_clerk_user_id = p_requester then raise exception 'already_owner'; end if;
  if v_from.status not in ('active', 'disconnected') then raise exception 'shop_not_transferable'; end if;
  if p_target_workspace is not null then
    select * into v_target from public.workspaces where id = p_target_workspace;
    if not found or v_target.owner_clerk_user_id <> p_requester then raise exception 'workspace_access_denied'; end if;
    if v_target.status <> 'active' or exists (select 1 from public.shop_bindings where workspace_id = v_target.id and released_at is null) then
      raise exception 'target_workspace_ineligible';
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('omnitarget:transfer:' || v_shop::text, 0));
  perform public.lock_shop_then_workspace(v_shop, v_from.id); -- before the transfer rows (0070a)
  update public.ownership_transfers set status = 'expired', closed_at = now()
   where shop_id = v_shop and status in ('requested', 'verified', 'approved') and expires_at < now();
  if exists (select 1 from public.ownership_transfers where shop_id = v_shop and status in ('requested', 'verified', 'approved')) then
    raise exception 'transfer_already_open';
  end if;
  insert into public.ownership_transfers (shop_id, from_workspace_id, to_workspace_id, requested_by_clerk_user_id, reason)
  values (v_shop, v_from.id, p_target_workspace, p_requester, p_reason) returning id into v_id;
  perform public.log_workspace_event(v_from.id, v_shop, 'transfer_requested', p_requester, 'user', null,
    jsonb_build_object('transfer_id', v_id, 'to_workspace_id', p_target_workspace));
  return jsonb_build_object('outcome', 'requested', 'transfer_id', v_id);
end;
$$;

-- from 0018
create or replace function public.verify_ownership_transfer(p_transfer uuid, p_requester text, p_domain text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_t public.ownership_transfers%rowtype;
begin
  -- The shop and its workspace before the transfer row (0070a).
  perform public.lock_shop_then_workspace(t.shop_id, t.from_workspace_id) from public.ownership_transfers t where t.id = p_transfer;
  select * into v_t from public.ownership_transfers where id = p_transfer for update;
  if not found or v_t.requested_by_clerk_user_id <> p_requester then raise exception 'transfer_access_denied'; end if;
  if v_t.status <> 'requested' or v_t.expires_at < now() then raise exception 'transfer_not_verifiable'; end if;
  if not exists (select 1 from public.shops where id = v_t.shop_id and myshopify_domain = public.myshopify_domain_or_null(p_domain)) then
    raise exception 'transfer_shop_mismatch';
  end if;
  update public.ownership_transfers set status = 'verified', shopify_verified_at = now() where id = p_transfer;
  perform public.log_workspace_event(v_t.from_workspace_id, v_t.shop_id, 'transfer_verified', p_requester, 'oauth', null, jsonb_build_object('transfer_id', p_transfer));
  return jsonb_build_object('outcome', 'verified');
end;
$$;

-- from 0018
create or replace function public.approve_ownership_transfer(p_transfer uuid, p_approver text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_t public.ownership_transfers%rowtype;
begin
  -- The shop and its workspace before the transfer row (0070a).
  perform public.lock_shop_then_workspace(t.shop_id, t.from_workspace_id) from public.ownership_transfers t where t.id = p_transfer;
  select * into v_t from public.ownership_transfers where id = p_transfer for update;
  if not found then raise exception 'transfer_not_found'; end if;
  if not exists (select 1 from public.workspaces w join public.shop_bindings b on b.workspace_id = w.id and b.released_at is null
                  where w.id = v_t.from_workspace_id and b.shop_id = v_t.shop_id and w.owner_clerk_user_id = p_approver) then
    raise exception 'transfer_access_denied';
  end if;
  if v_t.status <> 'verified' or v_t.expires_at < now() then raise exception 'transfer_not_approvable'; end if;
  update public.ownership_transfers set status = 'approved', approved_at = now(), approved_by_clerk_user_id = p_approver where id = p_transfer;
  perform public.log_workspace_event(v_t.from_workspace_id, v_t.shop_id, 'transfer_approved', p_approver, 'user', null, jsonb_build_object('transfer_id', p_transfer));
  return jsonb_build_object('outcome', 'approved');
end;
$$;

-- from 0018
create or replace function public.cancel_ownership_transfer(p_transfer uuid, p_actor text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_t public.ownership_transfers%rowtype;
begin
  -- The shop and its workspace before the transfer row (0070a).
  perform public.lock_shop_then_workspace(t.shop_id, t.from_workspace_id) from public.ownership_transfers t where t.id = p_transfer;
  select * into v_t from public.ownership_transfers where id = p_transfer for update;
  if not found then raise exception 'transfer_not_found'; end if;
  if v_t.requested_by_clerk_user_id <> p_actor and not exists (
       select 1 from public.workspaces where id = v_t.from_workspace_id and owner_clerk_user_id = p_actor) then
    raise exception 'transfer_access_denied';
  end if;
  if v_t.status not in ('requested', 'verified', 'approved') then return jsonb_build_object('outcome', v_t.status); end if;
  update public.ownership_transfers set status = 'cancelled', closed_at = now() where id = p_transfer;
  perform public.log_workspace_event(v_t.from_workspace_id, v_t.shop_id, 'transfer_cancelled', p_actor, 'user', null, jsonb_build_object('transfer_id', p_transfer));
  return jsonb_build_object('outcome', 'cancelled');
end;
$$;

-- from 0018
create or replace function public.complete_ownership_transfer(p_transfer uuid, p_requester text, p_shopify_shop_id bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_t public.ownership_transfers%rowtype;
  v_to public.workspaces%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('omnitarget:shop:' || p_shopify_shop_id::text, 0));
  -- The shop and its workspace before the transfer row (0070a).
  perform public.lock_shop_then_workspace(t.shop_id, t.from_workspace_id) from public.ownership_transfers t where t.id = p_transfer;
  select * into v_t from public.ownership_transfers where id = p_transfer for update;
  if not found or v_t.requested_by_clerk_user_id <> p_requester then raise exception 'transfer_access_denied'; end if;
  if v_t.status <> 'approved' or v_t.expires_at < now() then raise exception 'transfer_not_approved'; end if;
  if not exists (select 1 from public.shops where id = v_t.shop_id and shopify_shop_id = p_shopify_shop_id) then raise exception 'transfer_shop_mismatch'; end if;

  if v_t.to_workspace_id is null then
    insert into public.workspaces (owner_clerk_user_id) values (p_requester) returning * into v_to;
    perform public.log_workspace_event(v_to.id, v_t.shop_id, 'provisioned', p_requester, 'oauth', null, jsonb_build_object('transfer_id', p_transfer));
    update public.ownership_transfers set to_workspace_id = v_to.id where id = p_transfer;
  else
    select * into v_to from public.workspaces where id = v_t.to_workspace_id for update;
    if v_to.owner_clerk_user_id <> p_requester or v_to.status <> 'active'
       or exists (select 1 from public.shop_bindings where workspace_id = v_to.id and released_at is null) then
      raise exception 'target_workspace_ineligible';
    end if;
  end if;

  update public.shop_bindings set released_at = now(), release_reason = 'ownership_transferred', transfer_id = p_transfer
   where shop_id = v_t.shop_id and workspace_id = v_t.from_workspace_id and released_at is null;
  if not found then raise exception 'transfer_binding_changed'; end if;
  insert into public.shop_bindings (shop_id, workspace_id, bound_by_clerk_user_id, transfer_id)
  values (v_t.shop_id, v_to.id, p_requester, p_transfer);
  update public.workspaces set status = 'active', status_changed_at = now(), last_connected_at = now() where id = v_to.id;
  update public.ownership_transfers set status = 'completed', completed_at = now(), closed_at = now() where id = p_transfer;
  perform public.log_workspace_event(v_t.from_workspace_id, v_t.shop_id, 'transfer_completed', p_requester, 'oauth', null, jsonb_build_object('transfer_id', p_transfer, 'role', 'released'));
  perform public.log_workspace_event(v_to.id, v_t.shop_id, 'transfer_completed', p_requester, 'oauth', null, jsonb_build_object('transfer_id', p_transfer, 'role', 'received'));
  return jsonb_build_object('outcome', 'completed', 'workspace_id', v_to.id, 'previous_workspace_id', v_t.from_workspace_id);
end;
$$;

-- from 0020
create or replace function public.clear_meta_connection(p_workspace uuid, p_actor text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.workspaces where id = p_workspace and owner_clerk_user_id = p_actor) then
    raise exception 'workspace_access_denied';
  end if;
  -- The workspace before its Meta rows: shop/redact holds it when its trigger deletes them (0070a).
  perform 1 from public.workspaces where id = p_workspace for key share;
  perform 1 from public.workspace_meta_credentials where workspace_id = p_workspace order by kind for update;
  delete from public.workspace_meta_credentials where workspace_id = p_workspace;
  delete from public.workspace_meta_connections where workspace_id = p_workspace;
  perform public.log_workspace_event(p_workspace, null, 'meta_disconnected', p_actor, 'user', null, '{}'::jsonb);
  return jsonb_build_object('outcome', 'cleared');
end;
$$;

-- from 0020
create or replace function public.store_meta_connection(
  p_workspace uuid, p_actor text, p_user_credential jsonb, p_page_credential jsonb, p_connection jsonb
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.meta_workspace_writable(p_workspace, p_actor) then raise exception 'workspace_access_denied'; end if;
  if p_user_credential is null then raise exception 'credential_required'; end if;
  -- The workspace before its Meta rows: shop/redact holds it when its trigger deletes them (0070a).
  perform 1 from public.workspaces where id = p_workspace for key share;
  perform 1 from public.workspace_meta_credentials where workspace_id = p_workspace order by kind for update;
  perform public.store_meta_credential(p_workspace, 'user', p_user_credential);
  perform public.store_meta_credential(p_workspace, 'page', p_page_credential);
  insert into public.workspace_meta_connections as m (workspace_id, ad_accounts, pages, ad_account_id, pixel_id, business_id, page_id, page_name)
  values (p_workspace, coalesce(p_connection -> 'ad_accounts', '[]'::jsonb), coalesce(p_connection -> 'pages', '[]'::jsonb),
          p_connection ->> 'ad_account_id', p_connection ->> 'pixel_id', p_connection ->> 'business_id',
          p_connection ->> 'page_id', p_connection ->> 'page_name')
  on conflict (workspace_id) do update set
    ad_accounts = excluded.ad_accounts, pages = excluded.pages, ad_account_id = excluded.ad_account_id, pixel_id = excluded.pixel_id,
    business_id = excluded.business_id, page_id = excluded.page_id, page_name = excluded.page_name,
    connected_at = now(), updated_at = now();
  perform public.log_workspace_event(p_workspace, null, 'meta_connected', p_actor, 'oauth', null,
    jsonb_build_object('key_version', (p_user_credential ->> 'key_version')::int));
  return jsonb_build_object('outcome', 'stored');
end;
$$;
