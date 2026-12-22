"use client";

import * as React from "react";
import { useAuth, useClerk } from "@clerk/nextjs";
import { List } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Logo } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { useMounted } from "@/components/ui/use-mounted";
import { labelIssues, labelStatus, ruleIds, type Assignment, type OpenedReview } from "@/modules/g2-review/contract";
import { isReviewPath } from "@/modules/g2-review/path";
import { reviewKey } from "@/modules/g2-review/store";
import { Evidence } from "./evidence";
import { Finished, FinishDialog, when } from "./finish";
import { LabelForm } from "./label-form";
import { FilePicker, OpenFile, WHERE_KEPT } from "./open-file";
import { ProductList, ReviewStrip } from "./product-list";
import { Reference } from "./reference";
import { useReview, type Review } from "./use-review";

function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return <main className="mx-auto w-full max-w-xl px-5 py-20 sm:px-8"><h1 className="text-xl font-semibold tracking-[-0.01em]">{title}</h1><div className="mt-3 space-y-4 text-[0.9375rem] leading-relaxed text-muted-foreground">{children}</div></main>;
}

/**
 * True when this document was loaded at /g2, so its Content-Security-Policy and switched-off error reporting apply
 * (path.ts, instrumentation-client.ts). Reached by an in-app navigation, for example after signing in, the page reloads.
 */
function loadedHere(): boolean {
  const [navigation] = performance.getEntriesByType("navigation");
  return !navigation || isReviewPath(new URL(navigation.name).pathname);
}

export function Workspace({ assignment }: { assignment: Assignment }) {
  const mounted = useMounted();
  const here = mounted && loadedHere();
  const { isLoaded, userId } = useAuth();
  React.useEffect(() => {
    if (mounted && !here) window.location.reload();
  }, [mounted, here]);

  if (!here || !isLoaded) return <Notice title="Opening your review" />;
  // Another tab signed out, or into another account: nothing of this review stays on screen.
  if (userId !== assignment.userId) {
    return <Notice title="You are signed out of this review"><p>Your answers are still stored in this browser. Sign in with your own account to go on.</p><Button onClick={() => window.location.reload()}>Sign in</Button></Notice>;
  }
  return <Session key={reviewKey(assignment)} assignment={assignment} />;
}

function Session({ assignment }: { assignment: Assignment }) {
  const review = useReview(assignment);
  if (review.phase === "checking") return <Notice title="Opening your review" />;
  if (review.phase === "elsewhere") return <Notice title="Your review is open in another tab"><p>Close it there and it opens here by itself. Only one tab at a time can change your answers.</p></Notice>;
  if (review.phase === "failed") return <Notice title="This browser can’t open your review"><p>{review.problem}</p><p>Your answers have not been changed. Reload the page. If it fails again, open the last copy you saved in another browser.</p><Button onClick={() => window.location.reload()}>Reload</Button></Notice>;
  if (review.phase === "empty" || !review.file || !review.record) return <><Header assignment={assignment} /><OpenFile assignment={assignment} read={review.read} onOpened={review.start} problem={review.problem} /></>;
  if (review.record.finishedVersion) return <><Header assignment={assignment} /><Finished review={review} assignment={assignment} /></>;
  return <Reviewing review={review} assignment={assignment} />;
}

function Header({ assignment, children }: { assignment: Assignment; children?: React.ReactNode }) {
  const { signOut } = useClerk();
  return (
    <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border bg-surface px-4 py-2.5 sm:px-5">
      <Logo size={26} />
      <p className="text-sm font-semibold">Product review</p>
      <div className="order-last flex w-full flex-wrap items-center gap-x-4 gap-y-2 md:order-none md:ml-auto md:w-auto">{children}</div>
      <p className="ml-auto text-sm text-muted-foreground md:ml-0">{assignment.reviewer}<Button variant="link" size="sm" className="ml-3 h-auto text-sm" onClick={() => void signOut({ redirectUrl: "/login" })}>Sign out</Button></p>
    </header>
  );
}

