import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-white px-6 text-center">
      <Wordmark />
      <span className="mt-6 flex size-20 items-center justify-center rounded-[26px] bg-mist"><Icon name="compass" size={36} /></span>
      <h1 className="type-title">We can’t find this page</h1>
      <p className="max-w-md type-bl text-slate">It may have moved, or the address has a typing mistake in it.</p>
      <Button className="mt-2" asChild><Link href="/dashboard"><Icon name="house" size={18} />Go to Home</Link></Button>
    </main>
  );
}
