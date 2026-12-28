import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { describeBriefAssessment, type BriefAssessment } from "@/lib/brief-assessment";

/**
 * Phase 5, task 8: the brief's recorded product assessment, worded only by describeBriefAssessment() (as the PDF and the
 * plain text are). Locations come from the product's own orders, channels from recorded visits, interests from Meta's
 * own targeting options; none from the AI.
 */
const READINESS_TONE = { READY: "success", NEEDS_ATTENTION: "warning", NOT_READY: "danger" } as const;
const CHECK_TONE = { pass: "success", attention: "warning", fail: "danger", unknown: "neutral" } as const;

function Label({ children }: { children: React.ReactNode }) {
  return <span className="block text-[0.6875rem] font-semibold uppercase tracking-wider text-faint-foreground">{children}</span>;
}

export function ReadinessCard({ assessment }: { assessment: BriefAssessment }) {
  const t = describeBriefAssessment(assessment);
  return (
    <Card className="p-6">
      <h3 className="mb-3 text-sm font-semibold uppercase tracking-widest text-subtle-foreground">Ready to advertise?</h3>
      {!t.readiness ? (
        <Alert variant="neutral">{t.note}</Alert>
      ) : (
        <div className="space-y-3">
          <Badge variant={t.readiness.launch === "blocked" ? "danger" : READINESS_TONE[t.readiness.status]}>{t.readiness.label}</Badge>
          <p className="text-sm text-foreground">{t.readiness.explanation}</p>
          {t.market && <p className="text-xs leading-relaxed text-muted-foreground">{t.market}</p>}
          <ul className="space-y-2">
            {t.readiness.checks.filter((c) => c.status !== "pass").map((c) => (
              <li key={c.label} className="rounded-lg border border-border bg-surface-subtle p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{c.label}</span>
                  <Badge size="sm" variant={CHECK_TONE[c.status]}>{c.blocking ? "Blocks advertising" : c.status_label}</Badge>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{c.evidence}</p>
                {c.fix && <p className="mt-1 text-xs font-medium text-foreground">Fix: {c.fix}</p>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-subtle-foreground">
            {t.readiness.checks.filter((c) => c.status === "pass").length} of {t.readiness.checks.length} checks pass.
          </p>
        </div>
      )}
    </Card>
  );
}

/** Where to advertise, which channels sell the product, and the interests Meta confirmed. */
export function AssessedTargeting({ assessment }: { assessment: BriefAssessment }) {
  const t = describeBriefAssessment(assessment);
  if (!t.available || t.note) return <Alert variant="neutral">{t.note}</Alert>;
  return (
    <div className="space-y-5">
      {t.locations && (
        <div className="space-y-1">
          <Label>{t.locations.heading}</Label>
          <p className="text-sm font-semibold text-foreground">{t.locations.places.join(" · ") || "No single city or region holds enough orders to name"}</p>
          <p className="text-[11px] leading-relaxed text-muted-foreground">{t.locations.explanation}</p>
        </div>
      )}
      {t.cross_border.length > 0 && (
        <div className="space-y-1 rounded-xl border border-border bg-surface-subtle p-3.5">
          <Label>Measured demand abroad</Label>
          {t.cross_border.map((line) => <p key={line} className="text-xs leading-relaxed text-foreground">{line}</p>)}
        </div>
      )}
      {t.channels && (
        <div className="space-y-1">
          <Label>Where buyers come from</Label>
          <p className="text-xs leading-relaxed text-foreground">{t.channels.explanation}</p>
          {t.channels.lines.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-[11px] text-muted-foreground">
              {t.channels.lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          )}
        </div>
      )}
      {t.interests && (
        <div className="space-y-2">
          <Label>Meta interests (Advantage+ audience suggestions)</Label>
          {t.interests.names.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {t.interests.names.map((name) => <Badge key={name} variant="brand">{name}</Badge>)}
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-subtle-foreground">{t.interests.explanation}</p>
          {t.interests.lines.length > 0 && (
            <ul className="space-y-0.5 text-[11px] text-muted-foreground">
              {t.interests.lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
