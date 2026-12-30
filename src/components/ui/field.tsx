import * as React from "react";
import { cn } from "@/lib/utils";
import { Icon } from "./icon";
import { Label } from "./label";

export interface FieldProps extends React.HTMLAttributes<HTMLDivElement> {
  label?: React.ReactNode;
  htmlFor?: string;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  optional?: boolean;
}

/** A label, its control, and one line below it: what helps, or what is wrong. The line is tied to the control named by `htmlFor`. */
export function Field({ label, htmlFor, hint, error, optional, className, children, ...props }: FieldProps) {
  const noteId = htmlFor && (error || hint) ? `${htmlFor}-note` : undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)} {...props}>
      {label && <Label htmlFor={htmlFor} optional={optional}>{label}</Label>}
      {React.isValidElement<{ id?: string; "aria-describedby"?: string }>(children) && noteId && children.props.id === htmlFor && !children.props["aria-describedby"]
        ? React.cloneElement(children, { "aria-describedby": noteId }) : children}
      {error ? <p id={noteId} role="alert" className="flex items-start gap-1.5 type-bs text-stop"><Icon name="caution" size={16} className="mt-0.5" />{error}</p>
        : hint ? <p id={noteId} className="type-bs text-slate">{hint}</p> : null}
    </div>
  );
}
