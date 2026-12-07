import { createHash } from "node:crypto";

/**
 * Canonical JSON for evidence packages (Phase 6, task 4; I1). One package has exactly one text, so its SHA-256 is its
 * key (migration 0066 checks `sha256 = sha256(canonical)`):
 *  - object keys sorted by UTF-16 code unit (as RFC 8785), no whitespace;
 *  - strings in Unicode NFC; text that cannot be stored as JSON in Postgres (NUL, lone surrogates) is replaced;
 *  - members whose value is `undefined` are omitted; `-0` is written as `0`;
 *  - anything else that JSON would change silently (non-finite numbers, dates, maps, `undefined` in an array, two
 *    keys that are equal after NFC) is refused, so a package never hashes differently from what it says.
 * Array order is kept: the builder puts every list in a stable order before canonicalising.
 */
export function canonicalJson(value: unknown): string {
  return serialise(value, "$");
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** The NFC form of a string, safe to store as JSON text. */
export function canonicalString(value: string): string {
  return value.replace(/\u0000/g, "").replace(LONE_SURROGATE, "�").normalize("NFC");
}

function serialise(value: unknown, path: string): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new TypeError(`canonical JSON: non-finite number at ${path}`);
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case "string":
      return JSON.stringify(canonicalString(value));
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((item, index) => {
          if (item === undefined) throw new TypeError(`canonical JSON: undefined at ${path}[${index}]`);
          return serialise(item, `${path}[${index}]`);
        }).join(",")}]`;
      }
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`canonical JSON: unsupported object at ${path}`);
      const record = value as Record<string, unknown>;
      const members = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .map((key) => [canonicalString(key), key] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      for (let i = 1; i < members.length; i++) {
        if (members[i][0] === members[i - 1][0]) throw new TypeError(`canonical JSON: duplicate key "${members[i][0]}" at ${path}`);
      }
      return `{${members.map(([key, original]) => `${JSON.stringify(key)}:${serialise(record[original], `${path}.${key}`)}`).join(",")}}`;
    }
    default:
      throw new TypeError(`canonical JSON: unsupported ${typeof value} at ${path}`);
  }
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export type DeepReadonly<T> =
  T extends (infer U)[] ? readonly DeepReadonly<U>[] :
  T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } :
  T;

/** Freezes a value and everything it holds, so a built package cannot change in memory. */
export function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value as DeepReadonly<T>;
}
