"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { audienceOf, type Brief, conditionsOf, dayOf, domainOf, fullHref, heldBack, photoOf, versionFromAnswer, versionsLeft } from "@/components/briefs/brief-model";
import { audienceLine, ConditionList, CopyButton, Part, PhotoQuestions } from "@/components/briefs/parts";
import { useBrief } from "@/components/briefs/use-brief";
import { fetchMetaCheck, metaCheckKey, type MetaCheckResult } from "@/components/campaigns/use-meta-check";
import { useAccount } from "@/components/navigation/use-account";
import { summaryOf } from "@/components/products/product-view";
import { ShopStopped } from "@/components/shop-reading/shop-stopped";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Bone, linkClass, Stopped, TextLink } from "@/components/ui/page-parts";
import { Sheet } from "@/components/ui/sheet";
import { SpendButton } from "@/components/ui/spend-button";
import { useCredits } from "@/hooks/useCredits";
import { freshenProduct } from "@/hooks/useFreshProduct";
import { useProduct } from "@/hooks/useProducts";
import { useShop } from "@/hooks/useShop";
import { CAMPAIGN_DRAFT_KEY } from "@/lib/campaign-draft";
import type { Ending } from "@/lib/campaigns/generation-client";
import { needsReading } from "@/lib/meta-eligibility";
import { textAt } from "@/lib/photo-review";
import { cn } from "@/lib/utils";
import { type Answers, answersFromDraft, askedFor, GOALS, goalFor, inShort, keepAnswers, keptAnswers, NO_ANSWERS, type Part as Question, pictureOf, sentenceOf, type Voice, voiceFor, VOICES } from "./answers";
import { Clock, Frame, Next, PhoneRow, Sentence, type Status, StudioBar } from "./frame";
import { MetaStage } from "./meta-stage";
import { type Orders, ProofColumn, ProofRows, ProofStrip, useProof } from "./proof";
import { copyAd, FinishedAside, type LineDrafts, ReviewAside, ReviewStage, Versions } from "./review";
import { type Asked, clearRun, letGo, lookAgain, resume, type Run, stopWriting, useRun, write } from "./live-run";
import { forgetLiveEdits, takeLiveEdits } from "./live-edits";
import { Choose, FactsEditor, GoalTiles, PicturePicker, ShopFacts, StageFoot, StageHead, useOwnFile, VoiceRows } from "./stages";
import { anyWords, GateStage, LiveAd, WritingSteps } from "./writing";

/**
 * Brief Studio (Claude Design, file 01). Three answers and a product become one request; the writing is followed word by word; and what is
 * saved is looked at, answered and finished in the same place. The ad stays in the middle all the way. `brief`: one that is saved already.
 */
export function Studio({ brief }: { brief?: Brief }) {
  const { userId } = useAccount(), run = useRun(), ready = userId !== null;
  React.useEffect(() => { if (userId) resume(userId); }, [userId]);
  // A brief from this tab that is not accounted for comes first, whatever page the merchant opened.
  const elsewhere = run.at === "writing" || run.at === "looking" ? (run.at === "writing" ? run.asked.campaignId ?? null : run.campaignId) !== (brief?.id ?? null) : false;
  if (!ready) return <Loading />;
  if (brief) return <Review key={brief.id} first={brief} run={elsewhere ? NOT_RUNNING : run} busyElsewhere={elsewhere} userId={userId} />;
  return <NewBrief run={run} userId={userId} />;
}
const NOT_RUNNING: Run = { at: "none" };

export function Loading() {
  return (
    <Frame bar={<div className="hidden h-21 items-center gap-4 border-b border-hair px-6 md:flex"><Bone className="size-13 rounded-lg" /><Bone className="h-6 w-40" /></div>} sentence={<Bone className="h-28 w-full" />} next={<Bone className="h-14 w-full rounded-full" />}
      stage={<div role="status" className="flex flex-1 flex-col gap-3"><h1 className="type-hl">Getting your products</h1><p className="type-bl text-slate">This takes a moment.</p><div className="mt-auto flex h-80 items-end gap-4 pt-8">{[90, 70, 48, 30, 18].map((height) => <Bone key={height} className="flex-1 rounded-t-[4px] rounded-b-none bg-rest/60" style={{ height: `${height}%` }} />)}</div></div>}
      aside={<div className="flex flex-col gap-4"><Bone className="h-6 w-40" /><Bone className="h-20 w-full" /><Bone className="h-6 w-40" /><Bone className="h-20 w-full" /></div>} />
  );
}

const agoWords = (iso: string | null | undefined): string | null => {
  const minutes = iso ? Math.round((Date.now() - new Date(iso).getTime()) / 60_000) : NaN;
  return Number.isNaN(minutes) ? null : minutes < 1 ? "just now" : minutes < 60 ? `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago` : minutes < 1_440 ? `${Math.round(minutes / 60)} ${Math.round(minutes / 60) === 1 ? "hour" : "hours"} ago` : dayOf(iso ?? null);
};
type Stage = "choose" | "goal" | "voice" | "picture" | "facts" | "ad";
const STAGE_OF: Record<Question, Stage> = { product: "choose", goal: "goal", voice: "voice", media: "picture" };
const PART_OF: Partial<Record<Stage, Question>> = { choose: "product", goal: "goal", voice: "voice", picture: "media" };
const onPhone = () => window.matchMedia("(max-width: 47.99rem)").matches;

// ── A new brief ──────────────────────────────────────────────────────────────────────────────────────────────────────

function firstAnswers(userId: string): { answers: Answers; handed: boolean } {
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(CAMPAIGN_DRAFT_KEY); } catch { /* nothing was handed over then */ }
  const handed = answersFromDraft(raw);
  return { answers: handed ?? keptAnswers(userId) ?? NO_ANSWERS, handed: handed !== null };
}

/** Long enough to read that no rule was found, before the writer starts. */
const CLEAR_MS = 2_200;
/** Refused by the check the server makes before it writes: what it found is shown, in place of an error. */
const metaRefused = (ending: Ending) => ending.kind === "refused" && /^policy_(withheld|constraint_unsupported|target_market_excluded|no_permitted_country|age_range_incompatible)$/.test(ending.code ?? "");

