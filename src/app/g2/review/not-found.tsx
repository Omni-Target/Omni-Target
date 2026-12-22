import { Logo } from "@/components/shared/logo";

/** A missing or unknown reviewer identifier. It picks nobody and lists nobody. */
export default function UnknownReviewer() {
  return (
    <main className="mx-auto w-full max-w-xl px-5 py-20 sm:px-8">
      <Logo size={30} />
      <h1 className="mt-6 text-xl font-semibold tracking-[-0.01em]">This review link isn’t complete</h1>
      <p className="mt-3 text-[0.9375rem] leading-relaxed text-muted-foreground">
        It doesn’t name a reviewer. Open the exact link you were given. It ends with your name, and capital letters count.
      </p>
    </main>
  );
}
