import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/components/g2-review/workspace", () => ({ Workspace: () => null }));
import UnknownReviewer from "./not-found";
import ReviewPage, { metadata } from "./page";

type Query = { [key: string]: string | string[] | undefined };
const open = async (query: Query) => ((await ReviewPage({ searchParams: Promise.resolve(query) })) as { props: { assignment: Record<string, string> } }).props;

describe("/g2/review", () => {
  it.each([["Michael", "rule_owner", "Dante"], ["Dante", "second_reviewer", "Michael"]])("opens for %s as %s, with no session, no product and nothing of the other reviewer", async (id, role, other) => {
    const props = await open({ user_id: id });
    expect(Object.keys(props)).toEqual(["assignment"]);
    expect(props.assignment).toMatchObject({ userId: id, role });
    expect(Object.keys(props.assignment).sort()).toEqual(["fileSha256", "reviewer", "role", "runId", "userId"]);
    expect(JSON.stringify(props)).not.toContain(other);
  });

  it("picks nobody for a missing, unknown, repeated or misspelt identifier, whatever else the address holds", async () => {
    const wrong: Query[] = [{}, { user_id: "" }, { user_id: "michael" }, { user_id: "Someone" }, { user_id: ["Michael", "Dante"] }, { user: "Michael" }, { role: "rule_owner" }];
    for (const query of wrong) await expect(open(query)).rejects.toThrow("NOT_FOUND");
    expect(renderToStaticMarkup(<UnknownReviewer />)).not.toMatch(/Michael|Dante/);
  });

  it("asks search engines to stay away", () => expect(metadata.robots).toEqual({ index: false, follow: false }));
});
