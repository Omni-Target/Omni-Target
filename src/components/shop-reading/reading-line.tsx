"use client";

import * as React from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { linkClass } from "@/components/ui/page-parts";
import { useStoreImport } from "@/hooks/useStoreImport";
import { BLOCKS, type BlockState } from "@/modules/ingestion/reading";
import { cn } from "@/lib/utils";
import { recall, remember } from "./memory";
import { lineAbout } from "./words";

/** The five blocks, very small. */
const BLOCK: Partial<Record<BlockState, string>> = { done: "h-5.5 bg-lagoon-800", waiting: "h-[13px] bg-lagoon-200", reading: "h-[13px] bg-lagoon-200", unknown: "h-[13px] bg-rest" };

/**
 * How the reading of the shop is going, on every page but Home, which shows it itself. It is the one in-app notice of an import that
 * ended: told once for each reading, also to a merchant who comes back later, and never while they are looking at it.
 */
export function ReadingLine({ userId, onHome }: { userId: string; onHome: boolean }) {
  const { status, going } = useStoreImport();
  const [told, setTold] = React.useState<string | null>(null);
  const [watched, setWatched] = React.useState<string | null>(null);
  const [now, setNow] = React.useState<number | null>(null);

  React.useEffect(() => {
    // Seen under way here, so its end is told here as well. A repair that nobody was told of ends unannounced.
    const at = Date.now(), importId = status?.reading?.importId;
    if (importId && going && lineAbout(status, going, at, null, null)) remember(userId, "watched", importId);
    setTold(recall(userId, "told")); setWatched(recall(userId, "watched")); setNow(at);
  }, [userId, going, status]);

  const line = now === null ? null : lineAbout(status, going, now, told, watched);
  const tell = React.useCallback((key: string) => { remember(userId, "told", key); setTold(key); }, [userId]);
  const key = line?.key ?? null;
  React.useEffect(() => { if (onHome && key) tell(key); }, [onHome, key, tell]);

  if (!line || onHome || !status?.reading) return null;
  const { blocks } = status.reading;
  return (
    <div role="status" className="px-4 pt-4 md:px-8 md:pt-5 xl:px-12">
      <div className="mx-auto flex max-w-[142rem] flex-wrap items-center gap-x-4 gap-y-1 rounded-[18px] bg-lagoon-50 py-2 pl-4.5 pr-2 sm:flex-nowrap sm:py-1.5">
        <span aria-hidden="true" className="flex h-6.5 shrink-0 items-end gap-[3px] border-b-2 border-ink">
          {BLOCKS.map((block) => <span key={block} className={cn("w-2 rounded-t-[2px]", BLOCK[blocks[block]] ?? "h-[13px] bg-caution-mark")} />)}
        </span>
        <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 py-1.5"><span className="type-tl">{line.title}</span><span className="type-bm text-slate">{line.text}</span></p>
        <Link href="/dashboard" className={cn(linkClass, "type-tm")}>{line.action}</Link>
        {key && <button type="button" aria-label="Close this message" onClick={() => tell(key)} className="flex size-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-lagoon-100"><Icon name="x" size={18} /></button>}
      </div>
    </div>
  );
}
