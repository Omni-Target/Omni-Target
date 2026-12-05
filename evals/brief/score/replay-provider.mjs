// The score stage's only "provider": it returns an output the run stage already recorded. It never calls a model, holds
// no API key and opens no connection (I6, D11). EVAL_OUTPUTS points at the run's outputs.jsonl (or the CI fixtures).
import { readFileSync } from "node:fs";

let records;
function load() {
  if (!records) {
    records = new Map();
    for (const line of readFileSync(process.env.EVAL_OUTPUTS, "utf8").split("\n").filter(Boolean)) {
      const record = JSON.parse(line);
      records.set(`${record.case_id}#${record.rep ?? 1}`, record);
    }
  }
  return records;
}

export default class ReplayProvider {
  id() {
    return "replay";
  }

  async callApi(prompt) {
    const record = load().get(String(prompt).trim());
    if (!record) return { error: `no recorded output for ${prompt}` };
    return { output: JSON.stringify(record) };
  }
}
