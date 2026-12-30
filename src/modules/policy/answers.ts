import type { AnswerUse, PolicyAnswerRecord, PolicyProductEvidence } from "./contract";
import { factFingerprint } from "./facts";
import type { PreparedRuleset, QuestionDef } from "./ruleset";

/**
 * The answer snapshot (Phase 6.5, task 2). An answer counts only for its question version and the exact product facts
 * it was given against. Any of these drops it, and the area it serves becomes unresolved:
 *  - its question is unknown, or its version is not the ruleset's (retired);
 *  - it is revoked or superseded;
 *  - it was given after the assessment time, its valid_until has passed, or valid_until is later than the question
 *    allows (valid_for_months after it was given);
 *  - its fact fingerprint differs from the current evidence's;
 *  - its value is malformed: empty, repeated, not an option of the question, more than one value for a single-select
 *    question, or 'none' combined with another value;
 *  - another valid answer to the same question exists (ambiguous: both are dropped).
 */
export interface AnswerSnapshot {
  /** question_id -> the valid answer's values. */
  readonly values: ReadonlyMap<string, readonly string[]>;
  readonly uses: readonly AnswerUse[];
}

/** `months` calendar months after an instant, in UTC (JavaScript's setUTCMonth: 29 February plus 12 months is 1 March). */
export function addMonthsUtc(instant: number, months: number): number {
  const date = new Date(instant);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.getTime();
}

/** The longest text answer: one short name of a kind of product. */
export const MAX_TEXT_ANSWER = 60;

/** Option values only: non-empty, no repeats, exactly one for a single-select question, and 'none' alone. A text question takes one short line. */
export function wellFormedAnswer(question: QuestionDef, answer: readonly string[]): boolean {
  if (answer.length === 0 || new Set(answer).size !== answer.length) return false;
  if (question.kind === "text") return answer.length === 1 && answer[0].trim().length >= 2 && answer[0].length <= MAX_TEXT_ANSWER && !/\p{Cc}/u.test(answer[0]);
  if (!answer.every((value) => question.options.has(value))) return false;
  if (question.kind === "single_select" && answer.length !== 1) return false;
  return !(answer.includes("none") && answer.length > 1);
}

function invalidReason(record: PolicyAnswerRecord, ruleset: PreparedRuleset, evidence: PolicyProductEvidence, assessedAt: number): AnswerUse["reason"] {
  const question = ruleset.questions.get(record.question_id);
  if (!question) return "unknown_question";
  if (record.question_version !== question.version) return "question_version_retired";
  if (record.status !== "active") return "not_active";
  const answeredAt = Date.parse(record.answered_at);
  const validUntil = Date.parse(record.valid_until);
  if (Number.isNaN(answeredAt) || Number.isNaN(validUntil) || !Array.isArray(record.answer) || !wellFormedAnswer(question, record.answer)) return "malformed_answer";
  if (answeredAt > assessedAt) return "answered_after_assessment";
  if (validUntil <= assessedAt) return "expired";
  if (validUntil > addMonthsUtc(answeredAt, question.valid_for_months)) return "validity_exceeds_question";
  if (record.fact_fingerprint !== factFingerprint(evidence, question.fact_keys)) return "fingerprint_mismatch";
  return null;
}

export function answerSnapshot(ruleset: PreparedRuleset, evidence: PolicyProductEvidence, records: readonly PolicyAnswerRecord[], assessedAt: number): AnswerSnapshot {
  const uses: AnswerUse[] = [];
  const valid = new Map<string, PolicyAnswerRecord[]>();
  for (const record of records) {
    const reason = invalidReason(record, ruleset, evidence, assessedAt);
    if (reason !== null) {
      uses.push({ question_id: record.question_id, valid: false, reason });
      continue;
    }
    const list = valid.get(record.question_id) ?? [];
    list.push(record);
    valid.set(record.question_id, list);
  }
  const values = new Map<string, readonly string[]>();
  for (const [questionId, list] of valid) {
    if (list.length > 1) {
      for (let i = 0; i < list.length; i++) uses.push({ question_id: questionId, valid: false, reason: "duplicate_answer" });
      continue;
    }
    values.set(questionId, Object.freeze([...list[0].answer]));
    uses.push({ question_id: questionId, valid: true, reason: null });
  }
  const key = (use: AnswerUse) => `${use.question_id}\u0000${use.valid ? 0 : 1}\u0000${use.reason ?? ""}`;
  uses.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return { values, uses: Object.freeze(uses) };
}
