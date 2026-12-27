import { Alert } from "@/components/ui/alert";
import { OMISSIONS_HEADING } from "@/lib/brief-omissions";

/** What the ad leaves out and why, or nothing at all (Phase 6, task 6). A note, not an alert: nothing is wrong with the brief. */
export function OmissionsNotice({ lines, className }: { lines: readonly string[]; className?: string }) {
  if (!lines.length) return null;
  return (
    <Alert variant="neutral" role="note" title={OMISSIONS_HEADING} className={className}>
      <ul className="space-y-1.5">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
    </Alert>
  );
}
