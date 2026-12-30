import type { Metadata } from "next";
import Link from "next/link";
import { SignIn } from "@clerk/nextjs";
import { authAppearance, Door } from "@/components/auth";
import { Icon } from "@/components/ui/icon";
import { linkClass } from "@/components/ui/page-parts";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <Door title="Reset your password" lead="We’ll send a code to your email.">
      <SignIn routing="path" path="/forgot-password" fallbackRedirectUrl="/dashboard" appearance={authAppearance} />
      <Link href="/login" className={cn(linkClass, "self-center type-tm text-slate")}><Icon name="arrow-left" size={17} />Back to log in</Link>
    </Door>
  );
}
