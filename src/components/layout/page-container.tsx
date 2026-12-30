import * as React from "react";
import { cn } from "@/lib/utils";

const widthMap = {
  /** Long forms and running text, which are hard to read on a very wide line. */
  narrow: "max-w-3xl",
  default: "max-w-5xl",
  /** Everything else: the whole width beside the navigation. Only on a screen wider than most does it stop growing. */
  wide: "max-w-[150rem]",
  full: "max-w-none",
} as const;

export interface PageContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  width?: keyof typeof widthMap;
}

/**
 * The page's own margins: 16 px on a phone, 32 on a tablet, 48 on a desktop, 64 on a wide one (Claude Design, file 00). A page uses all
 * the room the navigation leaves it (owner, 2026-12-30), and what is on it grows with that room: `@wide/page:` and `@grand/page:` look at
 * the page itself and not at the screen, so closing the navigation counts too.
 */
export function PageContainer({ width = "wide", className, children, ...props }: PageContainerProps) {
  return (
    <div className="@container/page w-full">
      <div className={cn("mx-auto w-full px-4 pb-6 pt-4 md:px-8 md:pb-12 md:pt-7 xl:px-12 xl:pb-14 xl:pt-9 @wide/page:px-16", widthMap[width], className)} {...props}>
        {children}
      </div>
    </div>
  );
}
