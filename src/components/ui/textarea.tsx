import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, invalid, ...props }, ref) => (
    <textarea
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(
        "min-h-28 w-full resize-y rounded-lg border bg-white type-bl text-ink transition-[border-color,box-shadow] duration-150 px-3.5 py-3 placeholder:text-steel",
        "focus-visible:border-steel focus-visible:shadow-focus focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:bg-fog disabled:text-slate",
        invalid
          ? "border-stop"
          : "border-line",
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";
