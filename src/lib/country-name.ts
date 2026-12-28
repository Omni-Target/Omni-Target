const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/** A country's English name from its two-letter code. */
export function countryName(code: string | null): string {
  if (!code) return "the target country";
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}