function Reviewing({ review, assignment }: { review: Review; assignment: Assignment }) {
  const { file, record, statuses, totals } = review as Review & { file: NonNullable<Review["file"]>; record: NonNullable<Review["record"]> };
  const [panel, setPanel] = React.useState<"list" | "reference" | "finish" | null>(null);
  const [replacement, setReplacement] = React.useState<OpenedReview | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [finishing, setFinishing] = React.useState(false);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const evidence = React.useRef<HTMLDivElement>(null);

  const at = Math.max(0, file.items.findIndex((item) => item.review_id === record.current));
  const item = file.items[at];
  const label = review.labelOf(item.review_id);
  const issues = labelIssues(label, review.rules);
  const close = () => setPanel(null);

  const go = (id: string) => {
    setAttempt(0);
    setPanel(null);
    review.setCurrent(id);
    evidence.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };
  const step = (by: number) => go(file.items[(at + by + file.items.length) % file.items.length].review_id);
  /** The next product still to do, after this one and around; in plain order when none is left. */
  const next = () => {
    if (issues.length > 0) return setAttempt((n) => n + 1);
    const later = [...file.items.slice(at + 1), ...file.items.slice(0, at)].find((i) => statuses.get(i.review_id) !== "reviewed");
    if (later) go(later.review_id);
    else setPanel("finish");
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || panel || replacement || event.nativeEvent.isComposing) return;
    event.preventDefault();
    next();
  };

  const upToDate = record.lastCopy !== null && record.lastCopy.changes === record.changes && !review.unsaved;
  const list = <ProductList file={file} statuses={statuses} flags={record.flags} totals={totals} current={item.review_id} onSelect={go} />;
  return (
    <div onKeyDown={onKeyDown} className="flex min-h-dvh flex-col xl:h-dvh">
      <a href="#answer" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-md">Skip to your answer</a>
      <Header assignment={assignment}>
        <p role="status" className="text-sm text-muted-foreground">{review.problem ? "" : review.saving ? "Saving" : "Saved in this browser"}</p>
        <Button variant="ghost" size="sm" onClick={() => setPanel("reference")}>Instructions</Button>
        <Button variant="secondary" size="sm" onClick={() => void review.saveCopy()}>Save a copy</Button>
        <Button variant={totals.reviewed === totals.total ? "primary" : "secondary"} size="sm" onClick={() => setPanel("finish")}>Finish review</Button>
      </Header>
      {review.problem && (
        <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-danger-300 bg-danger-50 px-5 py-2.5 text-sm text-danger-700">
          <p><span className="font-semibold">{review.unsaved ? "Your last answer is not saved." : "Something was not saved."}</span> {review.problem} Keep this page open.</p>
          {review.unsaved && <Button variant="secondary" size="sm" onClick={() => void review.retry()}>Save again</Button>}
        </div>
      )}
      <div className="border-b border-border bg-surface px-4 pt-3 sm:px-5">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm">
          <p><span className="font-semibold tabular-nums">{totals.reviewed} of {totals.total} reviewed</span><span className="text-muted-foreground">{totals.started > 0 && `, ${totals.started} not complete`}{totals.flagged > 0 && `, ${totals.flagged} flagged`}</span></p>
          <p className={upToDate ? "text-muted-foreground" : "text-warning-700"}>{WHERE_KEPT} {record.lastCopy ? (upToDate ? `Your copy from ${when(record.lastCopy.at)} is up to date.` : `Changed since your copy from ${when(record.lastCopy.at)}.`) : "No copy saved yet."}</p>
        </div>
        <ReviewStrip file={file} statuses={statuses} flags={record.flags} current={item.review_id} onSelect={go} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[17rem_minmax(0,1fr)_27rem]">
        <nav aria-label="Products" className="hidden min-h-0 flex-col border-r border-border bg-surface xl:flex">
          {list}
          <div className="border-t border-border-subtle p-3"><FilePicker id="replace-file" compact label="Open a saved copy" read={review.read} onOpened={setReplacement} /></div>
        </nav>
        <main ref={evidence} className="min-w-0 bg-background xl:min-h-0 xl:overflow-y-auto">
          <div className="px-5 pt-4 sm:px-8 xl:hidden"><Button variant="secondary" size="sm" onClick={() => setPanel("list")}><List className="size-4" aria-hidden />All products</Button></div>
          <Evidence product={item.product} reviewId={item.review_id} number={at + 1} total={file.items.length} flagged={record.flags.includes(item.review_id)} onFlag={() => review.toggleFlag(item.review_id)} headingRef={heading} />
        </main>
        <section id="answer" tabIndex={-1} aria-label="Your answer" className="flex min-h-0 flex-col border-t border-border bg-surface outline-none lg:border-l lg:border-t-0">
          <LabelForm key={item.review_id} file={file} label={label} issues={issues} attempt={attempt} onChange={(l, typing) => review.setLabel(item.review_id, l, typing)} onNext={next} onSkip={() => step(1)} onPrevious={() => step(-1)} />
        </section>
      </div>

      <Drawer open={panel === "list"} onOpenChange={close} side="left" title="Products" width="max-w-sm">
        <div className="-mx-6 -my-5 flex flex-col">{list}<div className="p-4"><FilePicker id="replace-file-small" compact label="Open a saved copy" read={review.read} onOpened={setReplacement} /></div></div>
      </Drawer>
      <Reference file={file} open={panel === "reference"} onOpenChange={close} />
      <FinishDialog open={panel === "finish"} onOpenChange={(open) => !open && close()} assignment={assignment} file={file} statuses={statuses} flags={record.flags} onSelect={go} busy={finishing} problem={review.problem}
        onFinish={() => {
          setFinishing(true);
          void review.finish().finally(() => setFinishing(false));
        }} />
      <ConfirmDialog open={replacement !== null} onOpenChange={() => setReplacement(null)} title="Replace your answers with this copy?" confirmLabel="Replace" destructive onConfirm={() => {
        const opened = replacement;
        setReplacement(null);
        if (opened) void review.start(opened);
      }}>
        <p className="text-sm leading-relaxed text-muted-foreground">
          The copy has {replacement ? [...replacement.labels.values()].filter((l) => labelStatus(l, ruleIds(file)) === "reviewed").length : 0} products reviewed. This browser has {totals.reviewed}, and they will be replaced. Save a copy first if you may need them.
        </p>
      </ConfirmDialog>
    </div>
  );
}
