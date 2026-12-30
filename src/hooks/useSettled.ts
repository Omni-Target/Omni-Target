import * as React from "react";

/** What was typed, once the typing pauses: the server is asked for the word and not for each of its letters. */
export function useSettled(value: string, ms = 250): string {
  const [settled, setSettled] = React.useState(value);
  React.useEffect(() => { const timer = setTimeout(() => setSettled(value), ms); return () => clearTimeout(timer); }, [value, ms]);
  return settled;
}
