-- 0069: the five ruleset lifecycle functions move from service_role to a dedicated policy_operator role (Phase 6.5,
-- task 6.5-6 close-out, PR 1; decision D1, approved by the owner on 2026-12-16).
--
-- 0068 granted policy_register_ruleset, policy_approve_ruleset, policy_activate_ruleset, policy_retire_ruleset and
-- policy_record_ruleset_review to service_role, the application's runtime role. Every deployed process that holds the
-- service-role key could therefore register, approve, activate and retire rulesets and record freshness reviews through
-- the REST API, outside the operator command and its authority checks (finding B-1). 0067 and 0068 are already applied
-- to staging and are not edited; the 0067 comment "operator only: no application role may call them" is corrected here.
--
-- After 0069:
--   - policy_operator cannot log in, inherits nothing, and holds nothing but USAGE on schema public and EXECUTE on the
--     five functions. It can read no table and call no other policy function.
--   - Only the migration role (postgres) can become it, by an explicit SET ROLE, and without inheriting it. The operator
--     command (scripts/ops/policy/staging.ts, withOperatorRole) connects as postgres and runs
--     `set local role policy_operator` inside its verified transaction.
--   - No API role (authenticator, anon, authenticated, service_role) can execute the five functions or become
--     policy_operator. A service-role call is refused by permission (SQLSTATE 42501).
--   - The five functions stay owned by postgres and stay SECURITY DEFINER with their search_path; their bodies do not
--     change. The runtime functions, policy_ruleset_oldest_source_review (the service's freshness read) included, keep
--     service_role. The internal helpers stay unexecutable by every application role.
--   - Residual: as their owner, postgres can still execute or re-grant the five functions. That is the database
--     administrator's boundary: its credential is never configured in the application runtime.
--
-- PostgreSQL 17 (Supabase model, postgres NOSUPERUSER CREATEROLE): creating the role gives its creator an automatic
-- ADMIN membership without INHERIT or SET (createrole_self_grant is empty). The explicit grant below adds SET only.
-- Neither membership gives postgres the role's privileges without an explicit SET ROLE. On CI's plain postgres:17,
-- postgres is a superuser and no automatic membership is created.
--
-- The migration fails, and so rolls back, rather than leave a wrong grant: an existing policy_operator with unexpected
-- attributes, memberships or privileges is refused, and the self-check at the end verifies the exact matrix: each
-- function's ACL holds, besides the owner's entry, only policy_operator's EXECUTE without grant option, and the role's
-- privilege on schema public is USAGE without grant option, with no effective CREATE there (PUBLIC's included).
--
-- Rolling back (0069_policy_operator_role.down.sql) grants the five functions back to service_role and so REOPENS B-1.
-- See supabase/migrations/README.md, "0069 and the policy operator role", for the governance a rollback needs.

-- ── 1. The role ───────────────────────────────────────────────────────────────

do $$
declare
  r pg_roles%rowtype;
begin
  select * into r from pg_roles where rolname = 'policy_operator';
  if not found then
    create role policy_operator nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  elsif r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolreplication or r.rolbypassrls or r.rolinherit then
    raise exception 'policy_operator exists with unexpected attributes';
  elsif exists (select 1 from pg_auth_members m where m.member = r.oid) then
    raise exception 'policy_operator exists and is a member of another role';
  elsif exists (select 1 from pg_auth_members m join pg_roles x on x.oid = m.member
                 where m.roleid = r.oid and x.rolname <> 'postgres') then
    raise exception 'policy_operator exists with a member other than postgres';
  elsif exists (select 1 from pg_shdepend d where d.refclassid = 'pg_authid'::regclass and d.refobjid = r.oid
                   and d.deptype = 'o') then
    raise exception 'policy_operator exists and owns objects';
  end if;
end $$;

-- Only postgres may become the operator, by SET ROLE; it inherits nothing from it.
grant policy_operator to postgres with inherit false, set true;

grant usage on schema public to policy_operator;

-- ── 2. The five lifecycle functions: policy_operator only ─────────────────────

revoke all on function
  public.policy_register_ruleset(text, integer, text, text, text, text, text, text),
  public.policy_approve_ruleset(text, integer, text, text, text),
  public.policy_activate_ruleset(text, integer, text, text, text, text),
  public.policy_retire_ruleset(text, integer, text, text),
  public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)
  from public, anon, authenticated, service_role;

grant execute on function
  public.policy_register_ruleset(text, integer, text, text, text, text, text, text),
  public.policy_approve_ruleset(text, integer, text, text, text),
  public.policy_activate_ruleset(text, integer, text, text, text, text),
  public.policy_retire_ruleset(text, integer, text, text),
  public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)
  to policy_operator;

-- ── 3. Self-check: the exact matrix, or the migration rolls back ──────────────

do $$
declare
  fn text;
  role text;
  operator oid := 'policy_operator'::regrole;
  lifecycle text[] := array[
    'public.policy_register_ruleset(text, integer, text, text, text, text, text, text)',
    'public.policy_approve_ruleset(text, integer, text, text, text)',
    'public.policy_activate_ruleset(text, integer, text, text, text, text)',
    'public.policy_retire_ruleset(text, integer, text, text)',
    'public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)'];
  api_roles text[] := array['service_role', 'anon', 'authenticated', 'authenticator'];
  unexpected text;
  expected int;
