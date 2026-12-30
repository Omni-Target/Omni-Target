import * as React from "react";
import { cn } from "@/lib/utils";

const widthMap = {
  narrow: "max-w-3xl",
  default: "max-w-5xl",
  wide: "max-w-[82rem]",
  full: "max-w-none",
} as const;

export interface PageContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  width?: keyof typeof widthMap;
}

/** The page's own margins: 16 px on a phone, 32 on a tablet, 48 on a desktop (Claude Design, file 00). */
export function PageContainer({ width = "wide", className, children, ...props }: PageContainerProps) {
  return (
    <div className={cn("mx-auto w-full px-4 pb-6 pt-4 md:px-8 md:pb-12 md:pt-7 xl:px-12 xl:pb-14 xl:pt-9", widthMap[width], className)} {...props}>
      {children}
    </div>
  );
}
