import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/** Minimal Slot: merges props/className onto a single child element. */
const Slot = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode }
>(({ children, className, ...props }, ref) => {
  if (!React.isValidElement(children)) return null;
  const child = children as React.ReactElement<Record<string, unknown>>;
  return React.cloneElement(child, {
    ...props,
    ...child.props,
    ref,
    className: cn(className, child.props.className as string | undefined),
  });
});
Slot.displayName = "Slot";

/**
 * Orange (`spend`) is only for the one button that uses a credit; it always carries what it costs (see SpendButton). `primary` is the
 * main thing to do, `secondary` the quiet choice beside it, `ghost` the bare one.
 */
export const buttonVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full type-ll transition-[background-color,transform] duration-150 select-none active:scale-[0.98] disabled:pointer-events-none disabled:border-0 disabled:bg-fog disabled:text-slate motion-reduce:transition-none motion-reduce:active:scale-100",
  {
    variants: {
      variant: {
        spend: "gap-3 bg-orange text-ink hover:bg-orange-deep",
        primary: "bg-ink text-white hover:bg-ink-3",
        ink: "bg-ink text-white hover:bg-ink-3",
        secondary: "border border-line bg-white text-ink hover:border-steel hover:bg-mist",
        outline: "border border-line bg-white text-ink hover:border-steel hover:bg-mist",
        ghost: "text-ink hover:bg-fog",
        subtle: "bg-lagoon-50 text-lagoon-800 hover:bg-lagoon-100",
        danger: "border border-stop bg-white text-stop hover:bg-stop-soft",
        "danger-soft": "bg-stop-soft text-stop hover:bg-stop-soft",
        link: "h-auto px-0 text-ink underline decoration-1 underline-offset-[3px] hover:decoration-2",
      },
      size: {
        sm: "h-10 px-4",
        md: "h-11 px-4.5",
        lg: "h-14 px-6",
        xl: "h-14 px-6",
        icon: "size-11 p-0",
        "icon-sm": "size-10 p-0",
        "icon-lg": "size-11 p-0",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  isLoading?: boolean;
  /** Render as the single child element (e.g. a Link) instead of a button. */
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant, size, isLoading, asChild, disabled, children, ...props },
    ref,
  ) => {
    if (asChild) {
      return (
        <Slot
          ref={ref as React.Ref<HTMLElement>}
          className={cn(buttonVariants({ variant, size }), className)}
          {...props}
        >
          {children}
        </Slot>
      );
    }
    return (
      <button
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || isLoading}
        aria-busy={isLoading || undefined}
        {...props}
      >
        {isLoading && (
          <svg
            className="size-4 animate-spin-slow"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="12"
              cy="12"
              r="9"
              stroke="currentColor"
              strokeOpacity="0.25"
              strokeWidth="2.5"
            />
            <path
              d="M21 12a9 9 0 0 0-9-9"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </svg>
        )}
        {children}
      </button>
    );
  },
);
Button.displayName = "Button";
