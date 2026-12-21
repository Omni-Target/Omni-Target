-- 0070: evidence capture without a brief (OT-ONEOFF-01, PR B; approval RA-3, A1 prerequisite 1).
--
-- store_evidence_package stores a Task 4 evidence package outside commit_brief_generation, so a package can exist for
-- a product before any brief, without a model call or a credit (src/modules/briefs/evidence-package/capture.ts). The
-- package is the one the brief route builds (buildEvidencePackage, unchanged format), sealed with no economics or
-- assessment run. The policy service can then assess that named package (assessProductPolicy's packageSha256).
--
--  - Scope: the same as brief_evidence_source. The workspace is active and the actor owns it, it has a shop binding,
--    and the product is in that shop's mirror. Anything else returns null: an unknown product and another workspace's
--    look the same. The package's own workspace, shop and product must be those (evidence_package_scope).
--  - The table's checks verify the hash and the identity columns, as for the commit. Insert on conflict (sha256) do
--    nothing: storing the same package again changes nothing and reports created = false.
--  - Compliance deletion: the workspace row is read FOR SHARE, so a capture and process_workspace_deletion (which
--    takes it FOR UPDATE) never interleave. A capture waiting on a deletion sees the deleted workspace and stores nothing.
--  - EXECUTE for service_role only. Browser roles cannot call it, as with the 0066 functions.
--
-- For the merchant flow only. It is not used for G2, and it is applied to staging only after the G2 report is
-- archived, as a separately approved step (OA-6).
--
-- 0066's grant comment ("Written only by commit_brief_generation") predates this function and is left as applied:
-- since 0070, brief_evidence_packages is written by commit_brief_generation and store_evidence_package.
--
-- Additive: one function. Existing rows and functions are unchanged. Down drops the function; packages stored by it
-- stay (they are append-only, and compliance deletion covers them).

create or replace function public.store_evidence_package(p_workspace uuid, p_actor text, p_product bigint, p_package jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop_key integer;
  v_sha text;
  v_canonical text;
  v_package jsonb;
  v_rows integer;
begin
  if p_workspace is null or p_actor is null or p_product is null or p_product <= 0 then return null; end if;
  select s.shop_key into v_shop_key
    from public.workspaces w
    join public.shop_bindings b on b.workspace_id = w.id and b.released_at is null
    join public.shops s on s.id = b.shop_id
   where w.id = p_workspace and w.owner_clerk_user_id = p_actor and w.status = 'active'
     for share of w;
  if not found then return null; end if;
  if not exists (select 1 from public.products p where p.shop_key = v_shop_key and p.shopify_id = p_product) then return null; end if;

  v_sha := p_package ->> 'sha256';
  v_canonical := p_package ->> 'canonical';
  if v_sha is null or v_canonical is null then raise exception 'evidence_package_invalid'; end if;
  begin
    v_package := v_canonical::jsonb;
  exception when others then
    raise exception 'evidence_package_invalid';
  end;
  if jsonb_typeof(v_package) is distinct from 'object'
     or v_package #>> '{workspace,id}' is distinct from p_workspace::text
     or v_package #>> '{shop,shop_key}' is distinct from v_shop_key::text
     or v_package #>> '{product,shopify_id}' is distinct from p_product::text then
    raise exception 'evidence_package_scope';
  end if;

  -- The table's checks verify the hash and that the columns match the package.
  insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
  values (v_sha, p_workspace, v_shop_key, p_product, (v_package ->> 'schema_version')::smallint, (v_package ->> 'captured_at')::timestamptz, v_canonical)
  on conflict (sha256) do nothing;
  get diagnostics v_rows = row_count;
  return jsonb_build_object('sha256', v_sha, 'created', v_rows = 1);
end $$;

revoke all on function public.store_evidence_package(uuid, text, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.store_evidence_package(uuid, text, bigint, jsonb) to service_role;
