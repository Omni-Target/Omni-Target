"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { GoRow } from "@/components/ui/page-parts";
import { BLOCKS, type ShopReading } from "@/modules/ingestion/reading";
import type { Landed } from "./engine";
import { DRAWN } from "./engine-math";
import { EnginePage } from "./engine-page";
import { Mark } from "./engine";
import { FIRST_JOBS } from "./jobs";
import { firstProblem, partsIn, type Problem, problemWith, sayPartsIn, sinceWords } from "./words";

/** Where Shopify asks the merchant for the permissions the app already lists; it never asks for more than those. */
export const GIVE_PERMISSION = "/api/auth/shopify/connect?from=dashboard";
const SLOW_AFTER_MS = 2 * 60_000;

/** The server's word for a block, for a screen reader. */
export const SAID = { waiting: "being read", reading: "being read", done: "in", unread: "not read", needs_permission: "needs your permission", withheld: "closed by Shopify", unknown: "not known right now" } as const;
export const sayBlock = (reading: ShopReading, i: number) => `${FIRST_JOBS[i].name}, ${SAID[reading.blocks[BLOCKS[i]]]}. What this is`;

/** The clock on the page, for "2 minutes ago". */
export function useNow(every = 20_000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => { const timer = setInterval(() => setNow(Date.now()), every); return () => clearInterval(timer); }, [every]);
  return now;
}

export function heldBlock(reading: ShopReading, going: boolean, i: number) {
  const block = BLOCKS[i], state = reading.blocks[block], problem = problemWith(block, reading, going);
  if (problem) return { title: problem.title, text: problem.text, more: problem.state === "needs_permission" ? <Give /> : undefined };
  const more = state === "done" ? <p className="flex items-center gap-2 type-tm text-lagoon-800"><Mark state="done" size={22} />{block === "shop" ? "We’ve read this part." : "This part is in."}</p>
    : block === "customers" ? <Aside>This block gets its tick last of these four. We can only count who came back once every order is in.</Aside>
      : block === "shop" ? <Aside>We read this on its own, usually just after the rest.</Aside> : undefined;
  return { title: FIRST_JOBS[i].name, text: FIRST_JOBS[i].what, more };
}

const Aside = ({ children }: { children: React.ReactNode }) => <p className="flex items-start gap-2 type-bm text-slate"><Icon name="info" size={18} className="mt-px text-lagoon-600" />{children}</p>;
export const Give = () => <Button asChild><a href={GIVE_PERMISSION}><Icon name="store" size={18} />Give permission</a></Button>;

function ProblemCard({ problem }: { problem: Problem }) {
  return (
    <div className="arrive flex flex-col items-start gap-3">
      <p className="flex items-center gap-2.5 type-tm text-slate"><Mark state={DRAWN[problem.state]} size={30} />{problem.state === "needs_permission" ? "We need your yes" : "One part isn’t in"}</p>
      <div className="flex flex-col gap-1.5"><h2 className="type-hm md:type-hl">{problem.title}</h2><p className="type-bl text-slate">{problem.text}</p></div>
      {problem.until && <p className="type-bm">{problem.until}</p>}
      {problem.state === "needs_permission" && <Give />}
    </div>
  );
}

export function WhileYouWait() {
  return (
    <div className="arrive flex flex-col gap-1.5">
      <h2 className="mb-1 type-hm md:type-hl">Good to do while you wait</h2>
      <GoRow href="/settings#brand-voice" icon="pencil" tone="white" title="Your brand’s voice" text="Which words to use, and which to avoid." />
      <GoRow href="/settings#costs" icon="coins" tone="white" title="What an order costs you" text="Delivery and payment fees, so we can tell you what a sale earns." />
      <p className="mt-1.5 type-bm text-slate">Or press a block to see what it does. The big wheel spins too.</p>
    </div>
  );
}

function CannotTell({ reading, onCheck, checking }: { reading: ShopReading; onCheck: () => void; checking: boolean }) {
  const count = partsIn(reading).length;
  return (
    <div className="arrive flex flex-col items-start gap-3">
      <div className="flex flex-col gap-1.5">
        <h2 className="type-hm md:type-hl">{count ? `${["", "One part is", "Two parts are", "Three parts are", "Four parts are"][count] ?? "The parts are"} in, and ${count === 1 ? "it stays" : "they stay"} in` : "Nothing is in yet"}</h2>
        <p className="type-bl text-slate">We haven’t heard from {count ? "the others" : "the reading"} for a while. If the reading has stopped, we start it again by ourselves. You don’t need to do anything.</p>
      </div>
      <Button variant="secondary" onClick={onCheck} isLoading={checking}>{!checking && <Icon name="refresh" size={18} />}Check again</Button>
    </div>
  );
}

export interface FirstLookProps {
  shop: string | null;
  reading: ShopReading;
  /** Our own question got no answer; what is shown may be a little old. */
  outOfSight: boolean;
  onCheck: () => void;
  checking: boolean;
  landing?: readonly Landed[] | null;
  /** Shown beside the shop's name: the way to the products that are already in. */
  aside?: React.ReactNode;
}

/** The first look at a shop, right after connecting it: one block for each part, and only what the server has confirmed. */
export function FirstLook({ shop, reading, outOfSight, onCheck, checking, landing, aside }: FirstLookProps) {
  const now = useNow();
  const states = React.useMemo(() => BLOCKS.map((block) => DRAWN[reading.blocks[block]]), [reading.blocks]);
  const halted = states.includes("unknown"), going = reading.phase !== "ended", over = !states.includes("busy") && !halted;
  const problem = firstProblem(reading, going);
  const news = reading.lastNewsAt && now - Date.parse(reading.lastNewsAt) > SLOW_AFTER_MS ? sinceWords(reading.lastNewsAt, now) : null;

  const words = (job: number): readonly [string, string] | null => {
    if (halted) return ["We can’t see right now", "if the reading is still going."];
    if (over) return [states.every((state) => state === "done") ? "Everything is in." : "We’ve read what we could.", "Now we’re working out your numbers."];
    if (BLOCKS[job] === "customers" && reading.blocks.orders === "done") return ["Your orders are in.", "Who came back is counted last."];
    return null;
  };
  const status = outOfSight ? { tone: "slow" as const, text: "We can’t reach Omnitarget right now, so this may be a little old. We keep trying." }
    : halted ? { tone: "slow" as const, text: "We keep checking, also when you’re on another page. Nothing in your shop is affected." }
      : over ? { tone: "calm" as const, text: "You can leave this page. Your numbers will be on Home when they’re ready." }
        : news ? { tone: "slow" as const, text: `We’re still reading, and the last news came ${news}. Shops with many orders take longer. You can leave, and we’ll keep going.` }
          : { tone: "calm" as const, text: "You can leave this page, and we’ll keep reading. Shopify doesn’t tell us how long it takes, so we won’t guess." };

  return (
    <EnginePage
      title="Reading your shop for the first time"
      over={<><Icon name="circle-check" size={18} className="text-lagoon-600" /><span className="flex-1">{shop ?? "Your shop"} is connected.<span className="max-sm:hidden"> This is our first look at your shop.</span></span>{aside}</>}
      jobs={FIRST_JOBS} states={states} words={words}
      idle={halted ? <CannotTell reading={reading} onCheck={onCheck} checking={checking} /> : problem ? <ProblemCard problem={problem} /> : <WhileYouWait />}
      idleFirst={halted || problem?.state === "needs_permission"}
      held={(i) => heldBlock(reading, going, i)} say={(i) => sayBlock(reading, i)}
      status={status} spoken={sayPartsIn(reading)} landing={landing}
    />
  );
}
