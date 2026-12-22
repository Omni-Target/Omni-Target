// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { reviewAssignment } from "./access";

const OWNER = { clerk_user_id: "user_SyntheticOwner", name: "Synthetic Owner", file_sha256: "a".repeat(64) };
const SECOND = { clerk_user_id: "user_SyntheticSecond", name: "Synthetic Second", file_sha256: "b".repeat(64) };
const access = (o: object = {}, reviewers: object = {}) => JSON.stringify({ run_id: "p656-20270103T100000Z", reviewers: { rule_owner: OWNER, second_reviewer: SECOND, ...reviewers }, ...o });
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

describe("who may open the review", () => {
  it("gives each reviewer only their own assignment", () => {
    const owner = reviewAssignment(OWNER.clerk_user_id, access());
    expect(owner).toEqual({ userId: OWNER.clerk_user_id, role: "rule_owner", reviewer: OWNER.name, runId: "p656-20270103T100000Z", fileSha256: OWNER.file_sha256 });
    expect(reviewAssignment(SECOND.clerk_user_id, access())).toMatchObject({ role: "second_reviewer", fileSha256: SECOND.file_sha256 });
    expect(JSON.stringify(owner)).not.toContain("Second");
  });

  it("admits nobody else, and nobody at all while it is not configured", () => {
    for (const user of [null, undefined, "", "user_SomeoneElse1", "Synthetic Owner", "user_syntheticowner"]) expect(reviewAssignment(user, access())).toBeNull();
    expect(reviewAssignment(OWNER.clerk_user_id, undefined)).toBeNull();
    expect(reviewAssignment(OWNER.clerk_user_id, "")).toBeNull();
  });

  it.each([
    ["not JSON", "{"],
    ["one person twice", access({}, { second_reviewer: { ...SECOND, clerk_user_id: OWNER.clerk_user_id } })],
    ["one name twice", access({}, { second_reviewer: { ...SECOND, name: "synthetic owner" } })],
    ["one file twice", access({}, { second_reviewer: { ...SECOND, file_sha256: OWNER.file_sha256 } })],
    ["a missing reviewer", JSON.stringify({ run_id: "p656-20270103T100000Z", reviewers: { rule_owner: OWNER } })],
    ["an email in place of an ID", access({}, { rule_owner: { ...OWNER, clerk_user_id: "owner@example.test" } })],
    ["another field", access({ seed: "x" })],
    ["no run", access({ run_id: "latest" })],
  ])("is closed to everyone with %s, and logs no value", (_name, configured) => {
    expect(reviewAssignment(OWNER.clerk_user_id, configured)).toBeNull();
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Synthetic|user_|example/);
  });
});