function NewBrief({ run, userId }: { run: Run; userId: string }) {
  const shop = useShop(), router = useRouter(), client = useQueryClient(), credits = useCredits(), { snapshot } = shop;
  const [answers, setAnswers] = React.useState(() => firstAnswers(userId).answers);
  const [stage, setStage] = React.useState<Stage>("choose"), [sheet, setSheet] = React.useState<Stage | "proof" | "sentence" | null>(null);
  const [gate, setGate] = React.useState<"checking" | "clear" | "reading" | null>(null), [asking, setAsking] = React.useState<"leave" | "stop" | "over" | null>(null), [noMemory, setNoMemory] = React.useState(false);
  const change = (part: Partial<Answers>) => setAnswers((now) => ({ ...now, ...part }));
  const file = useOwnFile((media) => change({ media })), pressed = React.useRef(false);
  React.useEffect(() => { try { sessionStorage.removeItem(CAMPAIGN_DRAFT_KEY); } catch { /* it was not there */ } }, []);
  React.useEffect(() => { keepAnswers(userId, answers); }, [userId, answers]);

  const usable = shop.state === "home" || shop.state === "arriving" || shop.state === "partial", orders: Orders = shop.state === "arriving" ? "coming" : shop.state === "partial" ? "unknown" : "known";
  const { product, looking } = useProduct(answers.productId, usable && snapshot ? snapshot.products : undefined, shop.data?.snapshotAt);
  const proof = useProof(product, orders, gate === "checking"), shopName = snapshot?.store.name || "Your shop", currency = snapshot?.store.currency ?? "USD";
  const live = run.at === "writing" || run.at === "looking", ended = run.at === "ended" ? run : null, saved = ended?.ending.kind === "saved" ? ended.ending.answer.campaignId : null;

  // The saved brief has a page of its own, which shows the same ad in the same place.
  React.useEffect(() => { if (saved) { keepAnswers(userId, NO_ANSWERS); router.replace(`/campaigns/${saved}/studio`); } }, [saved, router, userId]);
  usePageTour("studio", usable && !live && !saved && run.at === "none");

  const send = (more: Partial<Asked> = {}) => {
    if (!product) return;
    setGate(null); setSheet(null); setStage("ad"); forgetLiveEdits();
    setNoMemory(!write({ ...askedFor(answers, product, shopName), ...more }, userId));
  };
  const start = async () => {
    if (!product || pressed.current || live) return;
    pressed.current = true;
    if (ended) clearRun();
    const id = String(product.id);
    try {
      setGate("checking"); setSheet(null); setStage("ad");
      // The product as Shopify has it now, and then the rules: an earlier answer is never taken for today's.
      await freshenProduct(client, id);
      const found: MetaCheckResult | undefined = await client.fetchQuery({ queryKey: metaCheckKey(id), queryFn: () => fetchMetaCheck(Number(id)), staleTime: 0, gcTime: Infinity, retry: false }).catch(() => undefined);
      // Writing goes on by itself only when no rule was found. Everything else, also a check that could not be made, is read first.
      setGate((now) => (now !== "checking" ? now : found && !needsReading(found) ? "clear" : "reading"));
    } finally { pressed.current = false; }
  };
  const begin = React.useEffectEvent(() => send());
  React.useEffect(() => { if (gate !== "clear") return; const timer = setTimeout(() => begin(), CLEAR_MS); return () => clearTimeout(timer); }, [gate]);
  const refusedByMeta = ended !== null && metaRefused(ended.ending);
  React.useEffect(() => { if (refusedByMeta && answers.productId) { void client.invalidateQueries({ queryKey: metaCheckKey(answers.productId) }); } }, [refusedByMeta, answers.productId, client]);
  const at = gate ?? (refusedByMeta && stage === "ad" ? "reading" : null);
  const open = (part: Question) => { const to = STAGE_OF[part]; setGate(null); setStage(to); setSheet(onPhone() && to !== "choose" ? to : null); };
  const again = () => { setAnswers(NO_ANSWERS); file.reset(); setGate(null); setAsking(null); setStage("choose"); clearRun(); };

  if (!live && !saved) {
    if (shop.state === "wait") return <Loading />;
    if (!usable || !snapshot) return <div className="@container/page flex-1 px-4 py-6 md:px-8 md:py-8">{shop.state === "no-products" ? <Stopped icon="package" title="Your shelf is empty" text="There are no products in your Shopify shop yet. Add one there and you’ll see it here."><Button size="lg" asChild><a href={`https://${snapshot?.store.domain ?? "admin.shopify.com"}/admin/products/new`} target="_blank" rel="noreferrer"><Icon name="arrow-up-right" size={18} />Add a product in Shopify<span className="sr-only"> in a new tab</span></a></Button></Stopped> : <ShopStopped state={shop.state} shop={shop} what="products" />}</div>;
  }

  const picture = pictureOf(answers, product), name = product?.name ?? "your product", said = sentenceOf(answers, product, live || at || saved ? null : PART_OF[stage] ?? null), domain = snapshot?.store.domain?.replace(/^www\./, "") ?? null;
  const close = () => { if (run.at === "writing") setAsking("leave"); else router.push("/dashboard"); };
  const bar = (status: Status | null, choose = true) => <StudioBar picture={product?.image_url ?? null} name={product?.name ?? null} product={product} currency={currency} status={status} onProduct={choose ? () => { setGate(null); setStage("choose"); } : undefined} onClose={close} />;
  const proofSheet = <Sheet open={sheet === "proof"} onClose={() => setSheet(null)} title="What your shop knows"><ProofColumn answers={proof} /></Sheet>;
  const row = <PhoneRow title={product?.name ?? "Your new brief"} text={product ? inShort(answers, product) : "We’re finding out how your last one ended"} />;
  const facts = product && <Part title="What the writer can use"><ShopFacts product={product} answers={answers} currency={currency} used={run.at === "writing"} /></Part>;

  const clear = <GateStage state="open" name={name} picture={product?.image_url ?? picture} title="We found no Meta rule against this product">This isn’t Meta’s approval: Meta reviews every ad itself.</GateStage>;

  if (live || saved) {
    const writing = run.at === "writing" || run.at === "looking" ? run.writing : null, asked = run.at === "none" ? null : run.asked;
    const card = { writing: writing ?? { phase: null, lines: {}, restarted: false, checked: null }, brand: asked?.brandName ?? shopName, product: name, picture: asked ? asked.imageUrl : picture, domain };
    if (saved) return <Frame bar={bar({ icon: "circle-check", text: "Draft saved", look: "good" }, false)} row={row} sentence={<Sentence said={said} only={[]} small />} next={<Next icon="circle-check" colour="text-pass" title="Written and saved" text="We’re opening your draft." />} stage={<LiveAd {...card} label={false} faded />} aside={facts} thumb={<ThumbLine icon="circle-check" title="Written and saved" text="We’re opening your draft." />} />;
    if (run.at === "looking") return <Looking run={run} bar={bar({ icon: "refresh", text: "Checking", look: "busy" }, false)} row={row} sentence={product ? <Sentence said={said} only={[]} small /> : null} stage={<LiveAd {...card} label={false} faded />} />;
    if (run.at !== "writing") return null;
    const before = !anyWords(run.writing) && (run.writing.phase === null || run.writing.phase === "checking"), stopping = run.stop === "asked", { checked, phase } = run.writing, passed = client.getQueryData<MetaCheckResult>(metaCheckKey(answers.productId ?? ""))?.outcome === "allowed";
    const [title, text] = stopping ? ["Stopping", "We’ve asked the writer to stop. This takes a moment."] : before && passed ? ["Meta’s rules are checked", "The writer is starting now."] : phase === "saving" || checked ? ["Saving your ad", "Every line has been checked. This only takes a moment."]
      : phase === "reviewing" ? ["Checking your ad", "We check every line against what your shop says. If one doesn’t match, we rewrite it or leave it out."] : ["Writing your ad", "Click a finished line to put it in your own words. You can also leave this page: the ad will be in Saved briefs."];
    return (
      <>
        <Frame bar={bar(stopping ? { icon: "square", text: "Stopping" } : { icon: "pen-line", text: "Writing now", look: "busy" }, false)} row={row} sentence={<Sentence said={said} only={[]} small />}
          next={<Next icon={stopping ? "square" : phase === "reviewing" ? "eye" : "pen-line"} colour={stopping ? undefined : "text-orange-text"} title={title} text={text} time={run.startedAt}>{!stopping && <Button variant="secondary" className="w-full" onClick={() => setAsking("stop")}><Icon name="square" size={18} />Stop writing</Button>}</Next>} under={<WritingSteps writing={run.writing} />}
          view="writing" stage={before && passed && !stopping ? clear : <LiveAd {...card} faded={stopping} editable={!stopping} />}
          strip={<ProofStrip answers={proof} onOpen={() => setSheet("proof")} />} aside={facts}
          thumb={<ThumbLine icon={phase === "reviewing" ? "eye" : "pen-line"} title={title} text={stopping ? "This takes a moment." : "You can leave this page."} from={run.startedAt} action={stopping ? undefined : <Button size="icon" variant="secondary" aria-label="Stop writing" onClick={() => setAsking("stop")}><Icon name="square" size={18} /></Button>} />} />
        {proofSheet}<StopDialog open={asking === "stop"} onClose={() => setAsking(null)} /><LeaveDialog open={asking === "leave"} onClose={() => setAsking(null)} onLeave={() => router.push("/dashboard")} />
      </>
    );
  }

  const none = !credits.isUnlimited && credits.credits === 0, waiting = file.busy, over = answers === NO_ANSWERS ? null : <button type="button" className={cn(linkClass, "text-slate")} onClick={() => setAsking("over")}><Icon name="undo" size={18} />Start over</button>;
  const spend = (label = "Write this ad", className = "w-full") => (none && ended?.ending.kind !== "cancelled"
    ? <Button size="lg" className={className} asChild><Link href="/pricing"><Icon name="coins" size={20} />Buy credits</Link></Button>
    : <SpendButton size="lg" className={className} disabled={!product || waiting || gate === "checking" || gate === "clear"} onClick={() => void start()}>{label}</SpendButton>);
  const problem = noMemory ? { icon: "caution" as const, title: "Your browser is blocking this page’s memory", text: "We need it to find your ad again if the connection drops. Allow site data for this page and try again. No credit was used." } : ended ? endWords(ended.ending) : null;
  const notice = none && !problem ? { icon: "coins" as const, title: "You have no credits left", text: "We’ll keep your answers here while you buy more." } : problem;
  const next = at === "checking" ? <Next icon="gate" title="Checking Meta’s rules" text="This check doesn’t use a credit." /> : at === "clear" ? <Next icon="circle-check" colour="text-pass" title="Meta’s rules are checked" text="The writer is starting now." /> : at === "reading" ? <Next icon="gate" title="Read this first" text="Nothing was written and no credit was used." />
    : notice ? <Next icon={notice.icon} title={notice.title} text={notice.text}>{spend(ended?.ending.kind === "refused" ? "Try once more" : undefined)}{none && <TextLink href="/briefs">Open saved briefs</TextLink>}</Next>
      : <Next text={!product ? "Pick a product first. We’ll fill in the rest from your shop, and you can change anything you like." : waiting ? "Your file is still on its way. You can go on once it has arrived." : "We only use the credit once your brief is saved. After that, you get three more versions for free."}>{spend()}</Next>;
  const step = (to: Stage, label: string) => <StageFoot><Button size="lg" onClick={() => setStage(to)} disabled={waiting && to === "facts"}>{label}</Button>{waiting && to === "facts" && <p className="type-bm text-slate">You can go on once your file has arrived.</p>}</StageFoot>;
  const goal = answers.goal ?? "sales", voice = answers.voice ?? "ours", gateway = product?.product_decision?.role === "Gateway";
  const picker = <PicturePicker key={answers.productId ?? ""} answers={answers} product={product} file={file} onChange={(media) => change({ media })} />, editor = product && <FactsEditor product={product} answers={answers} currency={currency} onChange={(words) => change({ words })} />;
  const chooser = snapshot && <Choose snapshot={snapshot} orders={orders} product={product} looking={looking} onPick={(id) => { change({ productId: id, ...(id === answers.productId ? {} : { words: null }) }); if (ended) clearRun(); if (answers.media?.kind === "own" && !product) setStage("goal"); }} onOwnPicture={() => { setStage("picture"); if (onPhone()) setSheet("picture"); if (answers.media?.kind !== "own") change({ media: null }); }} />;
  const GOAL_LEAD = gateway ? "We’d go for sales, because this product is good at bringing in new customers." : "We’ve set this to sales. Choose another goal if it fits better.", PICTURE_LEAD = "It’s the first thing people notice, and we’ll use it exactly as it is.";
  const center = at === "checking" ? <GateStage state="unchecked" name={name} picture={product?.image_url ?? null} title="Do Meta’s rules allow this product?">We’re comparing the product, its category and its words with the Meta rules we know.</GateStage>
    : at === "clear" ? clear : at === "reading" && product && snapshot ? <MetaStage product={product} shop={snapshot.store.domain ?? ""} onWrite={() => send()} onAnother={() => { if (ended) clearRun(); setGate(null); setStage("choose"); change({ productId: null }); }} />
      : stage === "goal" ? <><StageHead title="What should the ad do?" className="pb-6">{GOAL_LEAD}</StageHead><GoalTiles value={goal} onChange={(one) => change({ goal: one })} />{step("voice", "Next: the voice")}</>
        : stage === "voice" ? <><StageHead title="How should it sound?" className="pb-5">Here’s one idea in five voices. These lines are only examples, not your ad.</StageHead><VoiceRows value={voice} onChange={(one) => change({ voice: one })} />{step("picture", "Next: the picture")}</>
          : stage === "picture" ? <><StageHead title="Which picture goes with it?" className="pb-6">{PICTURE_LEAD}</StageHead>{picker}{product ? step("facts", "Next: the facts") : <StageFoot><Button size="lg" onClick={() => setStage("choose")} disabled={waiting}>Next: the product</Button></StageFoot>}</>
            : stage === "facts" && editor ? <><StageHead title="What may the ad say?" className="pb-6">These are your own words from Shopify, and the writer sticks to them. We don’t check whether they’re true.</StageHead>{editor}<StageFoot><p className="flex items-center gap-3 type-bl"><Icon name="arrow-left" size={20} />You’re all set. Press “Write this ad” on the left when you’re ready.</p></StageFoot></>
              : stage === "ad" && ended ? <LiveAd writing={{ phase: null, lines: {}, restarted: false, checked: null }} brand={shopName} product={name} picture={picture} domain={domain} label={false} />
                : <>{chooser}{product && <StageFoot><Button size="lg" onClick={() => setStage("goal")}>Next: the goal</Button></StageFoot>}</>;
  const help = ended && !refusedByMeta && product && stage === "ad" ? <><Part title="What happened"><p className="type-bm">{ended.ending.kind === "cancelled" ? "The writer stopped before anything was saved." : ended.ending.kind === "refused" ? ended.ending.message : "Nothing was written."}</p><p className="type-bm text-slate">{ended.ending.kind === "cancelled" ? "The words you saw are gone, but your answers are still here. You can start again or change them first." : "Your answers are still here."}</p></Part>
    <Part title="What helps"><ul className="flex flex-col">{([["Change the voice", "voice"], ["Choose another picture", "picture"], ["Look at the facts again", "facts"]] as const).map(([label, to]) => <li key={to}><button type="button" onClick={() => setStage(to)} className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 text-left type-tm transition-colors hover:bg-mist"><span className="flex-1">{label}</span><Icon name="chevron-right" size={18} className="text-slate" /></button></li>)}</ul></Part></> : null;
  const aside = help ?? (product ? <ProofColumn answers={proof} /> : snapshot && (
    <Part title="What your shop knows"><p className="type-bm text-slate">Choose a product and we’ll show you who buys it first, what it earns and whether your shop is ready for it.</p>
      <dl className="flex flex-col">{([["Products", summaryOf(snapshot).total.toLocaleString("en")], ["Orders we can read", orders === "known" ? (snapshot.orders.order_count ?? 0).toLocaleString("en") : null], ["Last update from Shopify", agoWords(shop.data?.snapshotAt)]] as const).map(([label, value]) => value && <div key={label} className="flex min-h-12 items-center justify-between gap-3 border-t border-hair"><dt className="type-bm text-slate">{label}</dt><dd className="type-tm">{value}</dd></div>)}</dl></Part>
  ));
  const phoneSteps = product !== null && at === null && stage !== "choose" && !(stage === "ad" && ended);
  const done = (label: string) => <Button size="lg" className="w-full" disabled={waiting} onClick={() => setSheet(null)}>{label}</Button>;
  return (
    <>
      <Frame view={at ?? stage} bar={bar(at === "checking" ? { icon: "gate", text: "Checking", look: "busy" } : at === "clear" ? { icon: "circle-check", text: "No rule found", look: "good" } : at === "reading" ? { icon: "gate", text: "Meta’s rules", look: "ask" } : ended ? { icon: ended.ending.kind === "cancelled" ? "square" : "caution", text: ended.ending.kind === "cancelled" ? "Stopped" : "Not written" } : null)} sentence={<Sentence said={said} onPart={open} only={at === "checking" || at === "clear" ? [] : undefined} small={at !== null} />} next={next} under={over}
        stage={center} strip={<ProofStrip answers={proof} onOpen={() => setSheet("proof")} />} aside={<div className="flex flex-col">{aside}</div>}
        row={phoneSteps ? <div className="flex flex-col gap-4 px-4 pb-4 pt-6"><Sentence said={sentenceOf(answers, product, null)} onPart={open} /><ProofRows answers={proof} onOpen={() => setSheet("proof")} /><button type="button" className={linkClass} onClick={() => setSheet("facts")}><Icon name="text" size={18} />What the ad may say</button>{over}</div> : product && at === null ? null : product ? <PhoneRow title={product.name} text={inShort(answers, product)} /> : null}
        thumb={product && at === null ? (stage === "choose" ? <Button size="lg" className="w-full" onClick={() => setStage("goal")}>Go on with {product.name.length > 24 ? "this product" : product.name}</Button> : <div className="flex flex-col gap-2">{notice && <p className="flex items-center gap-2.5 type-tm"><Icon name={notice.icon} size={20} className="shrink-0" />{notice.title}</p>}{spend(ended?.ending.kind === "refused" ? "Try once more" : undefined)}<p className="text-center type-bs text-slate">{waiting ? "Your file is still on its way." : notice?.text ?? "We only use the credit once your brief is saved."}</p></div>) : undefined} hideStageOnPhone={phoneSteps} />
      {proofSheet}
      <Sheet open={sheet === "goal"} onClose={() => setSheet(null)} title="What should the ad do?" footer={done("Use this goal")}><p className="pb-4 type-bm text-slate">{GOAL_LEAD}</p><GoalTiles value={goal} onChange={(one) => change({ goal: one })} /></Sheet>
      <Sheet open={sheet === "voice"} onClose={() => setSheet(null)} title="How should it sound?" footer={done("Use this voice")}><p className="pb-3 type-bm text-slate">These lines are only examples, not your ad.</p><VoiceRows value={voice} onChange={(one) => change({ voice: one })} /></Sheet>
      <Sheet open={sheet === "picture"} onClose={() => { setSheet(null); if (!product) setStage("choose"); }} title="Which picture goes with it?" footer={<Button size="lg" className="w-full" disabled={waiting} onClick={() => { setSheet(null); if (!product) setStage("choose"); }}>{product ? "Use this" : "Next: the product"}</Button>}><p className="pb-4 type-bm text-slate">{PICTURE_LEAD}</p>{picker}</Sheet>
      <Sheet open={sheet === "facts" && product !== null} onClose={() => setSheet(null)} title="What may the ad say?" footer={done("Done")}><p className="pb-4 type-bm text-slate">These are your own words from Shopify, and the writer sticks to them. We don’t check whether they’re true.</p>{editor}</Sheet>
      <OverDialog open={asking === "over"} saved={false} onClose={() => setAsking(null)} onOver={again} />
      {ended?.ending.kind === "loss" && <LossDialog text={ended.ending.message} drawing={proof.find((one) => one.key === "earns")?.drawing} onWrite={() => { clearRun(); send({ expectedLossAccepted: true }); }} onAnother={() => { clearRun(); change({ productId: null }); setStage("choose"); }} onClose={() => { clearRun(); setStage("facts"); }} />}
    </>
  );
}

const endWords = (ending: Exclude<Ending, { kind: "unknown" }>): { icon: "circle-check" | "caution" | "coins"; title: string; text: string } | null => {
  switch (ending.kind) {
    case "cancelled": return { icon: "circle-check", title: "Stopped", text: "We didn’t save anything or use a credit, and your answers are still here." };
    case "no_credits": return { icon: "coins", title: "You have no credits left", text: "We’ll keep your answers here while you buy more." };
    case "refused": return { icon: "caution", title: "The ad wasn’t written", text: "We didn’t save anything or use a credit, and your answers are still here." };
    default: return null;
  }
};

function ThumbLine({ icon, title, text, from, action }: { icon: React.ComponentProps<typeof Icon>["name"]; title: string; text: string; from?: number; action?: React.ReactNode }) {
  return <div className="flex min-h-12 items-center gap-3"><Icon name={icon} size={24} className="shrink-0 text-orange-text" /><div className="min-w-0 flex-1"><p className="truncate type-tl">{title}</p><p className="truncate type-bs text-slate">{text}</p></div>{from !== undefined && <Clock from={from} />}{action}</div>;
}

/** Nobody knows yet whether it was saved. Only the server's receipt says, and nothing is written twice meanwhile. */
function Looking({ run, bar, row, sentence, stage }: { run: Extract<Run, { at: "looking" }>; bar: React.ReactNode; row: React.ReactNode; sentence: React.ReactNode; stage: React.ReactNode }) {
  const gone = run.found !== "nothing_yet", title = gone ? (run.found === "unreachable" ? "We can’t reach your last brief" : "We couldn’t find your last brief") : run.stop ? "We couldn’t confirm the stop" : "Checking your last brief";
  const text = gone ? (run.found === "unreachable" ? "Check your connection and look again. If the ad was saved, it’s in Saved briefs." : "It’s taking longer than it should. If it was saved after all, you’ll find it in Saved briefs, and it used 1 credit.") : run.stop ? "The ad may still get saved, and that would use 1 credit. We’ll keep checking, so you can leave this page."
    : "Your last brief may still be finishing. We’re checking on it before you start another, and this doesn’t use a credit.";
  const actions = gone ? <div className="flex flex-col gap-2"><Button onClick={() => void lookAgain()}><Icon name="refresh" size={18} />Look again</Button><Button variant="secondary" asChild><Link href="/briefs">Open saved briefs</Link></Button><Button variant="ghost" onClick={letGo}>Start a new brief</Button></div> : <Button variant="secondary" className="w-full" asChild><Link href="/briefs">Open saved briefs</Link></Button>;
  return (
    <Frame bar={bar} row={row} sentence={sentence} next={<Next icon={gone ? "caution" : "refresh"} title={title} text={text}>{actions}</Next>} stage={stage}
      aside={<Part title="What happens next"><p className="type-bm text-slate">{gone ? "You can look again whenever you like. Asking for the same ad again never charges you twice." : "We’ll check every 5 seconds for a little over 3 minutes. If you close this page, we’ll pick it up again when you come back."}</p>
        {[["If it was saved", run.campaignId ? "We’ll open the new version here. It’s free." : "We’ll open the ad here, and it will have used 1 credit."], ["If it wasn’t", "You’ll get your answers back, and we won’t have used a credit."]].map(([one, two]) => <div key={one} className="flex flex-col gap-1 rounded-2xl bg-mist px-4 py-3.5"><p className="type-tm">{one}</p><p className="type-bs text-slate">{two}</p></div>)}</Part>}
      thumb={<div className="flex flex-col gap-3"><ThumbLine icon={gone ? "caution" : "refresh"} title={title} text={gone ? "It may be in Saved briefs." : "You can leave this page."} />{gone && actions}</div>} />
  );
}

// ── Dialogs ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function StopDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <Dialog open={open} onOpenChange={onClose} title="Stop writing?" description="We’ll ask the writer to stop and tell you what happened. If the ad is already saved by then, it stays in Saved briefs and uses 1 credit." footer={<><Button variant="ghost" onClick={onClose}>Keep writing</Button><Button onClick={() => { onClose(); void stopWriting(); }}>Stop</Button></>} />;
}
function LeaveDialog({ open, onClose, onLeave }: { open: boolean; onClose: () => void; onLeave: () => void }) {
  return <Dialog open={open} onOpenChange={onClose} title="Leave while it writes?" description="We’ll keep writing without you. When the ad is ready, you’ll find it in Saved briefs, and we’ll use 1 credit." footer={<><Button variant="ghost" onClick={onClose}>Stay here</Button><Button onClick={onLeave}>Leave</Button></>} />;
}
function OverDialog({ open, saved, onClose, onOver }: { open: boolean; saved: boolean; onClose: () => void; onOver: () => void }) {
  return <Dialog open={open} onOpenChange={onClose} title="Start over?" description={saved ? "This opens an empty studio. The ad you have now stays in Saved briefs." : "This clears your answers. The briefs you’ve saved stay in Saved briefs."} footer={<><Button variant="ghost" onClick={onClose}>{saved ? "Stay with this ad" : "Keep my answers"}</Button><Button onClick={onOver}>Start over</Button></>} />;
}
/** Advertising this product is likely to lose money. The merchant decides (D22), and nothing was written or charged yet. */
function LossDialog({ text, drawing, onWrite, onAnother, onClose }: { text: string; drawing?: React.ReactNode; onWrite: () => void; onAnother: () => void; onClose: () => void }) {
  return <Dialog open onOpenChange={onClose} title="You’d likely lose money advertising this" description={text} footer={<div className="flex w-full flex-col gap-2"><SpendButton size="lg" onClick={onWrite}>Write the brief anyway</SpendButton><Button size="lg" variant="secondary" onClick={onAnother}>Choose another product</Button></div>} size="lg">{drawing}</Dialog>;
}
function VersionDialog({ open, tone, left, onClose, onWrite }: { open: boolean; tone: string | null; left: number; onClose: () => void; onWrite: (voice: Voice) => void }) {
  const [voice, setVoice] = React.useState<Voice>(() => voiceFor(tone) ?? "ours");
  return <Dialog open={open} onOpenChange={onClose} size="2xl" title="Write another version" description={`It’s free, and the versions you have stay as they are. You have ${left} left for this brief.`} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><SpendButton cost="Free" onClick={() => onWrite(voice)}>Write this version</SpendButton></>}><div className="rounded-2xl md:bg-mist md:p-4"><VoiceRows value={voice} onChange={setVoice} /></div></Dialog>;
}

