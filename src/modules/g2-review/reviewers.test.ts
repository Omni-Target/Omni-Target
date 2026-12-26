// @vitest-environment node
import { describe, expect, it } from "vitest";
import { G2_RUN, reviewAssignment } from "./reviewers";

describe("the two reviewer identifiers", () => {
  it("maps Michael to the rule owner and Dante to the second reviewer, each with their own file", () => {
    const michael = reviewAssignment("Michael");
    const dante = reviewAssignment("Dante");
    expect(michael).toMatchObject({ userId: "Michael", role: "rule_owner", reviewer: "product owner", runId: G2_RUN });
    expect(dante).toMatchObject({ userId: "Dante", role: "second_reviewer", reviewer: "Dante", runId: G2_RUN });
    for (const a of [michael, dante]) expect(a?.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(michael?.fileSha256).not.toBe(dante?.fileSha256);
    expect(JSON.stringify(michael)).not.toContain("Dante");
    expect(JSON.stringify(dante)).not.toMatch(/Michael|product owner/);
  });

  it.each([undefined, "", " ", "michael", "DANTE", "Michael ", "Michael,Dante", "rule_owner", "product owner", "constructor", "__proto__", ["Michael"], ["Michael", "Dante"]].map((id) => [id]))("refuses %j", (id) => {
    expect(reviewAssignment(id)).toBeNull();
  });
});
