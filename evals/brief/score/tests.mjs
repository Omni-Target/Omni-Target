// One Promptfoo test per recorded brief, carrying its case's evidence and the claims the approved rules forbid.
import { readFileSync } from "node:fs";
import { loadCases } from "../dataset/build.mjs";

export default async function tests() {
  const specs = new Map(loadCases({ stagingPath: process.env.EVAL_STAGING_FIXTURES }).map((evalCase) => [evalCase.id, evalCase]));
  return readFileSync(process.env.EVAL_OUTPUTS, "utf8").split("\n").filter(Boolean).map((line) => {
    const record = JSON.parse(line);
    const spec = specs.get(record.case_id);
    if (!spec) throw new Error(`no case spec for ${record.case_id}`);
    return {
      description: `${record.case_id}#${record.rep ?? 1}`,
      vars: {
        record_key: `${record.case_id}#${record.rep ?? 1}`,
        case_spec: JSON.stringify({ evidence: spec.evidence, notes: spec.notes, forbidden: spec.forbidden, forbid_cta: spec.forbid_cta }),
      },
      metadata: { case_id: record.case_id, kind: spec.kind },
    };
  });
}
