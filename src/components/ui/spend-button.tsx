import * as React from "react";
import { Button, type ButtonProps } from "./button";
import { Icon, type IconName } from "./icon";

/** The one button that uses a credit. What it costs stands on it, so nobody finds out afterwards. */
export function SpendButton({ children, cost = "1 credit", icon = "pen-line", asChild, ...props }: Omit<ButtonProps, "variant"> & { cost?: string; icon?: IconName }) {
  const inside = (label: React.ReactNode) => (
    <>
      <Icon name={icon} size={18} />
      <span>{label}</span>
      <span className="flex items-center gap-1.5 border-l border-current pl-3 type-ls"><Icon name="coins" size={16} />{cost}</span>
    </>
  );
  if (asChild && React.isValidElement<{ children?: React.ReactNode }>(children)) {
    return <Button variant="spend" asChild {...props}>{React.cloneElement(children, {}, inside(children.props.children))}</Button>;
  }
  return <Button variant="spend" {...props}>{inside(children)}</Button>;
}
