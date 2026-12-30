"use client";

import Link from "next/link";
import { useNow } from "@/components/shop-reading/first-look";
import { sinceWords } from "@/components/shop-reading/words";
import { Icon } from "@/components/ui/icon";
import { useShop } from "@/hooks/useShop";
import { money } from "@/lib/currency";
import type { BrandVoice } from "@/modules/creative/brand-voice";
import type { CustomerDataRequest } from "./customer-data";
import { PARTS } from "./frame";
import { COST_FIELDS, type StoredInputs } from "./inputs";

type Read<T> = { is: "read"; value: T } | { is: "failed" } | { is: "no-shop" };
interface ListProps { shop: boolean; inputs: Read<StoredInputs>; voice: Read<BrandVoice>; requests: Read<CustomerDataRequest[]>; email: string | null }

/** Settings on a phone: the parts, and what each one says now. */
export function SettingsList({ shop, inputs, voice, requests, email }: ListProps) {
  const { data, state } = useShop(), since = sinceWords(data?.snapshotAt, useNow()), none = "Connect a shop first", unread = "We couldn’t load this just now";
  const said = <T,>(read: Read<T>, words: (value: T) => string) => (read.is === "read" ? words(read.value) : read.is === "failed" ? unread : none);
  const says: Record<string, string> = {
    "/settings/shop": !shop || state === "no-shop" ? "No shop is connected" : state === "reconnect" ? "Not connected" : since ? `Connected, updated ${since}` : "Connected",
    "/settings/costs": said(inputs, ({ inputs: saved }) => { const empty = COST_FIELDS.filter((field) => !saved.some((input) => input.key === field.key)).length; return !empty ? "Everything is filled in" : empty === COST_FIELDS.length ? "Nothing filled in yet" : `${empty} ${empty === 1 ? "field is" : "fields are"} empty`; }),
    "/settings/limits": said(inputs, ({ inputs: saved, currency }) => { const of = (key: string) => saved.find((input) => input.key === key)?.value, month = of("ad_monthly_limit"), test = of("ad_test_limit"), say = (n: number) => (currency ? money(n, currency) : String(n)); return month ? `Up to ${say(month)} a month` : test ? `Up to ${say(test)} for one test` : "No limit yet"; }),
    "/settings/voice": said(voice, ({ defaultTone }) => defaultTone ?? "We pick the tone"),
    "/settings/customer-data": said(requests, (all) => { const ready = all.filter((one) => one.status === "ready").length; return ready ? `${ready} ${ready === 1 ? "file is" : "files are"} ready` : all.length ? "No file is waiting" : "No requests"; }),
    "/settings/account": email ?? "Sign out or delete your account",
  };
  return (
    <ul className="flex flex-col divide-y divide-hair border-b border-hair">
      {PARTS.map((part) => (
        <li key={part.href}><Link href={part.href} className="flex min-h-18 items-center gap-4 py-2.5">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-[0.875rem] bg-mist"><Icon name={part.icon} size={21} /></span>
          <span className="flex min-w-0 flex-1 flex-col"><span className="type-tl">{part.name}</span><span className="truncate type-bs text-slate">{says[part.href]}</span></span><Icon name="chevron-right" size={18} className="text-slate" />
        </Link></li>
      ))}
    </ul>
  );
}
