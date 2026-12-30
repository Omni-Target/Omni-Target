import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "./icon";

/** The pieces every page is made of (Claude Design, file 00): heading, part, pane, chip, notice, row of a list, bar. */

export function PageHead({ title, lead, over, actions, className }: { title: React.ReactNode; lead?: React.ReactNode; over?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-6", className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {over && <div className="type-tm text-slate">{over}</div>}
        <h1 className="type-title max-w-[760px] @max-[68rem]/page:xl:text-[2.125rem] @max-[68rem]/page:xl:leading-[2.5rem] @wide/page:max-w-[1080px] @wide/page:text-[3rem] @wide/page:leading-[3.375rem]">{title}</h1>
        {lead && <p className="type-bl max-w-[680px] text-pretty text-slate @wide/page:max-w-[860px]">{lead}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function PartHead({ title, lead, action, help, id }: { title: React.ReactNode; lead?: React.ReactNode; action?: React.ReactNode; help?: React.ReactNode; id?: string }) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div className="flex flex-1 flex-col gap-1">
        <div className="flex items-center gap-1"><h2 id={id} className="type-section">{title}</h2>{help}</div>
        {lead && <p className="type-bm max-w-[620px] text-slate">{lead}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function Pane({ as: Tag = "section", tone = "mist", className, ...props }: React.HTMLAttributes<HTMLElement> & { as?: "section" | "div" | "article" | "aside"; tone?: "mist" | "ink" | "caution" | "lagoon" | "stop" }) {
  const tones = { mist: "bg-mist", ink: "bg-ink text-white", caution: "bg-caution-soft", lagoon: "bg-lagoon-100", stop: "bg-stop-soft" };
  return <Tag className={cn("relative flex min-w-0 flex-col gap-4 rounded-3xl p-5 md:p-7", tones[tone], className)} {...props} />;
}

export function Chip({ icon, className, children }: { icon?: IconName; className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex h-7 w-max shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-fog pr-[11px] type-ls text-ink", icon ? "pl-2" : "pl-[11px]", className)}>
      {icon && <Icon name={icon} size={15} />}{children}
    </span>
  );
}

/** Words that lead somewhere. */
export const linkClass = "inline-flex min-h-11 items-center gap-1.5 type-ll text-ink underline decoration-1 underline-offset-[3px] hover:decoration-2";
export function TextLink({ href, icon, className, children }: { href: string; icon?: IconName; className?: string; children: React.ReactNode }) {
  return <Link href={href} className={cn(linkClass, className)}>{icon && <Icon name={icon} size={18} />}{children}</Link>;
}

const NOTICE = {
  insight: ["info", "text-lagoon-800", "bg-lagoon-100"],
  caution: ["caution", "text-caution", "bg-caution-soft"],
  stop: ["ban", "text-stop", "bg-stop-soft"],
  done: ["circle-check", "text-pass", "bg-pass-soft"],
} as const satisfies Record<string, readonly [IconName, string, string]>;

/** A message in the page: what is so, what it means, and what can be done about it. */
export function Notice({ tone = "insight", icon, title, children, action, className, role }: { tone?: keyof typeof NOTICE; icon?: IconName; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; className?: string; role?: "status" | "alert" }) {
  const [drawn, colour, ground] = NOTICE[tone];
  return (
    <div role={role} className={cn("flex flex-col gap-3 rounded-2xl px-5 py-4 sm:flex-row sm:items-center sm:gap-5 sm:py-[18px] sm:pl-6", ground, className)}>
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center sm:gap-5">
        <Icon name={icon ?? drawn} size={26} className={colour} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5"><p className="type-tl">{title}</p>{children && <div className="type-bm text-ink">{children}</div>}</div>
      </div>
      {action}
    </div>
  );
}

/** One line of a list that leads somewhere: a drawing, what it is, why, and where it goes. */
export function GoRow({ href, icon, tone = "mist", title, text, action, className }: { href: string; icon: IconName; tone?: "mist" | "white" | "lagoon" | "caution"; title: React.ReactNode; text?: React.ReactNode; action?: string; className?: string }) {
  const grounds = { mist: "bg-mist", white: "bg-white", lagoon: "bg-lagoon-100 text-lagoon-800", caution: "bg-caution-soft text-caution" };
  return (
    <Link href={href} className={cn("-mx-3 flex items-center gap-3.5 rounded-xl px-3 py-3 transition-colors hover:bg-fog", className)}>
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", grounds[tone])}><Icon name={icon} size={20} /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-px"><span className="type-tl">{title}</span>{text && <span className="type-bm text-slate">{text}</span>}</span>
      <span className="flex shrink-0 items-center gap-1">{action && <span className="hidden type-ll sm:inline">{action}</span>}<Icon name="chevron-right" size={18} /></span>
    </Link>
  );
}

/** A part of a whole, drawn to scale. Not known: a dashed outline, never an empty bar. */
export function PartBar({ part, whole, label, height = 16 }: { part: number | null; whole: number; label: string; height?: number }) {
  if (part === null || whole <= 0) return <div role="img" aria-label={label} style={{ height }} className="w-full rounded-[5px] border border-dashed border-line" />;
  return (
    <div role="img" aria-label={label} style={{ height }} className="flex w-full gap-0.5 overflow-hidden rounded-[5px]">
      {part > 0 && <div className="h-full bg-lagoon-600" style={{ flexGrow: part }} />}{whole > part && <div className="h-full bg-lagoon-200" style={{ flexGrow: whole - part }} />}
    </div>
  );
}

/** Rows of a share: a name, a bar to scale, a number. */
export function ShareRows({ rows, whole }: { rows: Array<{ name: string; count: number }>; whole: number }) {
  return (
    <dl className="flex flex-col">
      {rows.map((row, i) => (
        <div key={row.name} className={cn("flex min-h-11 items-center gap-3.5 border-hair py-2", i > 0 && "border-t")}>
          <dt className="w-28 shrink-0 type-bm">{row.name}</dt>
          <dd className="flex flex-1 items-center gap-3.5">
            <span aria-hidden="true" className="h-3 flex-1 overflow-hidden rounded bg-fog"><span className="block h-full bg-lagoon-600" style={{ width: `${Math.min(100, Math.round((row.count / Math.max(1, whole)) * 100))}%` }} /></span>
            <span className="w-10 shrink-0 text-right type-tm tabular-nums">{row.count.toLocaleString("en")}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A page that has nothing to show: the one reason why, and what can be done about it. */
export function Stopped({ icon, title, text, after, children }: { icon: IconName; title: string; text: string; after?: string; children: React.ReactNode }) {
  return (
    <Pane className="min-h-[28.75rem] items-start justify-center gap-6 px-6 md:px-14 md:py-14">
      <span className="flex size-16 items-center justify-center rounded-2xl bg-white"><Icon name={icon} size={30} /></span>
      <div className="flex flex-col gap-2"><h1 className="type-title max-w-[37.5rem]">{title}</h1><p className="type-bl max-w-[37.5rem] text-slate">{text}</p></div>
      <div className="flex flex-wrap gap-2.5">{children}</div>
      {after && <p className="type-bm text-slate">{after}</p>}
    </Pane>
  );
}

export function Rule() {
  return <hr className="w-full border-0 border-t border-hair" />;
}

/** Room for something still on its way. */
export function Bone({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden="true" style={style} className={cn("animate-pulse rounded-md bg-fog motion-reduce:animate-none", className)} />;
}

/** Work that is under way and has no end we can name: a bar that keeps moving, so nobody wonders whether the page is stuck. Still, it shows no figure. */
export function Sweep({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("h-1.5 w-full overflow-hidden rounded-full bg-lagoon-100", className)}>
      <span className="block h-full w-1/3 rounded-full bg-lagoon-600 animate-sweep motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-40" />
    </div>
  );
}

/** Shopify's CDN sends a picture in the width it is asked for: twice what is drawn, for sharp screens, and never the full original. */
export function pictureUrl(src: string, width: number): string {
  if (!src.startsWith("https://cdn.shopify.com/")) return src;
  const url = new URL(src);
  url.searchParams.set("width", String(Math.round(width * 2)));
  return url.href;
}

/**
 * A product's own picture; a dashed box when the shop has none. `size` is how large it is drawn; with `fluid` that is only the most it
 * will be, and the class says how it fills its place.
 */
export function ProductPicture({ src, size, fluid, className }: { src?: string | null; size: number; fluid?: boolean; className?: string }) {
  const box = fluid ? undefined : { width: size, height: size };
  if (!src) return (
    <span aria-hidden="true" style={box} className={cn("flex shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-steel", className)}><Icon name="package" size={Math.round(Math.min(size, 160) * 0.34)} /></span>
  );
  // eslint-disable-next-line @next/next/no-img-element -- merchants' pictures come from Shopify's own CDN, already sized
  return <img src={pictureUrl(src, size)} alt="" width={size} height={size} loading="lazy" decoding="async" style={box} className={cn("shrink-0 rounded-lg bg-mist object-cover", className)} />;
}
