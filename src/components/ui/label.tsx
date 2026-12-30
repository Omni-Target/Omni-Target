import * as React from "react";
import { cn } from "@/lib/utils";

export interface LabelProps
  extends React.LabelHTMLAttributes<HTMLLabelElement> {
  optional?: boolean;
}

export const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, optional, children, ...props }, ref) => (
    <label
      ref={ref}
      className={cn(
        "flex items-center gap-1.5 type-tm text-ink",
        className,
      )}
      {...props}
    >
      {children}
      {optional && (
        <span className="type-bs text-slate">
          Optional
        </span>
      )}
    </label>
  ),
);
Label.displayName = "Label";
