import * as React from "react";
import { cn } from "@/lib/utils";
import { Icon } from "./icon";

export interface SelectProps
  extends React.SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

/** Styled native select with a custom chevron. */
export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, invalid, children, ...props }, ref) => (
    <div className="relative w-full">
      <select
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(
          "h-12 w-full appearance-none rounded-lg border bg-white type-bl text-ink transition-[border-color,box-shadow] duration-150 pl-3.5 pr-10",
          "focus-visible:border-ink focus-visible:shadow-focus focus-visible:outline-none",
          "disabled:cursor-not-allowed disabled:bg-fog disabled:text-slate",
          invalid ? "border-2 border-stop" : "border-steel",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <Icon name="chevron-down" size={18} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
    </div>
  ),
);
Select.displayName = "Select";
