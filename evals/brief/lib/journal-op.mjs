#!/usr/bin/env node
// One spend-journal operation. spend-guard.mjs runs this only under `flock --exclusive` on the journal's lock file, so
// read, decide, append and fsync happen atomically with respect to every other process. Output: one JSON line.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { computeState, decide, JournalCorruptError, parseJournal, sealEntry } from "./journal.mjs";

const [journalPath, op, payloadJson] = process.argv.slice(2);
const reply = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

try {
  const payload = JSON.parse(payloadJson ?? "{}");
  const exists = existsSync(journalPath);
  if (!exists && op !== "init") {
    reply({ ok: false, reason: "journal_missing" });
  } else {
    const { bodies, lastHash } = parseJournal(exists ? readFileSync(journalPath, "utf8") : "");
    const decision = decide(computeState(bodies), op, payload, new Date().toISOString());
    if (!decision.ok) {
      reply(decision);
    } else {
      if (decision.bodies.length > 0) {
        let prev = lastHash;
        const text = decision.bodies.map((body) => {
          const entry = sealEntry(prev, body);
          prev = entry.hash;
          return `${JSON.stringify(entry)}\n`;
        }).join("");
        // "wx" on first write: init can never overwrite a journal another process just created.
        const fd = openSync(journalPath, exists ? "a" : "wx");
        try {
          writeSync(fd, text);
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
        if (!exists) {
          const dirFd = openSync(dirname(journalPath), "r");
          try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
        }
      }
      reply({ ok: true, ...decision.result });
    }
  }
} catch (error) {
  reply({ ok: false, reason: error instanceof JournalCorruptError ? "journal_corrupt" : "journal_error", detail: String(error?.message ?? error) });
}
