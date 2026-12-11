import type { AuthorisationStatus, PolicyAuthorisationRecord } from "./contract";

/**
 * Authorisation lifecycle (Phase 6.5, task 2). Only a verified record whose typed scope covers the requirement could
 * satisfy it, and V1 has no approved verification process: verified records are not accepted, so every
 * external_authorisation requirement stays outstanding and its product withholds (decision step 7). The status below is
 * reported to show the merchant what is outstanding; it never changes a decision.
 *
 * A record applies to a requirement when its template and holder type are the requirement's. With several, the most
 * advanced state is reported: verified (not accepted in V1), attested, expired, revoked, missing. No record: required.
 */
const PRECEDENCE: readonly AuthorisationStatus[] = ["verified_not_accepted_v1", "attested", "expired", "revoked", "missing"];

function recordStatus(record: PolicyAuthorisationRecord, assessedAt: number): AuthorisationStatus {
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