begin
  foreach fn in array lifecycle loop
    if not exists (select 1 from pg_proc p where p.oid = fn::regprocedure and p.prosecdef
                     and pg_get_userbyid(p.proowner) = 'postgres') then
      raise exception '% is no longer a security-definer function owned by postgres', fn;
    end if;
    if not has_function_privilege('policy_operator', fn, 'execute') then
      raise exception '% is not executable by policy_operator', fn;
    end if;
    foreach role in array api_roles loop
      if exists (select 1 from pg_roles where rolname = role) and has_function_privilege(role, fn, 'execute') then
        raise exception '% is still executable by %', fn, role;
      end if;
    end loop;
    -- The ACL, read with the default when none is stored (a NULL ACL means PUBLIC executes): besides the owner's entry,
    -- exactly one, policy_operator's EXECUTE without grant option. Not PUBLIC (grantee 0), no other role, no other
    -- privilege, and no grant option, which an existing policy_operator could hold and the grant above would keep.
    select string_agg(format('%s %s%s', case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
                             a.privilege_type, case when a.is_grantable then ' with grant option' else '' end),
                      ', ' order by a.grantee, a.privilege_type)
             filter (where not (a.grantee = operator and a.privilege_type = 'EXECUTE' and not a.is_grantable)),
           count(*) filter (where a.grantee = operator and a.privilege_type = 'EXECUTE' and not a.is_grantable)
      into unexpected, expected
      from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.oid = fn::regprocedure and a.grantee <> p.proowner;
    if unexpected is not null then
      raise exception '%: the ACL is not exact: % (besides the owner, only policy_operator EXECUTE without grant option)',
        fn, unexpected;
    end if;
    if expected <> 1 then
      raise exception '%: the ACL is not exact: % policy_operator EXECUTE entries without grant option, not 1', fn, expected;
    end if;
  end loop;

  -- Schema public: policy_operator holds USAGE without grant option and nothing more (an existing role could hold
  -- CREATE or the grant option, which the grant above would keep).
  select string_agg(format('%s%s', a.privilege_type, case when a.is_grantable then ' with grant option' else '' end),
                    ', ' order by a.privilege_type)
           filter (where a.privilege_type <> 'USAGE' or a.is_grantable),
         count(*) filter (where a.privilege_type = 'USAGE' and not a.is_grantable)
    into unexpected, expected
    from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
   where n.oid = 'public'::regnamespace and a.grantee = operator;
  if unexpected is not null or expected = 0 then
    raise exception 'policy_operator''s privileges on schema public are not exactly USAGE without grant option: %',
      coalesce(unexpected, 'no USAGE');
  end if;
  -- And its effective privilege: the direct check above cannot see CREATE that PUBLIC holds, which every role has.
  if has_schema_privilege('policy_operator', 'public', 'CREATE') then
    raise exception 'policy_operator has effective CREATE on schema public (through PUBLIC or a role it belongs to)';
  end if;

  if not has_function_privilege('service_role', 'public.policy_ruleset_oldest_source_review(bigint)', 'execute') then
    raise exception 'service_role lost the runtime freshness read';
  end if;

  -- Membership: postgres alone, SET without INHERIT; policy_operator is a member of nothing.
  if exists (select 1 from pg_auth_members m where m.member = operator) then
    raise exception 'policy_operator is a member of another role';
  end if;
  if exists (select 1 from pg_auth_members m where m.roleid = operator and m.member <> 'postgres'::regrole) then
    raise exception 'a role other than postgres is a member of policy_operator';
  end if;
  if exists (select 1 from pg_auth_members m where m.roleid = operator and m.inherit_option) then
    raise exception 'a member inherits policy_operator';
  end if;
  if not exists (select 1 from pg_auth_members m where m.roleid = operator and m.member = 'postgres'::regrole and m.set_option) then
    raise exception 'postgres cannot SET ROLE policy_operator';
  end if;
  foreach role in array api_roles loop
    if exists (select 1 from pg_roles where rolname = role) and pg_has_role(role, 'policy_operator', 'member') then
      raise exception '% can become policy_operator', role;
    end if;
  end loop;

  -- Privileges: USAGE on schema public and EXECUTE on the five, nothing else, in any database.
  if exists (select 1 from pg_shdepend d
              where d.refclassid = 'pg_authid'::regclass and d.refobjid = operator
                and not (d.deptype = 'a' and d.dbid = (select oid from pg_database where datname = current_database())
                         and ((d.classid = 'pg_namespace'::regclass and d.objid = 'public'::regnamespace)
                              or (d.classid = 'pg_proc'::regclass and d.objid = any (lifecycle::regprocedure[]::oid[]))))) then
    raise exception 'policy_operator holds a privilege or object beyond USAGE on public and EXECUTE on the five functions';
  end if;
end $$;
