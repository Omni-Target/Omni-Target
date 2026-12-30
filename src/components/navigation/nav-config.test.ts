import { describe, expect, it } from "vitest";
import { inStudio, isHere } from "./nav-config";

describe("where the merchant is", () => {
  it.each([["/campaigns", "/campaigns"], ["/campaigns/c1/studio", "/campaigns"], ["/campaigns/c1", "/briefs"], ["/campaigns/c1/full", "/briefs"], ["/briefs", "/briefs"]])("%s belongs to %s alone", (path, place) => {
    expect(["/dashboard", "/products", "/meta-rules", "/campaigns", "/briefs"].filter((href) => isHere(href, path))).toEqual([place]);
    expect(inStudio(path)).toBe(place === "/campaigns");
  });
});
