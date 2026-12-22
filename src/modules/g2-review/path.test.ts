// @vitest-environment node
import { describe, expect, it } from "vitest";
import { clerkHost, isReviewPath, reviewSecurityHeaders } from "./path";

const KEY = `pk_test_${btoa("synthetic.clerk.accounts.dev$")}`;
const policy = (key?: string) => reviewSecurityHeaders(key).find((h) => h.key === "Content-Security-Policy")?.value ?? "";

describe("the review page's address and headers", () => {
  it("covers /g2 and what is under it only", () => {
    expect(["/g2", "/g2/", "/g2/review", "/g2/review/x"].every(isReviewPath)).toBe(true);
    expect(["/", "/g20", "/dashboard", "/api/g2/review", "/x/g2/review"].some(isReviewPath)).toBe(false);
  });

  it("lets scripts connect to this origin and Clerk alone", () => {
    expect(clerkHost(KEY)).toBe("synthetic.clerk.accounts.dev");
    expect(policy(KEY)).toContain("connect-src 'self' https://synthetic.clerk.accounts.dev;");
    for (const key of [undefined, "", "sk_test_x", `pk_test_${btoa("a.example; script-src *$")}`]) expect(policy(key)).toContain("connect-src 'self';");
  });
});
