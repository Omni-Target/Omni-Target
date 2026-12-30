// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MetaEligibility } from "@/lib/meta-eligibility";
import { Permissions } from "./permissions";

const permission = { requirement_type: "meta_written_permission", holder_type: "meta_business", issuers: ["Meta"], text: "Meta's written permission.", noted: "no" as const };
const check = (over: Partial<MetaEligibility["permissions"][number]> = {}) => ({ outcome: "needs_permission", permissions: [{ ...permission, ...over }] }) as unknown as MetaEligibility;

describe("noting a permission", () => {
  let root: Root, host: HTMLElement, sent: Array<{ path: string; body: Record<string, unknown> }>, records: unknown[], refuse: boolean;
  const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0)); });
  const show = async (of = check()) => { await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><Permissions check={of} productId="42" /></QueryClientProvider>)); await settle(); };
  const press = async (name: string) => { await act(async () => [...document.querySelectorAll("button")].find((one) => one.textContent === name)!.click()); await settle(); };
  const fill = async (label: string, value: string) => { const box = [...host.querySelectorAll("label")].find((one) => one.textContent?.startsWith(label))!, input = document.getElementById(box.htmlFor) as HTMLInputElement; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); }); };

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); sent = []; records = []; refuse = false;
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      if (!init?.body) return Response.json({ satisfies_requirements: false, records });
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      sent.push({ path, body });
      if (refuse) return Response.json({ error: "This record has already been replaced", code: "policy_authorisation_already_superseded" }, { status: 409 });
      records = path.endsWith("/revoke") ? [] : [{ ...(body.record as object), id: "n1", current: true, status: "attested" }];
      return Response.json({}, { status: 201 });
    }));
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  it("asks for what is missing before it sends anything, and then sends all that the server needs", async () => {
    await show();
    await press("I already have this");
    await press("Save the note");
    expect(sent).toEqual([]);
    expect([...host.querySelectorAll('[role="alert"]')].map((one) => one.textContent)).toEqual(["Add the last day it is valid.", "Say who holds it.", "Add the number or name on the document."]);
    await fill("Valid until", "2099-06-30"); await fill("Which Meta business", "Tansy & Vale"); await fill("Reference", " LS-204 ");
    await press("Save the note");
    expect(sent).toEqual([{ path: "/api/policy/authorisations", body: { channel: "meta", supersedes: null, record: { requirement_type: "meta_written_permission", holder_type: "meta_business", holder_reference: "Tansy & Vale", issuer: "Meta", reference: "LS-204", valid_until: "2099-06-30T23:59:59.000Z", state: "attested" } } }]);
    expect(host.textContent).toContain("Reference LS-204. Valid until 30 June 2099.");
  });

  it("names the product itself as the holder of a product's approval", async () => {
    await show(check({ holder_type: "product", requirement_type: "external_product_approval", issuers: ["WHO", "US FDA"] }));
    await press("I already have this");
    await fill("Who gave it to you", "WHO"); await fill("Valid until", "2099-01-01"); await fill("Reference", "PQ-1");
    await press("Save the note");
    expect(sent[0].body).toMatchObject({ record: { holder_type: "product", holder_reference: "42", issuer: "WHO" } });
  });

  it("says what the server refused, and keeps what was typed", async () => {
    refuse = true;
    await show();
    await press("I already have this");
    await fill("Valid until", "2099-06-30"); await fill("Which Meta business", "Tansy"); await fill("Reference", "LS-204");
    await press("Save the note");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("This record has already been replaced");
    expect([...host.querySelectorAll("input")].map((one) => one.value)).toContain("LS-204");
  });

  it("offers nothing where Meta asks for no permission a merchant can hold", async () => {
    await show({ ...check(), permissions: [] } as MetaEligibility);
    expect(host.innerHTML).toBe("");
  });
});
