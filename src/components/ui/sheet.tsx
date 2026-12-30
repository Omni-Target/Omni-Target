"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { Icon } from "./icon";
import { useFocusTrap } from "./use-focus-trap";
import { useMounted } from "./use-mounted";

/** More about what is on the page (Claude Design, file 01): it comes up from the bottom of a phone, and in from the right on anything wider. */
export function Sheet({ open, onClose, title, footer, children }: { open: boolean; onClose: () => void; title: string; footer?: React.ReactNode; children: React.ReactNode }) {
  const mounted = useMounted(), quiet = useReducedMotion(), panel = React.useRef<HTMLDivElement>(null), id = React.useId();
  useFocusTrap(open, panel);
  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    const before = document.body.style.overflow;
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = before; };
  }, [open, onClose]);
  if (!mounted) return null;
  const away = { opacity: 0, ...(quiet ? {} : { y: "var(--from-y)", x: "var(--from-x)" }) };
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-100">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="absolute inset-0 bg-ink/45" onClick={onClose} />
          <motion.div ref={panel} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} initial={away} animate={{ opacity: 1, y: 0, x: 0 }} exit={away} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col rounded-t-3xl bg-white shadow-high outline-none [--from-x:0px] [--from-y:40px] md:inset-y-0 md:left-auto md:max-h-none md:w-[25rem] md:rounded-l-3xl md:rounded-tr-none md:[--from-x:40px] md:[--from-y:0px]">
            <div className="flex items-center justify-between gap-3 pb-1 pl-4 pr-3 pt-3 md:pl-8 md:pr-5 md:pt-5">
              <h2 id={id} className="type-hm">{title}</h2>
              <button type="button" onClick={onClose} aria-label="Close" className="flex size-11 shrink-0 items-center justify-center rounded-full border border-hair transition-colors hover:bg-fog"><Icon name="x" size={20} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-2 md:px-8 md:pb-8">{children}</div>
            {footer && <div className={cn("flex flex-col gap-2 border-t border-hair px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-8 md:py-5")}>{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
