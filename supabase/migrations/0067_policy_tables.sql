-- 0067: the policy database foundation (Phase 6.5, task 6.5-3; FR20, FR21, FR23, FR25, FR26, FR27, FR29, FR30).
--
-- Six tables. Nothing calls them yet: the extension builder and the assessment service are task 6.5-4, the owner
-- endpoints 6.5-5, activation 6.5-6 (G2). This migration registers, approves and activates no ruleset.
--
--  Global (Omnitarget's own rules; no merchant data; survive shop deletion; never deleted):
--  - policy_rulesets: one governed ruleset version per row. Its canonical content and SHA-256 never change; only its
--    lifecycle moves forward (draft -> approved -> active -> retired), with at most one active ruleset per channel and
--    an approver who is not the author.
--  - policy_ruleset_reviews: append-only freshness reviews, each with every source's retrieval date and version label.
--
--  Shop-scoped (removed only by compliance deletion):
--  - policy_evidence_extensions: the policy evidence extension, canonical JSON keyed by its SHA-256.
--  - product_policy_assessments: recorded assessments, unique per shop by assessment_key.
--  - policy_review_answers: owner answers and revocations; a later row supersedes, nothing is overwritten.
--  - policy_authorisation_records: typed authorisation records; a later row supersedes. `verified` is rejected in V1.
--
-- Permissions: row-level security on, with no policies; every table privilege revoked from public, anon,
-- authenticated and service_role; service_role may SELECT. Every write is a security-definer function owned by the
-- migration role, with search_path public, pg_temp. The runtime write functions are executable by service_role only;
-- the ruleset lifecycle and freshness-review functions by no application role at all (operator only, never a route).
--
-- Append-only: triggers reject UPDATE, DELETE and TRUNCATE on the shop tables. The one exception is compliance
-- deletion, through the mechanism task 4 (0066) uses for evidence packages: erase_policy_shop_records, which no
-- application role may call, refuses unless a shop/redact request or a deletion of the workspace bound to the shop is
-- open, then sets Phase 6 task 4's transaction-local erasure scope ('shop:<key>') and deletes that shop's rows only.
-- delete_shop_synced_data calls it, and shop_synced_row_count counts the four tables (as 0066, plus them).
--
-- No foreign key to products: incremental sync deletes a product's mirror row when Shopify deletes the product, and
-- the product's policy history stays (an assessment is never rewritten). The write functions check the product, the
-- evidence package and the extension against the shop when a row is written. Additive: no existing row changes.

-- ── Global: rulesets ─────────────────────────────────────────────────────────

create table public.policy_rulesets (
  id                     bigint generated always as identity primary key,
  channel                text not null check (channel ~ '^[a-z][a-z0-9_]{0,31}$'),
  version                integer not null check (version > 0),
  status                 text not null default 'draft' check (status in ('draft', 'approved', 'active', 'retired')),
  -- The canonical JSON text of the reviewed file, as the engine hashes it.
  content                text not null check (octet_length(content) <= 4194304),
  content_sha256         text not null unique check (content_sha256 ~ '^[0-9a-f]{64}$'),
  commit_sha             text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  path                   text not null check (path ~ '^[a-z][a-z0-9_]{0,31}/v[0-9]{1,6}\.json$'),
  taxonomy_sha256        text not null check (taxonomy_sha256 ~ '^[0-9a-f]{64}$'),
  author                 text not null check (length(btrim(author)) between 1 and 200),
  approver               text check (length(btrim(approver)) between 1 and 200),
  approval_reference     text check (length(btrim(approval_reference)) between 1 and 500),
  limitations_statement  text check (length(btrim(limitations_statement)) between 1 and 20000),
  registered_at          timestamptz not null default now(),
  approved_at            timestamptz,
  activated_at           timestamptz,
  retired_at             timestamptz,
  constraint policy_rulesets_channel_version unique (channel, version),
  constraint policy_rulesets_id_sha256 unique (id, content_sha256),
  -- The recorded hash is the hash of the stored text, so stored content cannot differ from what was hashed.
  constraint policy_rulesets_hash check (content_sha256 = encode(sha256(convert_to(content, 'UTF8')), 'hex')),
  -- The columns repeat the content's own identity and pinned taxonomy; they cannot disagree with it.
  constraint policy_rulesets_identity check (
    jsonb_typeof(content::jsonb) = 'object'
    and (content::jsonb ->> 'channel') is not distinct from channel
    and (content::jsonb ->> 'version') is not distinct from version::text
    and (content::jsonb #>> '{taxonomy,snapshot_sha256}') is not distinct from taxonomy_sha256),
  constraint policy_rulesets_not_self_approved check (approver is null or approver <> author),
  constraint policy_rulesets_lifecycle check (
    (status = 'draft' and approver is null and approval_reference is null and approved_at is null
       and activated_at is null and limitations_statement is null and retired_at is null)
    or (status = 'approved' and approver is not null and approval_reference is not null and approved_at is not null
       and activated_at is null and limitations_statement is null and retired_at is null)
    or (status = 'active' and approver is not null and approval_reference is not null and approved_at is not null
       and activated_at is not null and limitations_statement is not null and retired_at is null)
    or (status = 'retired' and approver is not null and approval_reference is not null and approved_at is not null
       and (activated_at is null) = (limitations_statement is null) and retired_at is not null))
);
-- At most one active ruleset per channel.
create unique index policy_rulesets_one_active on public.policy_rulesets (channel) where status = 'active';

comment on table public.policy_rulesets is
  'Governed policy rulesets (Phase 6.5): immutable canonical content and SHA-256; lifecycle draft, approved, active, retired. Never deleted.';

-- Content and identity never change; the lifecycle only moves forward, and a recorded approval, activation or
-- limitations statement is never altered. No row is ever deleted.
create or replace function public.guard_policy_ruleset()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'policy_ruleset_not_deletable'; end if;
  if new.id is distinct from old.id or new.channel is distinct from old.channel or new.version is distinct from old.version
     or new.content is distinct from old.content or new.content_sha256 is distinct from old.content_sha256
     or new.commit_sha is distinct from old.commit_sha or new.path is distinct from old.path
     or new.taxonomy_sha256 is distinct from old.taxonomy_sha256 or new.author is distinct from old.author
     or new.registered_at is distinct from old.registered_at then
    raise exception 'policy_ruleset_content_immutable';
  end if;
  if not ((old.status = 'draft' and new.status = 'approved')
          or (old.status = 'approved' and new.status in ('active', 'retired'))
          or (old.status = 'active' and new.status = 'retired')) then
    raise exception 'policy_ruleset_invalid_transition: % -> %', old.status, new.status;
  end if;
  if (old.approver is not null and new.approver is distinct from old.approver)
     or (old.approval_reference is not null and new.approval_reference is distinct from old.approval_reference)
     or (old.approved_at is not null and new.approved_at is distinct from old.approved_at)
     or (old.activated_at is not null and new.activated_at is distinct from old.activated_at)
     or (old.limitations_statement is not null and new.limitations_statement is distinct from old.limitations_statement) then
    raise exception 'policy_ruleset_lifecycle_immutable';
  end if;
  return new;
end;
$$;
create trigger policy_rulesets_guard before update or delete on public.policy_rulesets
  for each row execute function public.guard_policy_ruleset();
create trigger policy_rulesets_no_truncate before truncate on public.policy_rulesets
  for each statement execute function public.reject_row_mutation();

-- ── Global: freshness reviews ────────────────────────────────────────────────

create table public.policy_ruleset_reviews (
  id                  bigint generated always as identity primary key,
  ruleset_id          bigint not null,
  -- The content hash the reviewer re-read the sources against; it must be the ruleset's own.
  ruleset_sha256      text not null check (ruleset_sha256 ~ '^[0-9a-f]{64}$'),
  reviewer            text not null check (length(btrim(reviewer)) between 1 and 200),
  approver            text not null check (length(btrim(approver)) between 1 and 200),
  approval_reference  text not null check (length(btrim(approval_reference)) between 1 and 500),
  reviewed_at         timestamptz not null default now(),
  -- One entry per source of the ruleset: {source_id, retrieved_at, version_label}.
  sources             jsonb not null check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) between 1 and 1000
                                            and pg_column_size(sources) <= 262144),
  outcome             text not null check (outcome in ('no_change', 'changed')),
  constraint policy_ruleset_reviews_ruleset foreign key (ruleset_id, ruleset_sha256)
    references public.policy_rulesets (id, content_sha256),
  constraint policy_ruleset_reviews_not_self_approved check (approver <> reviewer)
);
create index policy_ruleset_reviews_ruleset_idx on public.policy_ruleset_reviews (ruleset_id, reviewed_at);

comment on table public.policy_ruleset_reviews is
  'Append-only freshness reviews of policy rulesets (Phase 6.5): each source''s retrieval date and version label. Never deleted.';

create trigger policy_ruleset_reviews_append_only before update or delete on public.policy_ruleset_reviews
  for each row execute function public.reject_row_mutation();
create trigger policy_ruleset_reviews_no_truncate before truncate on public.policy_ruleset_reviews
  for each statement execute function public.reject_row_mutation();

-- ── Shop: evidence extensions ────────────────────────────────────────────────

create table public.policy_evidence_extensions (
  sha256                      text primary key check (sha256 ~ '^[0-9a-f]{64}$'),
  shop_key                    integer not null references public.shops (shop_key),
  product_shopify_id          bigint not null check (product_shopify_id > 0),
  schema_version              smallint not null check (schema_version > 0),
  -- The task 4 evidence package this extension accompanies (checked against the shop and product when written).
  evidence_package_sha256     text not null check (evidence_package_sha256 ~ '^[0-9a-f]{64}$'),
  -- The ruleset whose evidence requirements chose the extension's fields.
  ruleset_sha256              text not null references public.policy_rulesets (content_sha256),
  product_synced_at           timestamptz not null,
  product_shopify_updated_at  timestamptz,
  canonical                   text not null check (octet_length(canonical) <= 1048576),
  created_at                  timestamptz not null default now(),
  constraint policy_evidence_extensions_scope unique (sha256, shop_key, product_shopify_id),
  constraint policy_evidence_extensions_hash check (sha256 = encode(sha256(convert_to(canonical, 'UTF8')), 'hex')),
  -- The columns repeat the extension's own envelope; they cannot disagree with it.
  constraint policy_evidence_extensions_identity check (
    jsonb_typeof(canonical::jsonb) = 'object'
    and (canonical::jsonb ->> 'schema_version') is not distinct from schema_version::text
    and (canonical::jsonb ->> 'evidence_package_sha256') is not distinct from evidence_package_sha256
    and (canonical::jsonb ->> 'ruleset_sha256') is not distinct from ruleset_sha256
    and (canonical::jsonb #>> '{shop,shop_key}') is not distinct from shop_key::text
    and (canonical::jsonb #>> '{product,shopify_id}') is not distinct from product_shopify_id::text
    and (canonical::jsonb #>> '{product,synced_at}')::timestamptz is not distinct from product_synced_at
    and (canonical::jsonb #>> '{product,shopify_updated_at}')::timestamptz is not distinct from product_shopify_updated_at)
);
create index policy_evidence_extensions_product_idx on public.policy_evidence_extensions (shop_key, product_shopify_id);

comment on table public.policy_evidence_extensions is
  'Policy evidence extensions (Phase 6.5): canonical JSON keyed by its SHA-256, per shop and product. Deleted only by compliance deletion.';

-- ── Shop: assessments ────────────────────────────────────────────────────────

create table public.product_policy_assessments (
  id                       uuid primary key default gen_random_uuid(),
  shop_key                 integer not null references public.shops (shop_key),
  product_shopify_id       bigint not null check (product_shopify_id > 0),
  channel                  text not null check (channel ~ '^[a-z][a-z0-9_]{0,31}$'),
  -- The channel's mode in the recorded channel registry.
  channel_mode             text not null check (channel_mode in ('required', 'unsupported_v1')),
  -- SHA-256 of every material input plus the shop, product and channel (its composition is the 6.5-4 service's).
  assessment_key           text not null check (assessment_key ~ '^[0-9a-f]{64}$'),
  evidence_package_sha256  text check (evidence_package_sha256 ~ '^[0-9a-f]{64}$'),
  extension_sha256         text check (extension_sha256 ~ '^[0-9a-f]{64}$'),
  ruleset_sha256           text references public.policy_rulesets (content_sha256),
  registry_sha256          text not null check (registry_sha256 ~ '^[0-9a-f]{64}$'),
  taxonomy_sha256          text check (taxonomy_sha256 ~ '^[0-9a-f]{64}$'),
  answers_sha256           text check (answers_sha256 ~ '^[0-9a-f]{64}$'),
  authorisations_sha256    text check (authorisations_sha256 ~ '^[0-9a-f]{64}$'),
  engine_version           integer check (engine_version > 0),
  -- The time state: the ruleset's freshness at assessed_at, and each answer's and authorisation's validity.
  ruleset_freshness        text check (ruleset_freshness in ('fresh', 'review_due', 'stale')),
  time_state               jsonb not null check (jsonb_typeof(time_state) = 'object' and pg_column_size(time_state) <= 65536),
  coverage                 text not null check (coverage in ('covered', 'not_covered', 'not_assessed')),
  -- Area outcomes with their evidence status: {area: {outcome, evidence, ...}}.
  areas                    jsonb not null check (jsonb_typeof(areas) = 'object' and pg_column_size(areas) <= 131072),
  -- Outstanding requirements (decision step 7).
  requirements             jsonb not null check (jsonb_typeof(requirements) = 'array' and pg_column_size(requirements) <= 65536),
  constraints              jsonb not null check (jsonb_typeof(constraints) = 'array' and pg_column_size(constraints) <= 65536),
  decision                 text not null check (decision in ('allow', 'allow_with_constraints', 'withhold', 'not_assessed')),
  primary_reason           text check (primary_reason in ('prohibited', 'not_covered', 'unresolved', 'requirement_outstanding', 'restricted', 'clear')),
  reasons                  jsonb not null check (jsonb_typeof(reasons) = 'array' and pg_column_size(reasons) <= 65536),
  -- Only the fields the engine read, and its full result, capped as in 0064.
  inputs                   jsonb not null check (jsonb_typeof(inputs) = 'object' and pg_column_size(inputs) <= 524288),
  output                   jsonb not null check (jsonb_typeof(output) = 'object' and pg_column_size(output) <= 131072),
  -- The first insert's assessment time; recomputation uses it.
  assessed_at              timestamptz not null,
  created_at               timestamptz not null default now(),
  constraint product_policy_assessments_key unique (shop_key, assessment_key),
  -- The extension must be this shop's, for this product.
  constraint product_policy_assessments_extension foreign key (extension_sha256, shop_key, product_shopify_id)
    references public.policy_evidence_extensions (sha256, shop_key, product_shopify_id),
  -- not_assessed exactly when the recorded channel mode is unsupported_v1 (FR4).
  constraint product_policy_assessments_not_assessed check (
    (channel_mode = 'unsupported_v1') = (decision = 'not_assessed') and (coverage = 'not_assessed') = (decision = 'not_assessed')),
  -- The engine did not run for not_assessed: no ruleset, extension, outcome, requirement or reason code.
  constraint product_policy_assessments_not_assessed_shape check (
    decision <> 'not_assessed'
    or (extension_sha256 is null and ruleset_sha256 is null and primary_reason is null and areas = '{}'::jsonb
        and requirements = '[]'::jsonb and constraints = '[]'::jsonb)),
  -- Every other decision records every material input.
  constraint product_policy_assessments_inputs check (
    decision = 'not_assessed'
    or (evidence_package_sha256 is not null and extension_sha256 is not null and ruleset_sha256 is not null
        and taxonomy_sha256 is not null and answers_sha256 is not null and authorisations_sha256 is not null
        and engine_version is not null and ruleset_freshness is not null and primary_reason is not null)),
  -- Every area carries a known outcome and evidence status.
  constraint product_policy_assessments_area_values check (
    not jsonb_path_exists(areas, '$.* ? (!(@.outcome.type() == "string" && @.evidence.type() == "string"))')
    and not jsonb_path_exists(areas, '$.* ? (!(@.outcome == "does_not_apply" || @.outcome == "restricted" || @.outcome == "prohibited" || @.outcome == "unresolved"))')
    and not jsonb_path_exists(areas, '$.* ? (!(@.evidence == "sufficient" || @.evidence == "missing" || @.evidence == "contradictory" || @.evidence == "undefined_term"))')),
  -- A positive decision needs covered coverage, no prohibited or unresolved area, no outstanding requirement and a
  -- ruleset that is not past its hard limit (decision steps 4 to 8).
  constraint product_policy_assessments_positive check (
    decision not in ('allow', 'allow_with_constraints')
    or (coverage = 'covered' and ruleset_freshness in ('fresh', 'review_due') and requirements = '[]'::jsonb
        and areas <> '{}'::jsonb
        and not jsonb_path_exists(areas, '$.* ? (@.outcome == "prohibited" || @.outcome == "unresolved")'))),
  -- allow: no restricted area (step 10); allow_with_constraints: at least one (step 9).
  constraint product_policy_assessments_allow check (
    decision <> 'allow' or (primary_reason = 'clear' and not jsonb_path_exists(areas, '$.* ? (@.outcome == "restricted")'))),
  constraint product_policy_assessments_allow_with_constraints check (
    decision <> 'allow_with_constraints' or (primary_reason = 'restricted' and jsonb_path_exists(areas, '$.* ? (@.outcome == "restricted")')))
);
create index product_policy_assessments_product_idx on public.product_policy_assessments (shop_key, product_shopify_id, channel, assessed_at);

comment on table public.product_policy_assessments is
  'Recorded policy assessments (Phase 6.5): unique per shop by assessment_key; never rewritten. Deleted only by compliance deletion.';

-- ── Shop: owner answers ──────────────────────────────────────────────────────

create table public.policy_review_answers (
  id                       uuid primary key default gen_random_uuid(),
  shop_key                 integer not null references public.shops (shop_key),
  product_shopify_id       bigint not null check (product_shopify_id > 0),
  question_id              text not null check (question_id ~ '^[a-z][a-z0-9_]{0,63}$'),
  question_version         integer not null check (question_version > 0),
  action                   text not null check (action in ('answer', 'revocation')),
  -- The row this one replaces: the previous answer or revocation for the same product and question.
  supersedes               uuid,
  fact_keys                text[],
  fact_fingerprint         text check (fact_fingerprint ~ '^[0-9a-f]{64}$'),
  evidence_package_sha256  text check (evidence_package_sha256 ~ '^[0-9a-f]{64}$'),
  -- A structured value: option values only. No free text decides anything.
  answer                   jsonb,
  answered_by              text not null check (length(btrim(answered_by)) between 1 and 200),
  answered_at              timestamptz not null default now(),
  valid_until              timestamptz,
  constraint policy_review_answers_chain_key unique (id, shop_key, product_shopify_id, question_id),
  constraint policy_review_answers_supersedes foreign key (supersedes, shop_key, product_shopify_id, question_id)
    references public.policy_review_answers (id, shop_key, product_shopify_id, question_id),
  constraint policy_review_answers_shape check (
    (action = 'answer'
      and fact_keys is not null and cardinality(fact_keys) between 1 and 32 and array_position(fact_keys, null) is null
      and '' <> all (fact_keys)
      and fact_fingerprint is not null and evidence_package_sha256 is not null
      and answer is not null and jsonb_typeof(answer) = 'array' and jsonb_array_length(answer) between 1 and 64
      and not jsonb_path_exists(answer, '$[*] ? (@.type() != "string")') and pg_column_size(answer) <= 8192
      and valid_until is not null and valid_until > answered_at)
    or (action = 'revocation' and supersedes is not null and fact_keys is null and fact_fingerprint is null
      and evidence_package_sha256 is null and answer is null and valid_until is null))
);
-- One chain per product and question: a single first row, and each row superseded at most once.
create unique index policy_review_answers_one_root on public.policy_review_answers (shop_key, product_shopify_id, question_id)
  where supersedes is null;
create unique index policy_review_answers_superseded_once on public.policy_review_answers (supersedes) where supersedes is not null;

comment on table public.policy_review_answers is
  'Owner answers to versioned policy questions (Phase 6.5): append-only; a later row supersedes or revokes. Deleted only by compliance deletion.';

-- ── Shop: authorisation records ──────────────────────────────────────────────

create table public.policy_authorisation_records (
  id                   uuid primary key default gen_random_uuid(),
  shop_key             integer not null references public.shops (shop_key),
  -- The record this one replaces (a correction, a renewal or a revocation).
  supersedes           uuid,
  requirement_type     text not null check (requirement_type ~ '^[a-z][a-z0-9_]{0,63}$'),
  issuer               text check (length(btrim(issuer)) between 1 and 200),
  holder_type          text not null,
  holder_reference     text check (length(btrim(holder_reference)) between 1 and 500),
  activity_scope       text[] not null default '{}' check (cardinality(activity_scope) <= 100 and array_position(activity_scope, null) is null),
  product_scope        text[] not null default '{}' check (cardinality(product_scope) <= 500 and array_position(product_scope, null) is null),
  jurisdiction_scope   text[] not null default '{}' check (cardinality(jurisdiction_scope) <= 300 and array_position(jurisdiction_scope, null) is null),
  -- Reserved; Omnitarget has no campaign context in V1.
  campaign_scope       jsonb,
  reference            text check (length(btrim(reference)) between 1 and 500),
  valid_from           timestamptz,
  valid_until          timestamptz,
  state                text not null,
  recorded_by          text not null check (length(btrim(recorded_by)) between 1 and 200),
  recorded_at          timestamptz not null default now(),
  constraint policy_authorisation_records_chain_key unique (id, shop_key),
  constraint policy_authorisation_records_supersedes foreign key (supersedes, shop_key)
    references public.policy_authorisation_records (id, shop_key),
  constraint policy_authorisation_records_holder_type check (holder_type in (
    'advertiser_entity', 'meta_business', 'meta_ad_account', 'facebook_page', 'instagram_account', 'product', 'campaign')),
  constraint policy_authorisation_records_state check (state in ('attested', 'verified', 'missing', 'revoked')),
  -- V1 has no approved verification process: a verified record is refused. Lifting this needs a later migration.
  constraint policy_authorisation_records_no_verified_v1 check (state <> 'verified'),
  constraint policy_authorisation_records_campaign_reserved check (campaign_scope is null),
  -- An attestation states the issuer, holder, reference and expiry; a revocation replaces an earlier record.
  constraint policy_authorisation_records_attested check (
    state <> 'attested' or (issuer is not null and holder_reference is not null and reference is not null and valid_until is not null)),
  constraint policy_authorisation_records_revoked check (state <> 'revoked' or supersedes is not null),
  constraint policy_authorisation_records_validity check (valid_from is null or valid_until is null or valid_until > valid_from),
  constraint policy_authorisation_records_jurisdictions check (
    array_to_string(jurisdiction_scope, ',') ~ '^([A-Z]{2}(-[A-Z0-9]{1,3})?(,[A-Z]{2}(-[A-Z0-9]{1,3})?)*)?$'),
  -- Product IDs or taxonomy node IDs.
  constraint policy_authorisation_records_products check (
    array_to_string(product_scope, ',') ~ '^(([0-9]{1,19}|[a-z]{2}(-[0-9]{1,6}){0,8})(,([0-9]{1,19}|[a-z]{2}(-[0-9]{1,6}){0,8}))*)?$'),
  constraint policy_authorisation_records_activities check (
    array_to_string(activity_scope, ',') ~ '^([a-z][a-z0-9_]{0,63}(:[a-z0-9_]{1,64})?(,[a-z][a-z0-9_]{0,63}(:[a-z0-9_]{1,64})?)*)?$')
);
create unique index policy_authorisation_records_superseded_once on public.policy_authorisation_records (supersedes)
  where supersedes is not null;
create index policy_authorisation_records_shop_idx on public.policy_authorisation_records (shop_key, requirement_type, recorded_at);

comment on table public.policy_authorisation_records is
  'Typed authorisation records (Phase 6.5): append-only; a later row supersedes; verified refused in V1. Deleted only by compliance deletion.';

-- ── Shop tables are append-only, except for compliance deletion ──────────────

-- UPDATE is never allowed. DELETE only inside erase_policy_shop_records, for the shop it names, under Phase 6 task
-- 4's transaction-local compliance-erasure scope (0066); no application role holds DELETE on these tables.
create or replace function public.guard_policy_shop_record()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('omnitarget.evidence_package_erasure', true), '') = 'shop:' || old.shop_key::text then
    return old;
  end if;
  raise exception 'append_only_table: %', tg_table_name;
end;
$$;
create trigger policy_evidence_extensions_append_only before update or delete on public.policy_evidence_extensions
  for each row execute function public.guard_policy_shop_record();
create trigger product_policy_assessments_append_only before update or delete on public.product_policy_assessments
  for each row execute function public.guard_policy_shop_record();
create trigger policy_review_answers_append_only before update or delete on public.policy_review_answers
  for each row execute function public.guard_policy_shop_record();
create trigger policy_authorisation_records_append_only before update or delete on public.policy_authorisation_records
  for each row execute function public.guard_policy_shop_record();
create trigger policy_evidence_extensions_no_truncate before truncate on public.policy_evidence_extensions
  for each statement execute function public.reject_row_mutation();
create trigger product_policy_assessments_no_truncate before truncate on public.product_policy_assessments
  for each statement execute function public.reject_row_mutation();
create trigger policy_review_answers_no_truncate before truncate on public.policy_review_answers
  for each statement execute function public.reject_row_mutation();
create trigger policy_authorisation_records_no_truncate before truncate on public.policy_authorisation_records
  for each statement execute function public.reject_row_mutation();

-- Compliance deletion of one shop's policy records: only while a shop/redact request for the shop, or a deletion of
-- the workspace bound to it, is open (the conditions of 0066's erase_brief_evidence_packages). Internal.
create or replace function public.erase_policy_shop_records(p_shop_key integer)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_count integer := 0;
  v_rows integer;
begin
  if p_shop_key is null then raise exception 'policy_erasure_scope'; end if;
  if not exists (select 1 from public.product_policy_assessments where shop_key = p_shop_key)
     and not exists (select 1 from public.policy_evidence_extensions where shop_key = p_shop_key)
     and not exists (select 1 from public.policy_review_answers where shop_key = p_shop_key)
     and not exists (select 1 from public.policy_authorisation_records where shop_key = p_shop_key) then
    return 0;
  end if;
  if not exists (
       select 1 from public.compliance_requests r join public.shops s on s.myshopify_domain = public.normalize_shop_host(r.shop_domain)
        where s.shop_key = p_shop_key and r.topic = 'shop/redact' and r.status <> 'completed')
     and not exists (
       select 1 from public.workspace_deletions d
         join public.shop_bindings b on b.workspace_id = d.workspace_id and b.released_at is null
         join public.shops s on s.id = b.shop_id
        where s.shop_key = p_shop_key and d.status <> 'completed') then
    raise exception 'policy_erasure_without_compliance_deletion';
  end if;

  perform set_config('omnitarget.evidence_package_erasure', 'shop:' || p_shop_key::text, true);
  -- Assessments name extensions, so they go first.
  delete from public.product_policy_assessments where shop_key = p_shop_key;
  get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  delete from public.policy_evidence_extensions where shop_key = p_shop_key;
  get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  delete from public.policy_review_answers where shop_key = p_shop_key;
  get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  delete from public.policy_authorisation_records where shop_key = p_shop_key;
  get diagnostics v_rows = row_count; v_count := v_count + v_rows;
  perform set_config('omnitarget.evidence_package_erasure', '', true);
  return v_count;
end;
$$;

-- ── Runtime write functions (service_role) ───────────────────────────────────

-- The shop of the actor's own active workspace (workspace, then its bound shop), as brief_evidence_source resolves
-- it. The route derives the workspace and actor from the session; nothing here takes a shop from the browser.
-- Internal.
create or replace function public.policy_owner_shop(p_workspace uuid, p_actor text)
returns integer language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_shop integer;
begin
  if p_workspace is null or p_actor is null then raise exception 'workspace_access_denied'; end if;
  select s.shop_key into v_shop
    from public.workspaces w
    join public.shop_bindings b on b.workspace_id = w.id and b.released_at is null
    join public.shops s on s.id = b.shop_id
   where w.id = p_workspace and w.owner_clerk_user_id = p_actor and w.status = 'active';
  if v_shop is null then raise exception 'workspace_access_denied'; end if;
  return v_shop;
end;
$$;

-- The package must be this workspace's, of its bound shop, for this product. Internal.
create or replace function public.policy_check_package(p_workspace uuid, p_shop_key integer, p_product bigint, p_package text)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_package is null or not exists (
       select 1 from public.brief_evidence_packages
        where sha256 = p_package and workspace_id = p_workspace and shop_key = p_shop_key and product_shopify_id = p_product) then
    raise exception 'policy_package_not_found';
  end if;
end;
$$;

-- Records a policy evidence extension once, keyed by the SHA-256 of its canonical text; a repeat returns it.
-- p_extension: {sha256, canonical}. The product must be the shop's, the package this workspace's for that product, and
-- the ruleset that chose the fields the active one.
create or replace function public.policy_record_evidence_extension(p_workspace uuid, p_actor text, p_product bigint, p_extension jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  v_sha text := p_extension ->> 'sha256';
  v_canonical text := p_extension ->> 'canonical';
  v_doc jsonb;
  v_created boolean;
begin
  if p_product is null or not exists (select 1 from public.products where shop_key = v_shop and shopify_id = p_product) then
    raise exception 'policy_product_not_found';
  end if;
  if v_sha is null or v_canonical is null or v_sha <> encode(sha256(convert_to(v_canonical, 'UTF8')), 'hex') then
    raise exception 'policy_extension_hash_mismatch';
  end if;
  v_doc := v_canonical::jsonb;
  perform public.policy_check_package(p_workspace, v_shop, p_product, v_doc ->> 'evidence_package_sha256');
  if not exists (select 1 from public.policy_rulesets where content_sha256 = v_doc ->> 'ruleset_sha256' and status = 'active') then
    raise exception 'policy_ruleset_not_active';
  end if;

  insert into public.policy_evidence_extensions (sha256, shop_key, product_shopify_id, schema_version, evidence_package_sha256,
      ruleset_sha256, product_synced_at, product_shopify_updated_at, canonical)
  values (v_sha, v_shop, p_product, (v_doc ->> 'schema_version')::smallint, v_doc ->> 'evidence_package_sha256',
      v_doc ->> 'ruleset_sha256', (v_doc #>> '{product,synced_at}')::timestamptz,
      (v_doc #>> '{product,shopify_updated_at}')::timestamptz, v_canonical)
  on conflict (sha256) do nothing;
  v_created := found;
  if not v_created and not exists (
       select 1 from public.policy_evidence_extensions where sha256 = v_sha and shop_key = v_shop and product_shopify_id = p_product) then
    raise exception 'policy_extension_conflict';
  end if;
  return jsonb_build_object('sha256', v_sha, 'created', v_created);
end;
$$;

-- Records an assessment once per shop and assessment_key; a repeat (a retry, or a concurrent request) returns the
-- first row, so one key gives one row, one ID and one assessed_at. p_assessment carries the row's fields.
create or replace function public.policy_record_assessment(p_workspace uuid, p_actor text, p_product bigint, p_assessment jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  a jsonb := p_assessment;
  v_mode text := p_assessment ->> 'channel_mode';
  v_ext public.policy_evidence_extensions%rowtype;
  v_ruleset public.policy_rulesets%rowtype;
  v_id uuid;
  v_assessed_at timestamptz;
  v_existing public.product_policy_assessments%rowtype;
begin
  if p_product is null or not exists (select 1 from public.products where shop_key = v_shop and shopify_id = p_product) then
    raise exception 'policy_product_not_found';
  end if;
  if jsonb_typeof(a) is distinct from 'object' then raise exception 'policy_assessment_invalid'; end if;
  if (a ->> 'assessed_at')::timestamptz > now() + interval '5 minutes' then raise exception 'policy_assessed_at_in_future'; end if;
  if a ->> 'evidence_package_sha256' is not null then
    perform public.policy_check_package(p_workspace, v_shop, p_product, a ->> 'evidence_package_sha256');
  end if;
  if v_mode = 'required' then
    select * into v_ext from public.policy_evidence_extensions
     where sha256 = a ->> 'extension_sha256' and shop_key = v_shop and product_shopify_id = p_product;
    if not found then raise exception 'policy_extension_not_found'; end if;
    if v_ext.evidence_package_sha256 is distinct from a ->> 'evidence_package_sha256'
       or v_ext.ruleset_sha256 is distinct from a ->> 'ruleset_sha256' then
      raise exception 'policy_extension_mismatch';
    end if;
    select * into v_ruleset from public.policy_rulesets where content_sha256 = a ->> 'ruleset_sha256';
    if not found or v_ruleset.status <> 'active' or v_ruleset.channel <> a ->> 'channel' then
      raise exception 'policy_ruleset_not_active';
    end if;
    if v_ruleset.taxonomy_sha256 is distinct from a ->> 'taxonomy_sha256' then raise exception 'policy_taxonomy_mismatch'; end if;
  end if;

  insert into public.product_policy_assessments (shop_key, product_shopify_id, channel, channel_mode, assessment_key,
      evidence_package_sha256, extension_sha256, ruleset_sha256, registry_sha256, taxonomy_sha256, answers_sha256,
      authorisations_sha256, engine_version, ruleset_freshness, time_state, coverage, areas, requirements, constraints,
      decision, primary_reason, reasons, inputs, output, assessed_at)
  values (v_shop, p_product, a ->> 'channel', v_mode, a ->> 'assessment_key',
      a ->> 'evidence_package_sha256', a ->> 'extension_sha256', a ->> 'ruleset_sha256', a ->> 'registry_sha256',
      a ->> 'taxonomy_sha256', a ->> 'answers_sha256', a ->> 'authorisations_sha256', (a ->> 'engine_version')::integer,
      a ->> 'ruleset_freshness', a -> 'time_state', a ->> 'coverage', a -> 'areas', a -> 'requirements', a -> 'constraints',
      a ->> 'decision', a ->> 'primary_reason', a -> 'reasons', a -> 'inputs', a -> 'output', (a ->> 'assessed_at')::timestamptz)
  on conflict (shop_key, assessment_key) do nothing
  returning id, assessed_at into v_id, v_assessed_at;
  if v_id is not null then
    return jsonb_build_object('id', v_id, 'assessment_key', a ->> 'assessment_key', 'assessed_at', v_assessed_at, 'created', true);
  end if;

  -- The key names the inputs, so a stored row for it must be the same product, channel and decision.
  select * into v_existing from public.product_policy_assessments where shop_key = v_shop and assessment_key = a ->> 'assessment_key';
  if v_existing.product_shopify_id <> p_product or v_existing.channel <> a ->> 'channel'
     or v_existing.decision <> a ->> 'decision' or v_existing.primary_reason is distinct from a ->> 'primary_reason' then
    raise exception 'policy_assessment_key_conflict';
  end if;
  return jsonb_build_object('id', v_existing.id, 'assessment_key', v_existing.assessment_key, 'assessed_at', v_existing.assessed_at, 'created', false);
end;
$$;

-- Records the workspace owner's answer to a versioned question about one of the shop's products. It supersedes the
-- product's latest row for that question, if any. The owner check repeats the route's.
create or replace function public.policy_record_answer(
  p_workspace uuid, p_actor text, p_product bigint, p_question_id text, p_question_version integer, p_fact_keys text[],
  p_fact_fingerprint text, p_evidence_package_sha256 text, p_answer jsonb, p_valid_until timestamptz
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  v_head uuid;
  v_id uuid;
begin
  if p_product is null or not exists (select 1 from public.products where shop_key = v_shop and shopify_id = p_product) then
    raise exception 'policy_product_not_found';
  end if;
  perform public.policy_check_package(p_workspace, v_shop, p_product, p_evidence_package_sha256);
  perform pg_advisory_xact_lock(hashtextextended(format('policy_answer:%s:%s:%s', v_shop, p_product, p_question_id), 0));
  select a.id into v_head from public.policy_review_answers a
   where a.shop_key = v_shop and a.product_shopify_id = p_product and a.question_id = p_question_id
     and not exists (select 1 from public.policy_review_answers n where n.supersedes = a.id);
  insert into public.policy_review_answers (shop_key, product_shopify_id, question_id, question_version, action, supersedes,
      fact_keys, fact_fingerprint, evidence_package_sha256, answer, answered_by, valid_until)
  values (v_shop, p_product, p_question_id, p_question_version, 'answer', v_head,
      p_fact_keys, p_fact_fingerprint, p_evidence_package_sha256, p_answer, p_actor, p_valid_until)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'supersedes', v_head);
end;
$$;

-- Revokes the owner's current answer to a question: a revocation row superseding it. Nothing is overwritten.
create or replace function public.policy_revoke_answer(p_workspace uuid, p_actor text, p_product bigint, p_question_id text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  v_head public.policy_review_answers%rowtype;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(format('policy_answer:%s:%s:%s', v_shop, p_product, p_question_id), 0));
  select a.* into v_head from public.policy_review_answers a
   where a.shop_key = v_shop and a.product_shopify_id = p_product and a.question_id = p_question_id
     and not exists (select 1 from public.policy_review_answers n where n.supersedes = a.id);
  if not found then raise exception 'policy_answer_not_found'; end if;
  if v_head.action = 'revocation' then raise exception 'policy_answer_already_revoked'; end if;
  insert into public.policy_review_answers (shop_key, product_shopify_id, question_id, question_version, action, supersedes, answered_by)
  values (v_shop, p_product, p_question_id, v_head.question_version, 'revocation', v_head.id, p_actor)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'supersedes', v_head.id);
end;
$$;

-- Records a typed authorisation record for the owner's shop, optionally superseding one of the shop's records that
-- nothing has superseded yet. A verified record is refused in V1; an attestation never verifies anything. Product
-- scope entries that are product IDs, and a product holder, must be the shop's products.
create or replace function public.policy_record_authorisation(p_workspace uuid, p_actor text, p_record jsonb, p_supersedes uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_shop integer := public.policy_owner_shop(p_workspace, p_actor);
  r jsonb := p_record;
  v_products text[];
  v_id uuid;
begin
  if jsonb_typeof(r) is distinct from 'object' then raise exception 'policy_authorisation_invalid'; end if;
  if r ->> 'state' = 'verified' then raise exception 'policy_authorisation_verified_not_accepted_v1'; end if;
  if p_supersedes is not null then
    perform pg_advisory_xact_lock(hashtextextended(format('policy_authorisation:%s', p_supersedes), 0));
    if not exists (select 1 from public.policy_authorisation_records where id = p_supersedes and shop_key = v_shop) then
      raise exception 'policy_authorisation_not_found';
    end if;
    -- A correction, renewal or revocation stays with the requirement it records.
    if not exists (select 1 from public.policy_authorisation_records
                    where id = p_supersedes and requirement_type is not distinct from r ->> 'requirement_type') then
      raise exception 'policy_authorisation_mismatch';
    end if;
    if exists (select 1 from public.policy_authorisation_records where supersedes = p_supersedes) then
      raise exception 'policy_authorisation_already_superseded';
    end if;
  end if;
  v_products := coalesce(array(select jsonb_array_elements_text(r -> 'product_scope')), '{}');
  if exists (select 1 from unnest(v_products) p
              where p ~ '^[0-9]{1,19}$' and not exists (select 1 from public.products where shop_key = v_shop and shopify_id = p::bigint)) then
    raise exception 'policy_product_not_found';
  end if;
  if r ->> 'holder_type' = 'product' and not (coalesce(r ->> 'holder_reference', '') ~ '^[0-9]{1,19}$'
       and exists (select 1 from public.products where shop_key = v_shop and shopify_id = (r ->> 'holder_reference')::bigint)) then
    raise exception 'policy_product_not_found';
  end if;

  insert into public.policy_authorisation_records (shop_key, supersedes, requirement_type, issuer, holder_type, holder_reference,
      activity_scope, product_scope, jurisdiction_scope, campaign_scope, reference, valid_from, valid_until, state, recorded_by)
  values (v_shop, p_supersedes, r ->> 'requirement_type', r ->> 'issuer', r ->> 'holder_type', r ->> 'holder_reference',
      coalesce(array(select jsonb_array_elements_text(r -> 'activity_scope')), '{}'), v_products,
      coalesce(array(select jsonb_array_elements_text(r -> 'jurisdiction_scope')), '{}'),
      case when jsonb_typeof(r -> 'campaign_scope') in ('null') or r -> 'campaign_scope' is null then null else r -> 'campaign_scope' end,
      r ->> 'reference', (r ->> 'valid_from')::timestamptz, (r ->> 'valid_until')::timestamptz, r ->> 'state', p_actor)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'supersedes', p_supersedes);
end;
$$;

-- ── Ruleset freshness (read; service_role) ───────────────────────────────────

-- The oldest source review of a ruleset: each source's latest no-change retrieval date, or its retrieval date in the
-- content when no review has covered it; the oldest of those. Freshness is measured from it (P6). Null with no sources.
-- Read only; the assessment service and the activation check both use it.
create or replace function public.policy_ruleset_oldest_source_review(p_ruleset bigint)
returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select min(greatest(s.retrieved_at, coalesce(r.latest, s.retrieved_at)))
    from (select e ->> 'id' as source_id, (e ->> 'retrieved_at')::timestamptz as retrieved_at
            from public.policy_rulesets p, jsonb_array_elements(p.content::jsonb -> 'sources') e
           where p.id = p_ruleset) s
    left join lateral (
      select max((x ->> 'retrieved_at')::timestamptz) as latest
        from public.policy_ruleset_reviews v, jsonb_array_elements(v.sources) x
       where v.ruleset_id = p_ruleset and v.outcome = 'no_change' and x ->> 'source_id' = s.source_id) r on true;
$$;

-- ── Ruleset operations (operator only: no application role may call them) ────

-- Registers a reviewed ruleset file as a draft: its canonical text, recomputed hash, commit and path.
create or replace function public.policy_register_ruleset(
  p_channel text, p_version integer, p_content text, p_content_sha256 text, p_commit_sha text, p_path text,
  p_taxonomy_sha256 text, p_author text
) returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id bigint;
begin
  if p_content is null or p_content_sha256 is distinct from encode(sha256(convert_to(p_content, 'UTF8')), 'hex') then
    raise exception 'policy_ruleset_hash_mismatch';
  end if;
  insert into public.policy_rulesets (channel, version, content, content_sha256, commit_sha, path, taxonomy_sha256, author)
  values (p_channel, p_version, p_content, p_content_sha256, p_commit_sha, p_path, p_taxonomy_sha256, p_author)
  returning id into v_id;
  return v_id;
end;
$$;

-- The governed ruleset for an operation, locked, after recomputing its hash and checking it against the one expected.
create or replace function public.policy_ruleset_for_operation(p_channel text, p_version integer, p_expected_sha256 text)
returns public.policy_rulesets language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.policy_rulesets%rowtype;
begin
  select * into v from public.policy_rulesets where channel = p_channel and version = p_version for update;
  if not found then raise exception 'policy_ruleset_not_found'; end if;
  if encode(sha256(convert_to(v.content, 'UTF8')), 'hex') is distinct from v.content_sha256
     or v.content_sha256 is distinct from p_expected_sha256 then
    raise exception 'policy_ruleset_hash_mismatch';
  end if;
  return v;
end;
$$;

-- Approval (draft -> approved): the approver is recorded with the approval reference and may not be the author.
create or replace function public.policy_approve_ruleset(
  p_channel text, p_version integer, p_expected_sha256 text, p_approver text, p_approval_reference text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.policy_rulesets%rowtype := public.policy_ruleset_for_operation(p_channel, p_version, p_expected_sha256);
begin
  if v.status <> 'draft' then raise exception 'policy_ruleset_invalid_transition: % -> approved', v.status; end if;
  if p_approver is null or btrim(p_approver) = btrim(v.author) then raise exception 'policy_ruleset_self_approval'; end if;
  update public.policy_rulesets set status = 'approved', approver = p_approver, approval_reference = p_approval_reference,
         approved_at = now()
   where id = v.id;
  return jsonb_build_object('id', v.id, 'channel', v.channel, 'version', v.version, 'status', 'approved', 'sha256', v.content_sha256);
end;
$$;

-- Activation (approved -> active), by the recorded approver, who is not the author: the hash is recomputed and must
-- match the lock file's and the commit the reviewed file's; the sources must be within the content's hard limit; the
-- limitations statement is recorded. The channel's previously active ruleset is retired in the same transaction.
create or replace function public.policy_activate_ruleset(
  p_channel text, p_version integer, p_expected_sha256 text, p_commit_sha text, p_approver text, p_limitations_statement text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.policy_rulesets%rowtype := public.policy_ruleset_for_operation(p_channel, p_version, p_expected_sha256);
  v_oldest timestamptz;
  v_limit integer;
  v_previous bigint;
begin
  if v.status <> 'approved' then raise exception 'policy_ruleset_invalid_transition: % -> active', v.status; end if;
  if p_approver is null or btrim(p_approver) = btrim(v.author) then raise exception 'policy_ruleset_self_approval'; end if;
  if p_approver is distinct from v.approver then raise exception 'policy_ruleset_approver_mismatch'; end if;
  if p_commit_sha is distinct from v.commit_sha then raise exception 'policy_ruleset_commit_mismatch'; end if;
  v_limit := (v.content::jsonb #>> '{freshness,hard_limit_days}')::integer;
  v_oldest := public.policy_ruleset_oldest_source_review(v.id);
  if v_limit is null or v_limit <= 0 or v_oldest is null or now() >= v_oldest + make_interval(days => v_limit) then
    raise exception 'policy_ruleset_stale';
  end if;

  update public.policy_rulesets set status = 'retired', retired_at = now()
   where channel = v.channel and status = 'active'
  returning id into v_previous;
  update public.policy_rulesets set status = 'active', activated_at = now(), limitations_statement = p_limitations_statement
   where id = v.id;
  return jsonb_build_object('id', v.id, 'channel', v.channel, 'version', v.version, 'status', 'active',
    'sha256', v.content_sha256, 'retired', v_previous);
end;
$$;

-- Retirement by status (approved or active -> retired), by the recorded approver. Nothing is deleted.
create or replace function public.policy_retire_ruleset(p_channel text, p_version integer, p_expected_sha256 text, p_approver text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.policy_rulesets%rowtype := public.policy_ruleset_for_operation(p_channel, p_version, p_expected_sha256);
begin
  if v.status not in ('approved', 'active') then raise exception 'policy_ruleset_invalid_transition: % -> retired', v.status; end if;
  if p_approver is distinct from v.approver then raise exception 'policy_ruleset_approver_mismatch'; end if;
  update public.policy_rulesets set status = 'retired', retired_at = now() where id = v.id;
  return jsonb_build_object('id', v.id, 'channel', v.channel, 'version', v.version, 'status', 'retired');
end;
$$;

-- A freshness review of an approved or active ruleset: every source of its content, once, with its retrieval date and
-- dated version label. The reviewer and the approver differ. A review never changes content: no_change restores
-- freshness; changed records that a new version must go through review and approval.
create or replace function public.policy_record_ruleset_review(
  p_channel text, p_version integer, p_expected_sha256 text, p_reviewer text, p_approver text, p_approval_reference text,
  p_sources jsonb, p_outcome text
) returns bigint language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v public.policy_rulesets%rowtype := public.policy_ruleset_for_operation(p_channel, p_version, p_expected_sha256);
  v_id bigint;
begin
  if v.status not in ('approved', 'active') then raise exception 'policy_ruleset_not_reviewable'; end if;
  if p_reviewer is null or p_approver is null or btrim(p_reviewer) = btrim(p_approver) then
    raise exception 'policy_review_self_approval';
  end if;
  if jsonb_typeof(p_sources) is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(p_sources) e
                 where case when jsonb_typeof(e) <> 'object' then true
                            else (select count(*) from jsonb_object_keys(e)) <> 3
                              or coalesce(e ->> 'source_id', '') = '' or length(btrim(coalesce(e ->> 'version_label', ''))) not between 1 and 500
                              or e ->> 'retrieved_at' is null or (e ->> 'retrieved_at')::timestamptz > now() end)
     or (select array_agg(e ->> 'source_id' order by e ->> 'source_id') from jsonb_array_elements(p_sources) e)
        is distinct from
        (select array_agg(e ->> 'id' order by e ->> 'id') from jsonb_array_elements(v.content::jsonb -> 'sources') e) then
    raise exception 'policy_review_sources_mismatch';
  end if;
  insert into public.policy_ruleset_reviews (ruleset_id, ruleset_sha256, reviewer, approver, approval_reference, sources, outcome)
  values (v.id, v.content_sha256, p_reviewer, p_approver, p_approval_reference, p_sources, p_outcome)
  returning id into v_id;
  return v_id;
end;
$$;

-- ── Compliance deletion covers the four shop tables ──────────────────────────

-- As 0066, with the shop's policy records (compliance-only erasure) after its packages and before its products.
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

-- As 0066, counting the shop's policy records too.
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
       + (select count(*) from public.brief_evidence_packages where shop_key = v_key)
       + (select count(*) from public.policy_evidence_extensions where shop_key = v_key)
       + (select count(*) from public.product_policy_assessments where shop_key = v_key)
       + (select count(*) from public.policy_review_answers where shop_key = v_key)
       + (select count(*) from public.policy_authorisation_records where shop_key = v_key);
end;
$$;

-- ── Access ───────────────────────────────────────────────────────────────────

alter table public.policy_rulesets enable row level security;
alter table public.policy_ruleset_reviews enable row level security;
alter table public.policy_evidence_extensions enable row level security;
alter table public.product_policy_assessments enable row level security;
alter table public.policy_review_answers enable row level security;
alter table public.policy_authorisation_records enable row level security;

revoke all on table public.policy_rulesets, public.policy_ruleset_reviews, public.policy_evidence_extensions,
  public.product_policy_assessments, public.policy_review_answers, public.policy_authorisation_records
  from public, anon, authenticated, service_role;
revoke all on sequence public.policy_rulesets_id_seq, public.policy_ruleset_reviews_id_seq
  from public, anon, authenticated, service_role;
-- Read only: every write goes through the functions below.
grant select on table public.policy_rulesets, public.policy_ruleset_reviews, public.policy_evidence_extensions,
  public.product_policy_assessments, public.policy_review_answers, public.policy_authorisation_records
  to service_role;

revoke all on function public.guard_policy_ruleset(), public.guard_policy_shop_record(),
  public.erase_policy_shop_records(integer), public.policy_owner_shop(uuid, text),
  public.policy_check_package(uuid, integer, bigint, text),
  public.policy_record_evidence_extension(uuid, text, bigint, jsonb),
  public.policy_record_assessment(uuid, text, bigint, jsonb),
  public.policy_record_answer(uuid, text, bigint, text, integer, text[], text, text, jsonb, timestamptz),
  public.policy_revoke_answer(uuid, text, bigint, text),
  public.policy_record_authorisation(uuid, text, jsonb, uuid),
  public.policy_ruleset_oldest_source_review(bigint),
  public.policy_register_ruleset(text, integer, text, text, text, text, text, text),
  public.policy_ruleset_for_operation(text, integer, text),
  public.policy_approve_ruleset(text, integer, text, text, text),
  public.policy_activate_ruleset(text, integer, text, text, text, text),
  public.policy_retire_ruleset(text, integer, text, text),
  public.policy_record_ruleset_review(text, integer, text, text, text, text, jsonb, text),
  public.delete_shop_synced_data(text), public.shop_synced_row_count(text)
  from public, anon, authenticated, service_role;
-- The runtime writes. The ruleset operations stay with the migration role: an operator command, never a route.
grant execute on function public.policy_record_evidence_extension(uuid, text, bigint, jsonb),
  public.policy_record_assessment(uuid, text, bigint, jsonb),
  public.policy_record_answer(uuid, text, bigint, text, integer, text[], text, text, jsonb, timestamptz),
  public.policy_revoke_answer(uuid, text, bigint, text),
  public.policy_record_authorisation(uuid, text, jsonb, uuid),
  public.policy_ruleset_oldest_source_review(bigint)
  to service_role;
