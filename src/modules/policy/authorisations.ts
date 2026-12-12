import type { AuthorisationStatus, PolicyAuthorisationRecord } from "./contract";

/**
 * Authorisation lifecycle (Phase 6.5, task 2). Only a verified record whose typed scope covers the requirement could
 * satisfy it, and V1 has no approved verification process: verified records are not accepted, so every
 * external_authorisation requirement stays outstanding and its product withholds (decision step 7). The status below is
 * reported to show the merchant what is outstanding; it never changes a decision.
 *
 * Which records are reported. A record is counted for a requirement when its template and holder type are the
 * requirement's. With several, the most advanced state is reported: verified (not accepted in V1), attested, expired,
 * revoked, missing. No record: required.
 *
 * This is a display filter, NOT scope verification. It does not read the record's scope (activity, products,
 * jurisdictions), its holder reference, its issuer or valid_from, and a status it returns never satisfies a requirement.
 * Before any future version accepts a verified authorisation, it needs full typed-scope matching (FR11 and the spec's
 * typed scope model): the holder type must match the requirement's template, and the activity, products, jurisdictions
 * and validity (from and until) must each cover this product and its target geography at the assessment time. A
 * dimension that cannot be determined (for example, which ad account will be used) never matches. That check does not
 * exist yet, and this helper must not be reused as one.
 */
const PRECEDENCE: readonly AuthorisationStatus[] = ["verified_not_accepted_v1", "attested", "expired", "revoked", "missing"];

/** One record's state at the assessment time (the service records it in the time state; task 6.5-4). */
export function recordStatus(record: PolicyAuthorisationRecord, assessedAt: number): AuthorisationStatus {
  if (record.state === "revoked") return "revoked";
  if (record.state === "missing") return "missing";
  const validUntil = record.valid_until === null ? Number.NaN : Date.parse(record.valid_until);
  if (record.valid_until !== null && (Number.isNaN(validUntil) || validUntil <= assessedAt)) return "expired";
  return record.state === "verified" ? "verified_not_accepted_v1" : "attested";
}

export function authorisationStatus(
  records: readonly PolicyAuthorisationRecord[],
  requirement: { template: string; holder_type: string },
  assessedAt: number,
): AuthorisationStatus {
  const statuses = new Set(
    records.filter((r) => r.template === requirement.template && r.holder_type === requirement.holder_type).map((r) => recordStatus(r, assessedAt)),
  );
  return PRECEDENCE.find((status) => statuses.has(status)) ?? "required";
}
