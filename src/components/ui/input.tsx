import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  startIcon?: React.ReactNode;
  endIcon?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, invalid, startIcon, endIcon, ...props }, ref) => {
    const field = (
      <input
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(
          "h-12 w-full rounded-lg border bg-white type-bl text-ink transition-[border-color,box-shadow] duration-150 px-3.5 placeholder:text-steel",
          "focus-visible:border-ink focus-visible:shadow-focus focus-visible:outline-none",
          "disabled:cursor-not-allowed disabled:bg-fog disabled:text-slate",
          invalid
            ? "border-2 border-stop"
            : "border-steel",
          startIcon ? "pl-10" : "",
          endIcon ? "pr-10" : "",
          className,
        )}
        {...props}
      />
    );

    if (!startIcon && !endIcon) return field;

    return (
      <div className="relative w-full">
        {startIcon && (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle-foreground [&_svg]:size-4">
            {startIcon}
          </span>
        )}
        {field}
        {endIcon && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-subtle-foreground [&_svg]:size-4">
            {endIcon}
          </span>
        )}
      </div>
    );
  },
);
Input.displayName = "Input";
