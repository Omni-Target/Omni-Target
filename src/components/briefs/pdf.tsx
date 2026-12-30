"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/page-parts";
import { useToast } from "@/components/ui/toast";
import { useFocusTrap } from "@/components/ui/use-focus-trap";
import { useMounted } from "@/components/ui/use-mounted";
import { type BriefPDFParams, pdfFileName } from "@/lib/brief-pdf-types";

/** The PDF of a saved brief: the file, and a look at it first (Claude Design, file 05 V12 to V18). The server decides whether it may be given out. */
export interface PdfAsk { campaignId: string; versionId: string | null; params: BriefPDFParams }
type Answer = { ok: true; body: Response } | { ok: false; refusal: string | null };

async function ask({ campaignId, versionId, params }: PdfAsk, how: "embed=1" | "format=pdf"): Promise<Answer> {
  try {
    const response = await fetch(`/api/campaigns/pdf?${how}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...params, campaignId, versionId }) });
    if (response.ok) return { ok: true, body: response };
    if (![404, 409].includes(response.status)) return { ok: false, refusal: null };
    const said = (await response.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, refusal: said?.error ?? "This brief can’t be downloaded yet." };
  } catch { return { ok: false, refusal: null }; }
}

/** Makes the file and hands it to the browser. `failed`: why there is none, or an empty text when we could not make it. */
export function usePdfFile(brief: PdfAsk) {
  const [making, setMaking] = React.useState(false), [failed, setFailed] = React.useState<string | null>(null), { toast } = useToast();
  const make = async () => {
    if (making) return;
    setMaking(true);
    setFailed(null);
    const answer = await ask(brief, "format=pdf");
    const file = answer.ok ? await answer.body.blob().catch(() => null) : null;
    setMaking(false);
    if (!file) { setFailed((!answer.ok && answer.refusal) || ""); return; }
    const url = URL.createObjectURL(file), link = document.createElement("a");
    link.href = url;
    link.download = pdfFileName(brief.params);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2_000);
    toast({ title: "It’s in your downloads", description: "The brief stays in Saved briefs.", variant: "success" });
  };
  return { making, failed, make, clear: () => setFailed(null) };
}
export type PdfFile = ReturnType<typeof usePdfFile>;

export function PdfFailed({ file, onPrint, className }: { file: PdfFile; onPrint?: () => void; className?: string }) {
  if (file.failed === null) return null;
  if (file.failed) return <Notice role="alert" tone="caution" title="We can’t give you the PDF yet" className={className}>{file.failed}</Notice>;
  return (
    <Notice role="alert" tone="caution" title="We couldn’t make the PDF" className={className} action={<div className="flex gap-2">{onPrint && <Button variant="secondary" onClick={onPrint}><Icon name="printer" size={18} />Print</Button>}<Button onClick={() => void file.make()}><Icon name="refresh" size={18} />Try again</Button></div>}>
      Your brief is safe. Try again{onPrint ? ", or print this page instead" : " in a moment"}.
    </Notice>
  );
}

/** The pages as they will print, over the whole screen. The document can run no script, and is shown exactly as the server drew it. */
export function PdfPreview({ brief, file, onClose }: { brief: PdfAsk; file: PdfFile; onClose: () => void }) {
  const mounted = useMounted(), panel = React.useRef<HTMLDivElement>(null), page = React.useRef<HTMLIFrameElement>(null), id = React.useId();
  const [seen, setSeen] = React.useState<{ html: string } | { refusal: string | null } | null>(null), [turn, setTurn] = React.useState(0);
  const first = React.useRef(brief);
  React.useEffect(() => {
    let here = true;
    void ask(first.current, "embed=1").then(async (answer) => (answer.ok ? { html: await answer.body.text() } : { refusal: answer.refusal })).catch(() => ({ refusal: null })).then((next) => { if (here) setSeen(next); });
    return () => { here = false; };
  }, [turn]);
  React.useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); }, before = document.body.style.overflow;
    document.addEventListener("keydown", key);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = before; };
  }, [onClose]);
  useFocusTrap(mounted, panel);
  if (!mounted) return null;
  // What the server refuses is never printed, not even a page that was shown before.
  const html = seen && "html" in seen && !file.failed ? seen.html : null, refusal = file.failed || (seen && "refusal" in seen ? seen.refusal : null);
  const print = () => { page.current?.contentWindow?.focus(); page.current?.contentWindow?.print(); };
  const listen = () => page.current?.contentDocument?.addEventListener("keydown", (event) => { if (event.key === "Escape") onClose(); });
  const actions = (className: string) => (
    <div className={className}>
      <Button variant="secondary" disabled={!html} onClick={print}><Icon name="printer" size={18} />Print</Button>
      <Button className="max-md:flex-1" disabled={!html} isLoading={file.making} onClick={() => void file.make()}>{!file.making && <Icon name="download" size={18} />}{file.making ? "Making the PDF" : "Download PDF"}</Button>
    </div>
  );
  return createPortal(
    <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className="fixed inset-0 z-90 flex flex-col bg-fog outline-none">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-hair bg-white pl-2 pr-4 md:h-19 md:pl-5 md:pr-6">
        <div className="flex min-w-0 items-center gap-2 md:gap-3">
          <Button variant="secondary" onClick={onClose} className="shrink-0"><Icon name="x" size={18} />Close</Button>
          <div className="min-w-0"><h2 id={id} className="truncate type-tl">{brief.params.productName}, ad brief</h2><p className="type-bs text-slate">PDF, A4 pages</p></div>
        </div>
        {actions("hidden items-center gap-2 md:flex")}
      </header>
      <div className="relative min-h-0 flex-1">
        {file.failed === "" && <div className="absolute inset-x-4 bottom-4 z-10 mx-auto max-w-3xl md:bottom-8"><PdfFailed file={file} onPrint={print} className="shadow-high" /></div>}
        {html ? <iframe ref={page} srcDoc={html} onLoad={listen} title={`The pages of the brief for ${brief.params.productName}`} className="size-full border-0" sandbox="allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox" />
          : seen === null ? <div role="status" className="flex h-full flex-col items-center gap-5 overflow-hidden px-4 pt-6 md:pt-10"><p className="type-tl">Putting the pages together</p><div aria-hidden="true" className="aspect-[794/1123] w-full max-w-[49.625rem] animate-pulse rounded bg-white shadow-low motion-reduce:animate-none" /></div>
            : <div className="mx-auto flex h-full max-w-xl flex-col items-start justify-center gap-4 px-6"><h3 className="type-hl">{refusal ? "We can’t show this brief as a PDF yet" : "We couldn’t show the pages"}</h3><p className="type-bl text-slate">{refusal ?? "Your brief is safe. The problem is on our side."}</p>
              <div className="flex gap-2">{!refusal && <Button onClick={() => { setSeen(null); setTurn((now) => now + 1); }}><Icon name="refresh" size={18} />Try again</Button>}<Button variant="secondary" onClick={onClose}>Back to the brief</Button></div></div>}
      </div>
      {actions("flex items-center gap-2 border-t border-hair bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:hidden")}
    </div>,
    document.body,
  );
}
