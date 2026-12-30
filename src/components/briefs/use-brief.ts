"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BRIEFS_QUERY_KEY } from "@/components/campaigns/brief-history";
import { useMetaConfirmation } from "@/components/campaigns/meta-confirmation";
import { usePhotoDecision } from "@/components/campaigns/photo-review";
import type { CreativeHook } from "@/lib/brief-pdf-types";
import type { PhotoDecisionRequest } from "@/lib/photo-review";
import { type Brief, type Choice, testOf, type Version, withChoice, withDecision } from "./brief-model";

const post = async (path: string, body: unknown, method: "POST" | "PUT" = "POST"): Promise<{ ok: boolean; body: Record<string, unknown> }> => {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: response.ok, body: await response.json().catch(() => ({})) as Record<string, unknown> };
};

/**
 * One saved brief and everything a merchant can do to it: choose a version, its button and its test, answer what is asked about the photo,
 * confirm Meta's points, and finish it. Each change is saved when it is made, and a change that could not be saved is taken back and said.
 */
export function useBrief(first: Brief) {
  const client = useQueryClient();
  const [brief, setBrief] = React.useState(first);
  const [saving, setSaving] = React.useState<"choice" | "finish" | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [openings, setOpenings] = React.useState<{ busy: boolean; failed: string | null }>({ busy: false, failed: null });
  /** The versions whose figures were worked out while this page was open. */
  const [fresh, setFresh] = React.useState<ReadonlySet<string>>(new Set());
  const turn = React.useRef(0);
  const put = (id: string, change: (version: Version) => Version) => setBrief((now) => ({ ...now, versions: now.versions.map((one) => (one.id === id ? change(one) : one)) }));

  const photo = usePhotoDecision((id, saved) => { put(id, (version) => withDecision(version, saved)); void client.invalidateQueries({ queryKey: BRIEFS_QUERY_KEY }); });
  const conditions = useMetaConfirmation();
  const saved = brief.versions[brief.chosen];

  // The saved brief keeps the figures of the day it was written. When it was changed since then, the server works them out again.
  const { days } = testOf(saved), old = brief.productId !== null && saved.id !== null && !fresh.has(saved.id) && brief.changed !== brief.made;
  const figures = useQuery({
    queryKey: ["brief-figures", brief.id, days], enabled: old, staleTime: 5 * 60_000, retry: 1, refetchOnWindowFocus: false,
    queryFn: async () => {
      const { ok, body } = await post("/api/economics/brief", { campaignId: brief.id, testDays: days });
      if (!ok || !body.economics) throw new Error("The figures could not be worked out.");
      return body as { economics: unknown; assessment: unknown };
    },
  });
  const current = old && figures.data ? withChoice(saved, {}, figures.data) : saved, version: Version = { ...current, confirmed: conditions.isConfirmed(saved.id, saved.confirmed) };

  const save = async (choice: Choice, finish = false): Promise<boolean> => {
    if (!saved.id) return false;
    const id = saved.id, before = saved, next = withChoice(saved, choice), mine = ++turn.current;
    put(id, (one) => withChoice(one, choice));
    setSaving(finish ? "finish" : "choice");
    setFailed(null);
    try {
      const { ok, body } = await post(`/api/campaigns/${brief.id}`, {
        versionId: id, ...(finish ? { status: "complete" } : {}),
        briefData: { selectedCta: next.cta, selectedDuration: testOf(next).days, ...(choice.most === undefined ? {} : { maxTestBudget: choice.most }) },
      }, "PUT");
      if (!ok) throw new Error(body.code === "policy_confirmation_needed" ? "Confirm the points about Meta’s rules first." : "");
      if (mine !== turn.current) return true;
      put(id, (one) => withChoice(one, {}, body));
      if (body.economics) setFresh((now) => new Set(now).add(id));
      if (finish) setBrief((now) => ({ ...now, finished: true, changed: new Date().toISOString() }));
      void client.invalidateQueries({ queryKey: BRIEFS_QUERY_KEY });
      return true;
    } catch (reason) {
      if (mine !== turn.current) return false;
      put(id, () => before);
      setFailed((reason instanceof Error && reason.name === "Error" && reason.message) || (finish ? "We couldn’t mark it as finished. Your brief is still a draft, so please try again." : "We couldn’t save that change, so your brief is as it was. Please try again."));
      return false;
    } finally {
      if (mine === turn.current) setSaving(null);
    }
  };

  return {
    brief, version, saving, failed,
    /** The figures are being worked out, or stayed those of the day the brief was written. */
    figures: (old ? (figures.isLoading ? "working" : figures.isError ? "old" : "current") : "current") as "working" | "old" | "current",
    change: (choice: Choice) => save(choice),
    finish: () => save({}, true),
    show: (index: number) => { setFailed(null); setBrief((now) => ({ ...now, chosen: index })); },
    add: (one: Version) => { if (one.id) setFresh((now) => new Set(now).add(one.id!)); setBrief((now) => (now.versions.some(({ id }) => id !== null && id === one.id) ? now : { ...now, versions: [...now.versions, one], chosen: now.versions.length })); },
    photo: { busy: photo.busy, messages: photo.messagesFor(saved.id), decide: (request: PhotoDecisionRequest) => { if (saved.id) void photo.decide(brief.id, saved.id, request); } },
    conditions: { busy: conditions.busy, error: conditions.error, confirm: () => { if (saved.id) void conditions.confirm(brief.id, saved.id); } },
    /** Asks for openings that did not pass our checks when the ad was written. It is free, and the ad itself stays as it is. */
    openings: {
      ...openings,
      write: async () => {
        if (!saved.id || openings.busy) return;
        const id = saved.id;
        setOpenings({ busy: true, failed: null });
        try {
          const { ok, body } = await post("/api/campaigns/generate/targeting", { productName: brief.productName, angleUsed: typeof saved.data.angleUsed === "string" ? saved.data.angleUsed : null, campaignId: brief.id, versionId: id });
          const hooks = (body.creative_hooks ?? []) as CreativeHook[];
          if (!ok || !hooks.length) throw new Error(typeof body.message === "string" ? body.message : "");
          put(id, (one) => ({ ...one, ad: { ...one.ad, hooks }, data: { ...one.data, recovered_creative_hooks: hooks, recovered_hooks_evidence: { omitted: body.omitted } } }));
          conditions.hooksChanged(id);
          setOpenings({ busy: false, failed: null });
        } catch (reason) {
          setOpenings({ busy: false, failed: (reason instanceof Error && reason.name === "Error" && reason.message) || "We couldn’t write them just now. Your ad is safe, so please try again." });
        }
      },
    },
  };
}
export type BriefDesk = ReturnType<typeof useBrief>;
