-- Reverts 0070_store_evidence_package.sql: drops the capture function. Packages it stored stay: brief_evidence_packages
-- is append-only, compliance deletion covers them, and the policy service reads them like any stored package.
-- Revert the application code that calls it (capture.ts) first.

drop function if exists public.store_evidence_package(uuid, text, bigint, jsonb);
