"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "./icon";
import { useMounted } from "./use-mounted";

type ToastVariant = "default" | "success" | "warning" | "danger" | "info";

interface ToastItem {
  id: string;
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant: ToastVariant;
  duration: number;
}

interface ToastOptions {
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: ToastVariant;
  duration?: number;
}

interface ToastContextValue {
  toast: (opts: ToastOptions) => string;
  dismiss: (id: string) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

export function useToast() {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within <ToastProvider>");
  return ctx;
}

const ICONS: Record<ToastVariant, IconName> = { default: "info", success: "circle-check", warning: "caution", danger: "caution", info: "info" };

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);
  const mounted = useMounted();

  const dismiss = React.useCallback((id: string) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const toast = React.useCallback(
    (opts: ToastOptions) => {
      const id = Math.random().toString(36).slice(2);
      const item: ToastItem = {
        id,
        title: opts.title,
        description: opts.description,
        variant: opts.variant ?? "default",
        duration: opts.duration ?? 6000,
      };
      setToasts((t) => [...t, item]);
      if (item.duration > 0) {
        setTimeout(() => dismiss(id), item.duration);
      }
      return id;
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ toast, dismiss }}>
      {children}
      {mounted &&
        createPortal(
          <div
            role="region"
            aria-label="Notifications"
            className="pointer-events-none fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-200 flex flex-col items-center gap-2 md:inset-x-auto md:bottom-6 md:right-6 md:items-end"
          >
            <AnimatePresence initial={false}>
              {toasts.map((t) => {
                const assertive = t.variant === "danger" || t.variant === "warning";
                return (
                  <motion.div
                    key={t.id}
                    layout
                    role={assertive ? "alert" : "status"}
                    aria-live={assertive ? "assertive" : "polite"}
                    initial={{ opacity: 0, y: 16, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, x: 24, scale: 0.96 }}
                    transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
                    className={cn("pointer-events-auto flex w-full max-w-md items-start gap-3 bg-ink py-1.5 pl-5 pr-1.5 text-white shadow-high", t.description ? "rounded-[24px]" : "rounded-[28px]")}
                  >
                    <Icon name={ICONS[t.variant]} size={20} className="mt-3" />
                    <div className="min-w-0 flex-1 py-3">
                      {t.title && <p className="type-ll">{t.title}</p>}
                      {t.description && <p className="mt-0.5 type-bm text-ink-muted">{t.description}</p>}
                    </div>
                    <button type="button" onClick={() => dismiss(t.id)} aria-label="Close this message" className="grid size-11 shrink-0 place-items-center rounded-full transition-colors hover:bg-ink-3">
                      <Icon name="x" size={18} />
                    </button>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
