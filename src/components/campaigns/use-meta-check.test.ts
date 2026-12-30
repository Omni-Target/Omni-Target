import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MetaEligibility, MetaQuestion } from "@/lib/meta-eligibility";
import { fetchMetaCheck, sendMetaAnswers, withdrawMetaAnswer } from "./use-meta-check";

const RULE = { subject: "alcohol", text: null, url: "https://transparency.meta.com/policies/ad-standards/alcohol" };
const question = (over: Partial<MetaQuestion> = {}): MetaQuestion => ({
  question_id: "design_depiction", question_version: 1, text: "Does the design show any of these?", kind: "multi_select",
  options: [{ value: "alcohol", label: "Alcohol" }, { value: "weapons", label: "Weapons" }, { value: "none", label: "None of these" }],
  why: [RULE], ask_when: null, note: null, current: [], earlier: [], fact_fingerprint: "f1", ...over,
});
const check = (over: Partial<MetaEligibility> = {}): MetaEligibility => ({
  outcome: "needs_answer", detail: null, title: "We need to know more about this product", message: "Message.", next: "Answer below.", rules: [], required: [], permissions: [], conditions: [], unchecked: [], pictures: [],
  questions: [question()], category_name: null, answers: [], evidence_package_sha256: "e1", ...over,
});

describe("the requests behind the check of Meta's rules", () => {
  const network = vi.fn();
  beforeEach(() => { network.mockReset(); vi.stubGlobal("fetch", network); });
  afterEach(() => vi.unstubAllGlobals());
  const reply = (status: number, body: unknown) => Response.json(body, { status });
  const sent = () => network.mock.calls.map(([url, init]) => [url, JSON.parse(init.body)]);

  it("carries on without the check only where it is switched off; any other failure stops the brief", async () => {
    network.mockResolvedValueOnce(reply(503, { error: "This feature is not available yet.", code: "feature_not_enabled" }));
    expect(await fetchMetaCheck(1)).toBeNull();
    for (const [status, body] of [[503, { error: "Away", code: "policy_unavailable" }], [404, { error: "Product not found" }], [500, {}]] as const) {
      network.mockResolvedValueOnce(reply(status, body));
      await expect(fetchMetaCheck(1)).rejects.toThrow();
    }
  });

  it("sends each answer against the evidence and facts that were shown, and passes over one that is no longer asked", async () => {
    const [a, b] = [question(), question({ question_id: "composition_origin", fact_fingerprint: "f2" })];
    network.mockResolvedValueOnce(reply(201, {})).mockResolvedValueOnce(reply(409, { error: "x", code: "policy_question_not_actionable" }));
    await sendMetaAnswers(7, check(), [{ question: a, values: ["none"] }, { question: b, values: ["none"] }]);
    expect(sent()).toEqual([a, b].map((q) => ["/api/policy/answers", { product_id: 7, channel: "meta", question_id: q.question_id, question_version: 1, answer: ["none"], evidence_package_sha256: "e1", fact_fingerprint: q.fact_fingerprint }]));
    network.mockResolvedValueOnce(reply(409, { error: "The product changed", code: "policy_evidence_changed" }));
    await expect(sendMetaAnswers(7, check(), [{ question: a, values: ["none"] }, { question: b, values: ["none"] }])).rejects.toThrow("The product changed");
    expect(network).toHaveBeenCalledTimes(3); // the second answer is not sent after a failure
  });

  it("withdraws an answer, and treats one that is already withdrawn as done", async () => {
    network.mockResolvedValueOnce(reply(201, {})).mockResolvedValueOnce(reply(409, { code: "policy_answer_already_revoked" })).mockResolvedValueOnce(reply(503, { error: "Away" }));
    await withdrawMetaAnswer(7, "design_depiction");
    await withdrawMetaAnswer(7, "design_depiction");
    await expect(withdrawMetaAnswer(7, "design_depiction")).rejects.toThrow("Away");
    expect(sent()[0]).toEqual(["/api/policy/answers/revoke", { product_id: 7, question_id: "design_depiction" }]);
  });
});
