import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META_OUTCOMES, needsReading, outcomeAllowsBrief, type MetaEligibility, type MetaQuestion } from "@/lib/meta-eligibility";
import { MetaCheckPanel, type MetaCheckPanelProps } from "./meta-check-panel";
import { fetchMetaCheck, sendMetaAnswers, withdrawMetaAnswer } from "./use-meta-check";

const RULE = { subject: "alcohol", text: null, url: "https://transparency.meta.com/policies/ad-standards/alcohol" };
const question = (over: Partial<MetaQuestion> = {}): MetaQuestion => ({
  question_id: "design_depiction", question_version: 1, text: "Does the design show any of these?", kind: "multi_select",
  options: [{ value: "alcohol", label: "Alcohol" }, { value: "weapons", label: "Weapons" }, { value: "none", label: "None of these" }],
  why: [RULE], ask_when: null, note: null, current: [], fact_fingerprint: "f1", ...over,
});
const check = (over: Partial<MetaEligibility> = {}): MetaEligibility => ({
  outcome: "needs_answer", detail: null, title: "We need to know more about this product", message: "Message.", next: "Answer below.", rules: [], required: [], conditions: [], unchecked: [], pictures: [],
  questions: [question()], answers: [], evidence_package_sha256: "e1", ...over,
});
const props = (over: Partial<MetaCheckPanelProps> = {}) => ({ check: check(), productName: "Plain tee", busy: false, error: "", onBack: vi.fn(), onRecheck: vi.fn(), onAnswer: vi.fn(), onWithdraw: vi.fn(), onWriteBrief: vi.fn(), ...over });

describe("what the panel offers for each outcome", () => {
  it.each(META_OUTCOMES)("%s: shows the message and the next step, and lets the brief be written only when it may be", (outcome) => {
    const html = renderToStaticMarkup(<MetaCheckPanel {...props({ check: check({ outcome, title: "The title", message: "The message.", next: outcomeAllowsBrief(outcome) ? null : "The next step.", questions: outcome === "needs_answer" ? [question()] : [] }) })} />);
    for (const words of ["The title", "The message."]) expect(html).toContain(words);
    expect(html.includes("The next step.")).toBe(!outcomeAllowsBrief(outcome));
    expect(html.includes("Write the brief")).toBe(outcomeAllowsBrief(outcome));
    expect(html.includes("Check again</")).toBe(!outcomeAllowsBrief(outcome) && outcome !== "needs_answer");
    expect(html).toContain("Back to the brief");
  });

  it("lists the conditions, what the merchant must check, what the picture must keep to and Meta's own page", () => {
    const html = renderToStaticMarkup(<MetaCheckPanel {...props({ check: check({ outcome: "allowed_with_limits", next: null, questions: [], conditions: ["Show the ad only to people aged 18 or over."],
      unchecked: [{ rule: "no_inferiority_statements", text: "Nothing in the ad makes people feel bad." }], pictures: ["It must not show alcohol."], rules: [RULE] }) })} />);
    for (const words of ["aged 18 or over", "Check these yourself before you use the brief", "Nothing in the ad makes people feel bad.", "we can&#x27;t check them for you", "which we don&#x27;t check", "It must not show alcohol.", RULE.url]) expect(html).toContain(words);
    expect(html).toContain('rel="noreferrer"');
  });

  it("is skipped only for a product with no rule and no warning about its picture", () => {
    expect(META_OUTCOMES.filter((outcome) => !needsReading(check({ outcome })))).toEqual(["allowed"]);
    expect(needsReading(check({ outcome: "allowed", pictures: ["It must not show weapons in a violent setting."] }))).toBe(true);
  });

  it("shows the answers on record with their date, and which no longer count", () => {
    const answer = { question_id: "design_depiction", text: "Does the design show any of these?", labels: ["None of these"], answered_at: "2026-12-27T10:00:00.000Z", counts: false };
    const html = renderToStaticMarkup(<MetaCheckPanel {...props({ check: check({ outcome: "prohibited", questions: [], answers: [answer] }) })} />);
    for (const words of ["Your answers", "Answered on 27 December 2026. This answer no longer counts", "Withdraw your answer to: Does the design show any of these?"]) expect(html).toContain(words);
    // While its question is asked again, the answer is changed there and not listed twice.
    expect(renderToStaticMarkup(<MetaCheckPanel {...props({ check: check({ answers: [answer] }) })} />)).not.toContain("Your answers");
  });
});

describe("answering", () => {
  let root: Root;
  let host: HTMLElement;
  beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const show = (p: MetaCheckPanelProps) => act(async () => root.render(<MetaCheckPanel {...p} />));
  const click = (label: string) => act(async () => { document.getElementById([...host.querySelectorAll("label")].find((l) => l.textContent === label)!.htmlFor)!.click(); });
  const submit = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

  it("puts the reader at the heading, and asks for every answer before it sends any", async () => {
    const p = props();
    await show(p);
    expect(document.activeElement?.textContent).toBe(p.check.title);
    await submit();
    expect(p.onAnswer).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Please answer every question above.");
    await click("Alcohol");
    await click("Weapons");
    await submit();
    expect(p.onAnswer).toHaveBeenCalledExactlyOnceWith([{ question: p.check.questions[0], values: ["alcohol", "weapons"] }]);
  });

  it("keeps “None of these” on its own", async () => {
    const p = props();
    await show(p);
    await click("Alcohol");
    await click("None of these");
    await submit();
    expect(vi.mocked(p.onAnswer).mock.calls[0][0][0].values).toEqual(["none"]);
  });

  it("asks a follow-up only after the answer that needs it, and sends only what changed", async () => {
    const material = question({ question_id: "composition_origin", text: "What is it made of?", options: [{ value: "real_fur", label: "Real fur" }, { value: "none", label: "Nothing from this list" }], current: ["none"] });
    const species = question({ question_id: "species_listing", text: "Is the species listed?", kind: "single_select", options: [{ value: "listed", label: "Yes, listed" }, { value: "not_listed", label: "No, not listed" }], ask_when: { question_id: "composition_origin", values: ["real_fur"] } });
    const p = props({ check: check({ questions: [material, species] }) });
    await show(p);
    expect(host.textContent).not.toContain("Is the species listed?");
    await submit(); // nothing changed
    expect(p.onAnswer).not.toHaveBeenCalled();
    await click("Real fur");
    expect(host.textContent).toContain("Is the species listed?");
    await submit(); // the follow-up has no answer yet
    expect(p.onAnswer).not.toHaveBeenCalled();
    await click("No, not listed");
    await submit();
    expect(vi.mocked(p.onAnswer).mock.calls[0][0].map((a: { question: MetaQuestion; values: string[] }) => [a.question.question_id, a.values])).toEqual([["composition_origin", ["real_fur"]], ["species_listing", ["not_listed"]]]);
  });
});

describe("the requests behind it", () => {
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