// ── A saved brief ────────────────────────────────────────────────────────────────────────────────────────────────────

function Review({ first, run, busyElsewhere, userId }: { first: Brief; run: Run; busyElsewhere: boolean; userId: string }) {
  const desk = useBrief(first), router = useRouter(), shop = useShop(), { brief, version } = desk;
  // How the merchant came here: straight from the writer, or to a brief from before.
  const [arrived, setArrived] = React.useState<"new" | "late" | "version" | null>(() => (run.at === "ended" && run.ending.kind === "saved" && run.ending.answer.campaignId === first.id ? (run.late ? "late" : "new") : null));
  const [seen, setSeen] = React.useState<Run | null>(arrived ? run : null), [finished, setFinished] = React.useState(false), [opening, setOpening] = React.useState<number | null>(null);
  const [asking, setAsking] = React.useState<"version" | "over" | "finish" | "stop" | "leave" | null>(null), [sheet, setSheet] = React.useState<"about" | "photo" | "conditions" | null>(null), [noMemory, setNoMemory] = React.useState(false);
  const fresh = run.at === "ended" && run !== seen ? run : null;
  if (fresh) {
    setSeen(fresh);
    if (fresh.ending.kind === "saved" && fresh.ending.answer.campaignId === brief.id) { desk.add(versionFromAnswer(fresh.ending.answer, brief.versions.length + 1)); setArrived(fresh.late ? "late" : "version"); setOpening(null); setFinished(false); }
  }
  const here = run.at === "ended" ? run : null, settled = here?.ending.kind === "saved";
  React.useEffect(() => { if (settled) clearRun(); }, [settled]);
  // What the merchant changed while it was being written is saved now that there is an ad: one line after the other, each held to the rules.
  const [drafts, setDrafts] = React.useState<Record<string, { text: string; messages: string[] }>>({}), [keeping, setKeeping] = React.useState(false);
  const keepLines = React.useEffectEvent(async () => {
    const lines = Object.entries(takeLiveEdits());
    if (!lines.length) return;
    setKeeping(true);
    for (const [field, text] of lines) {
      const before = textAt(version.ad, field), result = before.trim() === text.trim() ? { ok: true as const } : await desk.line(field, before, text);
      if (!result.ok) setDrafts((now) => ({ ...now, [field]: { text, messages: result.messages } }));
    }
    setKeeping(false);
  });
  const mine = arrived !== null && version.id !== null && run.at !== "writing" && run.at !== "looking" ? version.id : null;
  React.useEffect(() => { if (mine) void keepLines(); }, [mine]);
  const own: LineDrafts = { of: (field) => drafts[field], done: (field) => setDrafts(({ [field]: gone, ...rest }) => { void gone; return rest; }) }, refused = Object.keys(drafts).length;
  usePageTour("review", run.at === "none" || settled);

  const { product } = useProduct(brief.productId, shop.snapshot?.products, shop.data?.snapshotAt), domain = domainOf(brief, version, shop.snapshot?.store.domain), left = versionsLeft(brief), goal = goalFor(brief.goal), voice = voiceFor(version.tone);
  const said = { product: { look: "chosen" as const, words: brief.productName }, goal: { look: "chosen" as const, words: goal ? GOALS[goal].words : brief.goal.toLowerCase() || "sell it" }, voice: { look: "chosen" as const, words: VOICES[voice ?? "ours"].words }, media: { look: "chosen" as const, words: !brief.picture ? "no picture" : brief.picture === product?.image_url ? "the Shopify photo" : "your own picture" } };
  const close = () => { if (run.at === "writing") setAsking("leave"); else router.push("/briefs"); };
  const bar = (status: Status) => <StudioBar picture={product?.image_url ?? brief.picture} name={brief.productName} product={product} currency={shop.snapshot?.store.currency} status={status} onClose={close} />;
  const row = (text: string) => <PhoneRow title={brief.productName} text={text} onOpen={() => setSheet("about")} />;

  if (run.at === "writing" || run.at === "looking") {
    const card = { writing: run.writing, brand: brief.brand, product: brief.productName, picture: brief.picture, domain };
    if (run.at === "looking") return <Looking run={run} bar={bar({ icon: "refresh", text: "Checking", look: "busy" })} row={<PhoneRow title={brief.productName} text="Another version" />} sentence={<Sentence said={said} only={[]} small />} stage={<LiveAd {...card} label={false} faded />} />;
    const stopping = run.stop === "asked", { phase, checked } = run.writing, title = stopping ? "Stopping" : phase === "saving" || checked ? "Saving this version" : phase === "reviewing" ? "Checking this version" : "Writing another version", text = stopping ? "We’ve asked the writer to stop. This takes a moment." : "This one is free. You can leave this page if you like, and we’ll keep writing.";
    return (
      <>
        <Frame bar={bar(stopping ? { icon: "square", text: "Stopping" } : { icon: "pen-line", text: "Writing now", look: "busy" })} row={<PhoneRow title={brief.productName} text={`Version ${brief.versions.length + 1}`} />} sentence={<Sentence said={{ ...said, voice: { look: "chosen", words: VOICES[voiceFor(run.asked.tonePreference) ?? "ours"].words } }} only={[]} small />}
          next={<Next icon={phase === "reviewing" ? "eye" : "pen-line"} colour="text-orange-text" title={title} text={text} time={run.startedAt}>{!stopping && <Button variant="secondary" className="w-full" onClick={() => setAsking("stop")}><Icon name="square" size={18} />Stop writing</Button>}</Next>} under={<WritingSteps writing={run.writing} />} stage={<LiveAd {...card} faded={stopping} editable={!stopping} />}
          aside={<Part title="Your other versions"><p className="type-bm text-slate">{brief.versions.length === 1 ? "The one you have stays" : `The ${brief.versions.length} you have stay`} exactly as {brief.versions.length === 1 ? "it is" : "they are"}. You can compare them when this one is ready.</p></Part>}
          thumb={<ThumbLine icon="pen-line" title={title} text="This one is free." from={run.startedAt} action={stopping ? undefined : <Button size="icon" variant="secondary" aria-label="Stop writing" onClick={() => setAsking("stop")}><Icon name="square" size={18} /></Button>} />} />
        <Dialog open={asking === "stop"} onOpenChange={() => setAsking(null)} title="Stop writing?" description="We’ll ask the writer to stop and tell you what happened. If this version is already saved by then, you’ll see it with the others." footer={<><Button variant="ghost" onClick={() => setAsking(null)}>Keep writing</Button><Button onClick={() => { setAsking(null); void stopWriting(); }}>Stop</Button></>} />
        <Dialog open={asking === "leave"} onOpenChange={() => setAsking(null)} title="Leave while it writes?" description="We’ll keep writing without you. When this version is ready, you’ll find it with this brief. It’s free." footer={<><Button variant="ghost" onClick={() => setAsking(null)}>Stay here</Button><Button onClick={() => router.push("/briefs")}>Leave</Button></>} />
      </>
    );
  }

  const held = heldBack(version), open = photoOf(version).open, points = conditionsOf(version), stopped = here && !settled ? endWords(here.ending) : null, another = left > 0 && !busyElsewhere && version.id !== null ? () => setAsking("version") : null;
  const again = (tone: Voice) => { setAsking(null); forgetLiveEdits(); if (here) clearRun(); setNoMemory(!write({ brandName: brief.brand || "Your shop", merchantDescription: "", campaignGoal: brief.goal, tonePreference: VOICES[tone].value, imageUrl: brief.picture, campaignId: brief.id, isRegeneration: true }, userId)); };
  const finish = async () => { setAsking(null); if (await desk.finish()) { setOpening(null); setSheet(null); setFinished(true); } };
  const full = (size: "md" | "lg" = "md", className = "w-full", main = false) => <Button size={size} variant={main ? "primary" : "secondary"} className={className} asChild><Link data-tour="full" href={fullHref({ id: brief.id, version })}><Icon name="text" size={18} />View full brief</Link></Button>;
  const copy = (className = "w-full") => <CopyButton variant="secondary" className={className} disabled={held !== null} text={copyAd(version)}>Copy the ad text</CopyButton>;
  const free = left ? `You get ${left} more ${left === 1 ? "version" : "versions"} for free.` : "You’ve used all your free versions.";
  const status: Status = finished ? { icon: "circle-check", text: "Finished", look: "good" } : held?.why === "photo" ? { icon: "question", text: held.questions === 1 ? "1 question" : `${held.questions} questions`, look: "ask" } : held ? { icon: "eye", text: held.points === 1 ? "1 condition" : `${held.points} conditions`, look: "ask" } : { icon: brief.finished ? "circle-check" : "files", text: brief.finished ? "Finished" : "Draft saved", look: "good" };
  const main = <Button size="lg" className="w-full" disabled={held !== null || version.id === null} isLoading={desk.saving === "finish"} onClick={() => setAsking("finish")}>{brief.finished ? "Use this version" : "Finish this brief"}</Button>;
  const next = finished ? <Next icon="circle-check" colour="text-pass" title="This brief is finished" text="You’ll find it in Saved briefs. The full brief has everything you need for Meta Ads Manager, plus the PDF.">{full("lg", "w-full", true)}{copy()}</Next>
    : held?.why === "photo" ? <Next icon="question" colour="text-caution" title={held.questions === 1 ? "1 line needs your answer" : `${held.questions} lines need your answer`} text="Once you’ve answered, you can copy, print or download this ad.">{full()}</Next>
      : held ? <Next icon="eye" colour="text-caution" title={held.points === 1 ? "1 condition to check" : `${held.points} conditions to check`} text={`Once you’ve confirmed ${held.points === 1 ? "it" : "them"}, you can copy, print or download this ad.`}>{full()}</Next>
        : keeping ? <Next icon="pencil" colour="text-orange-text" title="Saving your own words" text="This takes a moment." /> : refused ? <Next icon="caution" colour="text-caution" title={refused === 1 ? "One of your lines needs a change" : `${refused} of your lines need a change`} text="The ad is saved with the writer’s words there. Change yours, or cancel to keep the writer’s." />
        : stopped || noMemory ? <Next icon={stopped?.icon ?? "caution"} title={stopped?.title === "The ad wasn’t written" ? "That version wasn’t written" : stopped?.title ?? "Your browser is blocking this page’s memory"} text={here?.ending.kind === "refused" ? here.ending.message : noMemory ? "Allow site data for this page and try again." : "We didn’t save another version. The ones you have are still here."}>{main}{full()}</Next>
          : <Next icon="circle-check" colour="text-pass" title={arrived === "late" ? "The ad was already saved" : arrived === "new" ? "Written and saved as a draft" : arrived === "version" ? `Version ${brief.versions.length} is ready` : brief.finished ? "This brief is finished" : "Saved as a draft"} text={arrived === "late" ? `It was finished before we could stop it, so it used 1 credit. ${free}` : arrived === "new" ? `This used 1 credit. ${free}` : arrived === "version" ? `This one was free. ${left ? free : "You’ve now used all your free versions."}` : brief.finished ? `You can still change it. ${free}` : free}>{main}{full()}{copy()}</Next>;
  const over = <button type="button" className={cn(linkClass, !finished && "text-slate")} onClick={() => (finished ? router.push("/campaigns") : setAsking("over"))}><Icon name={finished ? "plus" : "undo"} size={18} />{finished ? "Write an ad for another product" : "Start over"}</button>;
  const aside = finished ? <FinishedAside desk={desk} /> : <ReviewAside desk={desk} picture={brief.picture} opening={opening} onOpening={setOpening} drafts={own} />;
  return (
    <>
      <Frame bar={bar(status)} finished={finished} sentence={<Sentence said={said} only={another && !finished ? ["voice"] : []} onPart={() => setAsking("version")} small />} next={next} under={over}
        stage={<ReviewStage desk={desk} picture={brief.picture} shop={shop.snapshot?.store.domain ?? null} opening={opening} onOpening={(index) => { setOpening(index); if (index !== null && window.matchMedia("(max-width: 79.99rem)").matches) setSheet("about"); }} onAnother={another} finished={finished} drafts={own} />}
        strip={<button type="button" onClick={() => setSheet("about")} className="flex min-h-14 w-full items-center gap-3 border-t border-hair pt-3 text-left"><Icon name="sliders" size={22} /><span className="flex flex-1 flex-col"><span className="type-tl">{held ? "Answer what’s open" : "About this ad"}</span><span className="type-bs text-slate">{finished ? "What to film, your test and what to look at before you publish" : "Why it’s written this way, what we left out, and your test"}</span></span><Icon name="chevron-right" size={18} /></button>}
        aside={aside}
        row={<>{row(finished ? "This brief is finished" : held?.why === "photo" ? "Saved as a draft, one answer needed" : `${brief.finished ? "Finished" : "Saved as a draft"}, version ${brief.chosen + 1}`)}<Link href={fullHref({ id: brief.id, version }, "who")} className="flex min-h-12 items-center gap-3 border-t border-hair px-4 type-tm"><Icon name="users" size={18} /><span className="flex-1 truncate">{audienceLine(audienceOf(version))}</span><Icon name="chevron-right" size={18} /></Link></>}
        thumb={held ? <Button size="lg" className="w-full" onClick={() => setSheet(held.why === "photo" ? "photo" : "conditions")}>{held.why === "photo" ? "Answer the question" : "Check the conditions"}</Button>
          : <div className="flex items-center gap-2"><CopyButton size="icon" variant="secondary" className="size-14 shrink-0" text={copyAd(version)}>Copy the ad text</CopyButton>{finished ? full("lg", "flex-1", true) : <><Button size="icon" variant="secondary" className="size-14 shrink-0" asChild><Link data-tour="full" href={fullHref({ id: brief.id, version })} aria-label="View full brief"><Icon name="text" size={20} /></Link></Button><div className="min-w-0 flex-1">{main}</div></>}</div>} />
      <Sheet open={sheet === "about"} onClose={() => { setSheet(null); setOpening(null); }} title={opening !== null ? "This opening" : "About this ad"}>{!finished && opening === null && <Versions desk={desk} onAnother={another ? () => { setSheet(null); setAsking("version"); } : null} className="pb-5 md:hidden" />}{aside}</Sheet>
      <Sheet open={sheet === "photo" && open.length > 0} onClose={() => setSheet(null)} title="Check this against your photo"><PhotoQuestions desk={desk} open={open} picture={brief.picture} name={brief.productName} /></Sheet>
      <Sheet open={sheet === "conditions" && points.length > 0 && !version.confirmed} onClose={() => setSheet(null)} title="Check these before you use the ad"><ConditionList desk={desk} points={points} waiting={open.length > 0} /></Sheet>
      {asking === "version" && <VersionDialog open tone={version.tone} left={left} onClose={() => setAsking(null)} onWrite={again} />}
      <OverDialog open={asking === "over"} saved onClose={() => setAsking(null)} onOver={() => router.push("/campaigns")} />
      <Dialog open={asking === "finish"} onOpenChange={() => setAsking(null)} title={brief.finished ? "Use this version?" : "Finish this brief?"} description="We’ll mark it as finished and save the length of your test. You can still open it, copy it and write new versions." footer={<><Button variant="ghost" onClick={() => setAsking(null)}>Not yet</Button><Button onClick={() => void finish()}>{brief.finished ? "Use this version" : "Finish"}</Button></>} />
    </>
  );
}
