// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GivenAnswer } from "@/components/campaigns/use-meta-check";
import type { MetaEligibility, MetaQuestion } from "@/lib/meta-eligibility";
import { Answers, Conditions, RuleLinks } from "./outcome";
import { CategoryName, Questionnaire } from "./questionnaire";

const RULE = { subject: "alcohol", text: null, url: "https://transparency.meta.com/policies/ad-standards/alcohol" };
const question = (over: Partial<MetaQuestion> = {}): MetaQuestion => ({
  question_id: "design_depiction", question_version: 1, text: "Does the design show any of these?", kind: "multi_select",
  options: [{ value: "alcohol", label: "Alcohol" }, { value: "weapons", label: "Weapons" }, { value: "none", label: "None of these" }, { value: "unsure", label: "I'm not sure" }],
  why: [RULE], ask_when: null, note: null, current: [], earlier: [], fact_fingerprint: "f1", ...over,
});
const check = (over: Partial<MetaEligibility> = {}): MetaEligibility => ({
  outcome: "needs_answer", detail: null, title: "We need to know more", message: "Message.", next: "Answer below.", rules: [], required: [], permissions: [], conditions: [], unchecked: [], pictures: [],
  questions: [question()], category_name: null, answers: [], evidence_package_sha256: "e1", ...over,
});

describe("what a check found", () => {
  it("lists the conditions, what the merchant must check, what the picture must keep to and Meta's own page", () => {
    const html = renderToStaticMarkup(<Conditions check={check({ conditions: ["Show the ad only to people aged 18 or over."], unchecked: [{ rule: "r", text: "Nothing in the ad makes people feel bad." }], pictures: ["It must not show alcohol."], required: ["Meta's written permission."] })} />);
    for (const words of ["aged 18 or over", "Check these yourself before you use the brief", "Nothing in the ad makes people feel bad.", "which we don’t check", "It must not show alcohol.", "What Meta asks for"]) expect(html).toContain(words);
    const link = renderToStaticMarkup(<RuleLinks rules={[{ ...RULE, text: "What it covers." }]} />);
    for (const words of [RULE.url, 'rel="noreferrer"', "opens in a new tab", "What it covers."]) expect(link).toContain(words);
  });

  it("shows an answer on record with its date, unless its question is on the page", () => {
    const answer = { question_id: "design_depiction", text: "Does the design show any of these?", labels: ["None of these"], answered_at: "2026-12-27T10:00:00.000Z", counts: false };
    const html = renderToStaticMarkup(<Answers check={check({ questions: [], answers: [answer] })} busy={false} onWithdraw={vi.fn()} />);
    for (const words of ["Your answer, 27 December 2026. It no longer counts.", "Withdraw your answer to: Does the design show any of these?"]) expect(html).toContain(words);
    expect(renderToStaticMarkup(<Answers check={check({ answers: [answer] })} busy={false} onWithdraw={vi.fn()} />)).toBe("");
  });
});

