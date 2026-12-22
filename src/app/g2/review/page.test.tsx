import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@clerk/nextjs/server", () => ({ auth }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/components/g2-review/workspace", () => ({ Workspace: () => null }));
import ReviewPage, { metadata } from "./page";

const reviewer = (n: string) => ({ clerk_user_id: `user_Synthetic${n}`, name: `Synthetic ${n}`, file_sha256: (n === "One" ? "a" : "b").repeat(64) });
beforeEach(() => vi.stubEnv("G2_REVIEW_ACCESS", JSON.stringify({ run_id: "p656-20270103T100000Z", reviewers: { rule_owner: reviewer("One"), second_reviewer: reviewer("Two") } })));

describe("/g2/review", () => {
  it("sends a reviewer their own assignment: no product, and nothing of the other reviewer", async () => {
    auth.mockResolvedValue({ userId: "user_SyntheticTwo" });
    const { props } = (await ReviewPage()) as { props: { assignment: object } };
    expect(Object.keys(props)).toEqual(["assignment"]);
    expect(props.assignment).toEqual({ userId: "user_SyntheticTwo", role: "second_reviewer", reviewer: "Synthetic Two", runId: "p656-20270103T100000Z", fileSha256: "b".repeat(64) });
  });

  it("does not exist for anyone else, or for a reviewer while access is not configured", async () => {
    for (const userId of [null, "user_AMerchant01"]) {
      auth.mockResolvedValue({ userId });
      await expect(ReviewPage()).rejects.toThrow("NOT_FOUND");
    }
    vi.stubEnv("G2_REVIEW_ACCESS", "");
    auth.mockResolvedValue({ userId: "user_SyntheticOne" });
    await expect(ReviewPage()).rejects.toThrow("NOT_FOUND");
  });

  it("asks search engines to stay away", () => expect(metadata.robots).toEqual({ index: false, follow: false }));
});
