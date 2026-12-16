-- Read-only verification of migration 0069 (the policy_operator role). One SELECT, no psql meta-commands, so it runs
-- unchanged in supabase/tests/policy.db.test.mjs (CI's plain postgres:17, where postgres is a superuser) and with
--   psql "<local url>" -v ON_ERROR_STOP=1 -f supabase/tests/sql/0069_policy_operator_role.verify.sql
-- on a Supabase-model database built as non-superuser postgres. Every row must have ok = true. Roles that do not exist
-- (CI has no authenticator) are skipped, never assumed. It writes nothing and changes no setting.
with lifecycle(fn) as (
  values ('public.policy_register_ruleset(text, integer, text, text, text, text, text, text)'::regprocedure),
         ('public.policy_approve_ruleset(text, integer, text, text, text)'::regprocedure),
         ('public.policy_activate_ruleset(text, integer, text, text, text, text)'::regprocedure),
         ('public.policy_retire_ruleset(text, integer, text, text)'::regprocedure),
         ('public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text)'::regprocedure)
), operator as (
  select r.* from pg_roles r where r.rolname = 'policy_operator'
), api_roles as (
  select r.oid, r.rolname from (values ('service_role'), ('anon'), ('authenticated'), ('authenticator')) v(name)
    join pg_roles r on r.rolname = v.name
), checks(seq, check_name, ok, detail) as (
  select 1, 'migration 0069 recorded', exists (select 1 from public.schema_migrations where id = '0069_policy_operator_role'), ''
  union all
  select 2, 'policy_operator: NOLOGIN NOINHERIT, no superuser, createdb, createrole, replication or bypassrls',
         coalesce((select not (o.rolcanlogin or o.rolinherit or o.rolsuper or o.rolcreatedb or o.rolcreaterole or o.rolreplication or o.rolbypassrls)
                     from operator o), false),
         coalesce((select format('login=%s inherit=%s', o.rolcanlogin, o.rolinherit) from operator o), 'role missing')
  union all
  select 3, format('%s: security definer, owned by postgres, search_path public, pg_temp', l.fn),
         p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres' and p.proconfig = array['search_path=public, pg_temp'],
         format('definer=%s owner=%s config=%s', p.prosecdef, pg_get_userbyid(p.proowner), p.proconfig)
    from lifecycle l join pg_proc p on p.oid = l.fn
  union all
  select 4, format('%s: executable by policy_operator', l.fn),
         coalesce((select has_function_privilege(o.oid, l.fn, 'execute') from operator o), false), ''
    from lifecycle l
  union all
  select 5, format('%s: not executable by %s', l.fn, a.rolname), not has_function_privilege(a.oid, l.fn, 'execute'), ''
    from lifecycle l cross join api_roles a
  union all
  select 6, format('%s: grantees exactly the owner and policy_operator, EXECUTE only; no PUBLIC', l.fn),
         not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e
                      where e.grantee <> p.proowner and (e.grantee <> coalesce((select o.oid from operator o), 0)
                                                         or e.privilege_type <> 'EXECUTE' or e.is_grantable)),
         coalesce(array_to_string(p.proacl, ' '), 'default ACL (PUBLIC executes)')
    from lifecycle l join pg_proc p on p.oid = l.fn
  union all
  select 7, 'service_role keeps the runtime freshness read (policy_ruleset_oldest_source_review)',
         coalesce((select has_function_privilege(a.oid, 'public.policy_ruleset_oldest_source_review(bigint)', 'execute')
                     from api_roles a where a.rolname = 'service_role'), false), ''
  union all
  select 8, 'policy_operator executes no other function in schema public',
         not exists (select 1 from pg_proc p, operator o
                      where p.pronamespace = 'public'::regnamespace and p.oid not in (select fn from lifecycle)
                        and has_function_privilege(o.oid, p.oid, 'execute')),
         coalesce((select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p, operator o
                    where p.pronamespace = 'public'::regnamespace and p.oid not in (select fn from lifecycle)
                      and has_function_privilege(o.oid, p.oid, 'execute')), '')
  union all
  select 9, 'policy_operator holds no privilege on any table, view or sequence in schema public',
         not exists (select 1 from pg_class c, operator o
                      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
                        and (has_table_privilege(o.oid, c.oid, 'select, insert, update, delete, truncate, references, trigger')
                             or (c.relkind = 'S' and has_sequence_privilege(o.oid, c.oid, 'usage, select, update')))),
         ''
  union all
  select 10, 'only postgres is a member of policy_operator, with SET and without INHERIT',
         coalesce((select bool_and(m.member = 'postgres'::regrole and not m.inherit_option)
                          and bool_or(m.member = 'postgres'::regrole and m.set_option)
                     from pg_auth_members m join operator o on m.roleid = o.oid), false),
         coalesce((select string_agg(format('%s set=%s inherit=%s admin=%s', pg_get_userbyid(m.member), m.set_option, m.inherit_option, m.admin_option), '; ')
                     from pg_auth_members m join operator o on m.roleid = o.oid), 'no member')
  union all
  select 11, 'policy_operator is a member of no role',
         not exists (select 1 from pg_auth_members m join operator o on m.member = o.oid), ''
  union all
  select 12, format('%s cannot become policy_operator', a.rolname),
         not exists (select 1 from operator o where pg_has_role(a.oid, o.oid, 'member')), ''
    from api_roles a
  union all
  select 13, 'policy_operator''s only privileges: USAGE on schema public and EXECUTE on the five functions',
         exists (select 1 from operator)
         and not exists (select 1 from pg_shdepend d, operator o
                          where d.refclassid = 'pg_authid'::regclass and d.refobjid = o.oid
                            and not (d.deptype = 'a' and d.dbid = (select oid from pg_database where datname = current_database())
                                     and ((d.classid = 'pg_namespace'::regclass and d.objid = 'public'::regnamespace)
                                          or (d.classid = 'pg_proc'::regclass and d.objid in (select fn from lifecycle))))),
         ''
  union all
  select 14, 'policy_operator''s privilege on schema public: USAGE only, without grant option',
         exists (select 1 from operator o, pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) e
                  where n.oid = 'public'::regnamespace and e.grantee = o.oid and e.privilege_type = 'USAGE' and not e.is_grantable)
         and not exists (select 1 from operator o, pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) e
                          where n.oid = 'public'::regnamespace and e.grantee = o.oid
                            and (e.privilege_type <> 'USAGE' or e.is_grantable)),
         coalesce((select array_to_string(n.nspacl, ' ') from pg_namespace n where n.oid = 'public'::regnamespace), '')
  union all
  -- Effective, not direct: CREATE held by PUBLIC (or a role policy_operator belongs to) reaches it too.
  select 15, 'policy_operator has no effective CREATE on schema public, PUBLIC''s privileges included',
         coalesce((select not has_schema_privilege(o.oid, 'public', 'CREATE') from operator o), false),
         coalesce((select array_to_string(n.nspacl, ' ') from pg_namespace n where n.oid = 'public'::regnamespace), '')
)
select check_name as check, ok, detail from checks order by seq, check_name;
