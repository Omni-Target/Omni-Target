/**
 * "Shorter", "Warmer" and "Another try" (Phase 7; owner decision 2026-12-30). The writer puts one line of a saved ad another way, for free,
 * three times for each brief, over all of its versions. What it writes is only a proposal: it stands in the editor until the merchant saves
 * it as their own change (lib/line-edit.ts). A try that gave nothing is handed back. Pure; shared by the server, which counts, and the pages.
 */
export const REWRITES_PER_BRIEF = 3;
export const REWRITES = { shorter: "Shorter", warmer: "Warmer", another: "Another try" } as const;
export type RewriteKind = keyof typeof REWRITES;
export const REWRITE_KINDS = Object.keys(REWRITES) as [RewriteKind, ...RewriteKind[]];

/** One time the writer was asked, as the version keeps it. Written by the server alone. */
export interface LineRewrite { id: string; field: string; how: RewriteKind; by: string; at: string }

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {});

export const rewritesIn = (data: unknown): LineRewrite[] => { const { asked } = fields(fields(data).line_rewrites); return Array.isArray(asked) ? asked as LineRewrite[] : []; };
/** How many are left for the brief these versions belong to. */
export const rewritesLeft = (versions: ReadonlyArray<{ data: unknown }>): number => Math.max(0, REWRITES_PER_BRIEF - versions.reduce((used, { data }) => used + rewritesIn(data).length, 0));

const record = (data: unknown, asked: readonly LineRewrite[]): Fields => ({ ...fields(data), line_rewrites: { version: 1, asked } });
export const withRewrite = (data: unknown, one: LineRewrite): Fields => record(data, [...rewritesIn(data), one]);
export const withoutRewrite = (data: unknown, id: string): Fields => record(data, rewritesIn(data).filter((one) => one.id !== id));