describe("answering", () => {
  let root: Root, host: HTMLElement, onSave: ReturnType<typeof vi.fn<(answer: GivenAnswer) => Promise<void>>>;
  beforeEach(() => { onSave = vi.fn(async () => {}); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const show = async (over: Partial<MetaEligibility> = {}) => { const onAnswer = vi.fn(); await act(async () => root.render(<Questionnaire check={check(over)} busy={false} onSave={onSave} onAnswer={onAnswer} />)); return onAnswer; };
  const click = (label: string) => act(async () => { [...host.querySelectorAll("label")].find((one) => one.textContent === label)!.querySelector("input")!.click(); });
  const submit = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const button = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;

  it("sends nothing before there is an answer, and all of a multiple choice after", async () => {
    const onAnswer = await show();
    expect(button().disabled).toBe(true);
    await submit();
    expect(onAnswer).not.toHaveBeenCalled();
    await click("Alcohol"); await click("Weapons"); await submit();
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith([{ question: question(), values: ["alcohol", "weapons"] }]);
  });

  it("keeps “None of these” on its own, and says what to do after “I'm not sure”", async () => {
    const onAnswer = await show();
    await click("Alcohol"); await click("I'm not sure");
    expect(host.textContent).toContain("then come back");
    await click("None of these");
    expect(host.textContent).not.toContain("then come back");
    await submit();
    expect(onAnswer.mock.calls[0][0][0].values).toEqual(["none"]);
  });

  it("asks one question at a time, a follow-up only after the answer that needs it, and saves each answer on the way", async () => {
    const material = question({ question_id: "composition_origin", text: "What is it made of?", options: [{ value: "real_fur", label: "Real fur" }, { value: "none", label: "Nothing from this list" }], current: ["none"] });
    const species = question({ question_id: "species_listing", text: "Is the species listed?", kind: "single_select", options: [{ value: "listed", label: "Yes, listed" }, { value: "not_listed", label: "No, not listed" }], ask_when: { question_id: "composition_origin", values: ["real_fur"] } });
    const onAnswer = await show({ questions: [material, species] });
    expect(host.textContent).toContain("Question 1 of 1");
    expect(button().disabled).toBe(true); // nothing changed
    await click("Real fur");
    expect(host.textContent).toContain("Question 1 of 2");
    expect(host.textContent).not.toContain("Is the species listed?");
    await submit(); // saved, and on to the next one
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ question: material, values: ["real_fur"] });
    expect(onAnswer).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Is the species listed?");
    expect(button().disabled).toBe(true); // it has no answer yet
    await click("No, not listed"); await submit();
    expect(onAnswer.mock.calls[0][0].map((one: { question: MetaQuestion; values: string[] }) => [one.question.question_id, one.values])).toEqual([["species_listing", ["not_listed"]]]);
  });

  const two = () => [question({ question_id: "audience_age", text: "Only to adults?", kind: "single_select", options: [{ value: "yes", label: "Yes" }, { value: "unsure", label: "Unsure" }] }), question({ question_id: "audience_countries", text: "Only there?", kind: "single_select", options: [{ value: "yes", label: "Yes, there" }] })];
  it("stays on the question when an answer could not be saved", async () => {
    await show({ questions: two() });
    onSave.mockRejectedValueOnce(new Error("offline"));
    await click("Yes"); await submit();
    expect(host.textContent).toContain("Only to adults?");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("couldn’t save");
    await submit();
    expect(host.textContent).toContain("Only there?");
  });

  it("comes back to the question that was not settled, with the other answers kept", async () => {
    const [age, countries] = two();
    await show({ questions: [{ ...age, current: ["yes"] }, countries] });
    expect(host.textContent).toContain("Question 2 of 2");
    await act(async () => root.render(null));
    await show({ questions: [{ ...age, current: ["unsure"] }, { ...countries, current: ["yes"] }] });
    expect(host.textContent).toContain("Only to adults?");
  });

  it("shows an answer the product has outgrown as chosen, and saves it only when the merchant says so", async () => {
    const onAnswer = await show({ questions: [question({ earlier: ["none"], note: "The product changed since you answered." })] });
    expect(host.querySelectorAll<HTMLInputElement>("input:checked")).toHaveLength(1);
    expect(button().disabled).toBe(false);
    await submit();
    expect(onAnswer.mock.calls[0][0][0].values).toEqual(["none"]);
  });

  it("asks what kind of product it is, and keeps the merchant's words", async () => {
    const asked = { question_id: "category_name", question_version: 1, text: "What kind of product is it?", fact_fingerprint: "f1", current: null };
    await act(async () => root.render(<CategoryName asked={asked} onSave={onSave} />));
    expect(button().disabled).toBe(true);
    const input = host.querySelector<HTMLInputElement>('input:not([type="radio"]):not([type="checkbox"])')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "  Camping hammock "); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await submit();
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ question: asked, values: ["Camping hammock"] });
    expect(button().textContent).toBe("Saved");
  });
});
